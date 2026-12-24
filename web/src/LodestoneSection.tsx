import { useEffect, useRef, useState, type FormEvent } from 'react';
import { openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import { Button, ButtonRow, ChoiceList, Field, FormOutcome, Hint, PageSection, StatusLines } from './ui.tsx';
import {
	isLodestoneSection,
	ANNOUNCEMENT_MODES,
	announcementModeOf,
	loadLodestone,
	lodestoneUrl,
	saveCategory,
	saveAnnouncements,
	saveEvents,
	saveGeneral,
	sendTestPost,
	type AnnouncementMode,
	type BotPermission,
	type Category,
	type EventKind,
	type LodestoneAnswer,
	type LodestoneProblem,
	type LodestoneSection as Section,
	type NewsSubscription,
	type PauseReason,
} from './lodestone.ts';

// Each mode as the section offers it, and as a moderator reads it.
const MODES: Record<AnnouncementMode, { label: string; shown: string }> = {
	off: { label: 'Off: post them as news, nothing more', shown: 'Off.' },
	manual: { label: 'Create event button: a member types the times', shown: 'The Create event button.' },
	auto: {
		label: 'Automatic: the bot makes the event where the post states its times plainly, the button elsewhere',
		shown: 'Automatic, the Create event button where the bot is unsure.',
	},
};

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

const LABELS: Record<Category, string> = {
	topics: 'Topics',
	notices: 'Notices',
	maintenance: 'Maintenance',
	updates: 'Updates',
	status: 'Status',
	developers: "Developers' Blog",
};

// The Lodestone's regions, as the news API names them, in their own words:
// the region decides the language of every post.
const REGIONS: Record<string, string> = {
	na: 'North America (English)',
	eu: 'Europe (English)',
	fr: 'Français',
	de: 'Deutsch',
	jp: '日本語',
};

const KIND_LABELS: Record<EventKind, string> = {
	'all-worlds': 'All Worlds, and emergencies naming no data center',
	'data-center': 'Your data center, its emergencies too',
	lodestone: 'The Lodestone',
	companion: 'The companion app',
	'mog-station': 'The Mog Station and Online Store',
	other: 'Anything else (a few Worlds, PlayStation Network)',
};

const PERMISSION_NAMES: Record<BotPermission, string> = {
	ViewChannel: 'View Channel',
	SendMessages: 'Send Messages',
	EmbedLinks: 'Embed Links',
};

const PAUSES: Record<PauseReason, string> = {
	'channel-gone': "Paused: its channel was deleted, or the bot can't send there. Choose a channel and save to resume.",
	'missing-access': "Paused: the bot can't see its channel. Give it View Channel there, then save to resume.",
	'missing-permissions':
		'Paused: Discord refused a post for a missing permission. Give the bot Send Messages and Embed Links there, then save to resume.',
};

// Only the stream's states that say something a viewer can act on; `live` says nothing.
const LIVE_TEXT: Partial<Record<LiveStatus, string>> = {
	restarting: 'The bot is restarting. This section reconnects by itself.',
	reconnecting: 'The live connection dropped. Reconnecting…',
	polling: 'Not live: the section reloads every 30 seconds while it tries to reconnect.',
	'signed-out':
		"You're signed out, so this section has stopped updating. Sign in on the dashboard, then open it again.",
	outdated:
		"This section can't show what the bot sent, so it has stopped updating. The dashboard may have been updated: reload the page, in a minute if it shows this again.",
};

function problemText(problem: LodestoneProblem, testing = false): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "The bot couldn't check your permissions: this is for the server's admins, and Discord may not have answered. Try again in a minute.";
		case 'unusable-channel':
			return "You can't choose that channel now: it's gone, or you can no longer send messages there. The list is up to date: choose again.";
		case 'unknown-role':
			return 'That role is no longer in the server. The list is up to date: choose again.';
		case 'role-not-pingable':
			return 'No one may mention that role, and you can\'t mention it yourself (Mention Everyone) in that channel, so the bot won\'t ping it for you. Turn on "Allow anyone to @mention this role" in its settings, or choose another.';
		case 'not-subscribed':
			return 'That category was turned off meanwhile, so there was nothing to test.';
		case 'no-news-yet':
			return 'The bot has no post of that category to send yet: it reads the Lodestone every 10 minutes, so try again after its next read.';
		case 'refused':
			return 'Discord refused the test post: the bot may lack View Channel, Send Messages or Embed Links in the channel.';
		case 'too-many-requests':
			return testing
				? 'One test post a category a minute: wait a minute, then try again.'
				: 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

const OFF = '';
// A category on in a channel the list doesn't offer (one the admin can't see
// or send in, or deleted): kept until they choose another or Off.
const KEEP = 'keep';
const NO_PING = '';

/** A category's controls as edited, until saved; without one, they show what's saved. */
interface Draft {
	channelId: string;
	mentionRoleId: string;
}

/** What an outcome is about: a category, the region and toggle, maintenance events, or announcements' button. */
type About = Category | 'general' | 'events' | 'announcements';

/** The last outcome, beside the part it was about. */
type Said = { about: About; text: string; problem: boolean } | null;

function savedDraft(section: Section, category: Category): Draft {
	const subscription = section.categories.find((entry) => entry.category === category)?.subscription;
	const channel = subscription?.channel;
	const offered = channel?.state === 'set' && section.channels.some((choice) => choice.id === channel.id);
	const role = subscription?.mentionRole;
	return {
		channelId: offered ? channel.id : subscription ? KEEP : OFF,
		mentionRoleId: role && role.name !== null ? role.id : NO_PING,
	};
}

/** What a category's state says, a line each, problems marked. */
function statusLines(
	subscription: NewsSubscription | null,
	canEdit: boolean,
	offered: boolean,
): { text: string; problem: boolean }[] {
	if (!subscription) return [{ text: 'Off.', problem: false }];
	const lines: { text: string; problem: boolean }[] = [];
	const { channel, mentionRole } = subscription;
	if (channel.state === 'missing') lines.push({ text: 'Its channel was deleted.', problem: true });
	else if (channel.state === 'hidden')
		lines.push({
			text: canEdit
				? "Posts go to a channel you can't see. Choosing one here replaces it."
				: "Posts go to a channel you can't see.",
			problem: false,
		});
	else {
		const ping = mentionRole ? `, pinging @${mentionRole.name ?? 'a deleted role'}` : '';
		lines.push({ text: `Posts go to #${channel.name}${ping}.`, problem: false });
		// The list offers only channels the admin can send in.
		if (canEdit && !offered)
			lines.push({
				text: `You can't send messages in #${channel.name}, so you can't change it or test it here: choose another channel, or Off.`,
				problem: false,
			});
		if (channel.botMissing && channel.botMissing.length > 0)
			lines.push({
				text: `The bot lacks ${channel.botMissing.map((name) => PERMISSION_NAMES[name]).join(', ')} in #${channel.name}: give it in Discord.`,
				problem: true,
			});
	}
	if (subscription.paused) lines.push({ text: PAUSES[subscription.paused], problem: true });
	if (mentionRole && mentionRole.name === null)
		lines.push({ text: 'The role it pinged was deleted, so it pings no one.', problem: true });
	else if (mentionRole && !subscription.botCanPing)
		lines.push({
			text: 'The bot may not reach the role: allow anyone to mention it, or give the bot Mention Everyone in the channel.',
			problem: true,
		});
	return lines;
}

/**
 * Lodestone news on the FFXIV page (decision 0030): which of the Lodestone's
 * categories the bot posts, where, and who it pings; the region, whose
 * language every post is in; and whether moderators see this section. The
 * admins' to change; moderators see it read-only while the admins allow it,
 * and not at all otherwise, as the bot answers them 404. Kept live: a
 * category the bot pauses shows here without a reload.
 */
export function LodestoneSection({
	guildId,
	fetchFn,
	EventSourceImpl,
}: {
	guildId: string;
	fetchFn?: typeof fetch | undefined;
	EventSourceImpl?: typeof EventSource | undefined;
}) {
	const [section, setSection] = useState<Section | null>(null);
	const [status, setStatus] = useState<LiveStatus>('connecting');
	const [drafts, setDrafts] = useState<Partial<Record<Category, Draft>>>({});
	const [general, setGeneral] = useState<{ locale: string; moderatorsSee: boolean } | null>(null);
	const [mode, setMode] = useState<AnnouncementMode | null>(null);
	const [events, setEvents] = useState<{ on: boolean; kinds: EventKind[]; dataCenter: string | null } | null>(null);
	const [busy, setBusy] = useState<About | null>(null);
	const [said, setSaid] = useState<Said>(null);
	// Sections the stream has brought: an action's answer older than the
	// latest isn't shown over it (another admin's change, or a pause).
	const streamed = useRef(0);

	// Asked once before the stream opens: a browser's EventSource can't tell a
	// 404 from a dropped connection, so a moderator the admins haven't let see
	// the section (the usual case, as the toggle starts off) would otherwise
	// wait through the stream's retries before it went.
	useEffect(() => {
		let stale = false;
		let stop: (() => void) | undefined;
		void loadLodestone(guildId, fetchFn).then((answer) => {
			if (stale) return;
			if (!answer.ok && (answer.problem === 'not-found' || answer.problem === 'signed-out')) {
				setStatus(answer.problem);
				return;
			}
			if (answer.ok) setSection(answer.section);
			const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
			stop = openLiveData<Section>(
				lodestoneUrl(guildId),
				{
					isData: isLodestoneSection,
					onData: (next) => {
						streamed.current++;
						setSection(next);
					},
					onStatus: setStatus,
				},
				deps,
			);
		});
		return () => {
			stale = true;
			stop?.();
		};
	}, [guildId, fetchFn, EventSourceImpl]);

	// A moderator without the admins' leave, or one whose leave was taken
	// back (the stream ends), doesn't see the section at all; nor does anyone
	// while it loads, so it doesn't flash up for them first.
	if (status === 'not-found') return null;
	if (!section) {
		return status === 'signed-out' || status === 'outdated' ? (
			<PageSection collapsible headingId="lodestone-heading" title="Lodestone news">
				<p>{LIVE_TEXT[status]}</p>
			</PageSection>
		) : null;
	}

	// A draft whose channel has left the list (deleted, or the admin can no
	// longer send there) gives way to what's saved, rather than show Off
	// while it would send the old channel.
	const draftOf = (category: Category): Draft => {
		const draft = drafts[category];
		const usable =
			draft &&
			(draft.channelId === OFF ||
				draft.channelId === KEEP ||
				section.channels.some((choice) => choice.id === draft.channelId));
		return usable ? draft : savedDraft(section, category);
	};

	const act = async (about: About, request: () => Promise<LodestoneAnswer>, done: string, testing = false) => {
		setBusy(about);
		setSaid(null);
		const before = streamed.current;
		const answer = await request();
		setBusy(null);
		if (!answer.ok) {
			setSaid({ about, text: problemText(answer.problem, testing), problem: true });
			return false;
		}
		if (streamed.current === before) setSection(answer.section);
		setSaid({ about, text: done, problem: false });
		return true;
	};

	const saveOne = async (event: FormEvent, category: Category) => {
		event.preventDefault();
		const draft = draftOf(category);
		if (draft.channelId === KEEP) return;
		const on = draft.channelId !== OFF;
		const saved = await act(
			category,
			() =>
				saveCategory(
					guildId,
					{
						category,
						channelId: on ? draft.channelId : null,
						mentionRoleId: on && draft.mentionRoleId !== NO_PING ? draft.mentionRoleId : null,
					},
					fetchFn,
				),
			on ? `Saved ${LABELS[category]}.` : `Turned off ${LABELS[category]}.`,
		);
		if (saved)
			setDrafts((all) => {
				const rest = { ...all };
				delete rest[category];
				return rest;
			});
	};

	const test = (category: Category) =>
		void act(
			category,
			() => sendTestPost(guildId, category, fetchFn),
			`Sent the newest ${LABELS[category]} post.`,
			true,
		);

	const shownGeneral = general ?? { locale: section.locale, moderatorsSee: section.moderatorsSee };
	const generalChanged = shownGeneral.locale !== section.locale || shownGeneral.moderatorsSee !== section.moderatorsSee;
	const saveRegion = async (event: FormEvent) => {
		event.preventDefault();
		if (await act('general', () => saveGeneral(guildId, shownGeneral, fetchFn), 'Saved.')) setGeneral(null);
	};

	const savedEvents = { on: section.events.on, kinds: section.events.kinds, dataCenter: section.events.dataCenter };
	const shownEvents = events ?? savedEvents;
	const eventsChanged =
		shownEvents.on !== savedEvents.on ||
		shownEvents.dataCenter !== savedEvents.dataCenter ||
		shownEvents.kinds.length !== savedEvents.kinds.length ||
		shownEvents.kinds.some((kind) => !savedEvents.kinds.includes(kind));
	// The bot takes the data-center kind only with a data center, as it means the server's own.
	// Why the form can't be saved as it is: events on with nothing to make
	// them for, or the data-center kind without a data center.
	const eventsHint = !shownEvents.on
		? null
		: shownEvents.kinds.length === 0
			? 'Tick at least one kind, or turn events off.'
			: shownEvents.kinds.includes('data-center') && shownEvents.dataCenter === null
				? 'Choose your data center to tick its kind.'
				: null;
	const editEvents = (next: { on: boolean; kinds: EventKind[]; dataCenter: string | null }) => {
		setEvents(next);
		setSaid(null);
	};
	const tick = (kind: EventKind, ticked: boolean) =>
		editEvents({
			...shownEvents,
			kinds: ticked ? [...shownEvents.kinds, kind] : shownEvents.kinds.filter((other) => other !== kind),
		});
	const saveEventsNow = async (event: FormEvent) => {
		event.preventDefault();
		if (await act('events', () => saveEvents(guildId, shownEvents, fetchFn), 'Saved.')) setEvents(null);
	};
	const savedMode = announcementModeOf(section.announcements);
	const shownMode = mode ?? savedMode;
	const saveMode = async (event: FormEvent) => {
		event.preventDefault();
		if (await act('announcements', () => saveAnnouncements(guildId, shownMode, fetchFn), 'Saved.')) setMode(null);
	};
	const counts = section.announcements.autoEvents;
	// The button goes on topics and notices only.
	const announcementsOn = section.categories.some(
		(entry) =>
			(entry.category === 'topics' || entry.category === 'notices') &&
			entry.subscription !== null &&
			!entry.subscription.paused,
	);

	const maintenanceOn = section.categories.some(
		// A paused one is sent nothing, so it makes no events either.
		(entry) => entry.category === 'maintenance' && entry.subscription !== null && !entry.subscription.paused,
	);

	const saidFor = (about: About) => (
		<FormOutcome
			outcome={said?.about === about ? { kind: said.problem ? 'problem' : 'saved', text: said.text } : null}
		/>
	);

	return (
		<PageSection collapsible headingId="lodestone-heading" title="Lodestone news">
			<p>
				New posts from the Lodestone, Final Fantasy XIV's official news site, sent to the channels chosen here. The bot
				reads them from Lodestone News every 10 minutes and sends only posts that appear after a category is turned on.
			</p>
			{/* Always mounted, so a change of text is announced. */}
			<p aria-live="polite">{LIVE_TEXT[status] ?? ''}</p>
			{!section.canEdit && <p>The server's admins set this up; you see it read-only.</p>}

			{section.canEdit ? (
				<form onSubmit={(event) => void saveRegion(event)}>
					<Field hint="The language of every post. Changing it, each category receives only posts that appear from then on.">
						<label>
							Region{' '}
							<select
								value={shownGeneral.locale}
								onChange={(event) => setGeneral({ ...shownGeneral, locale: event.target.value })}
							>
								{section.locales.map((locale) => (
									<option key={locale} value={locale}>
										{REGIONS[locale] ?? locale}
									</option>
								))}
							</select>
						</label>
					</Field>
					<label>
						<input
							type="checkbox"
							checked={shownGeneral.moderatorsSee}
							onChange={(event) => setGeneral({ ...shownGeneral, moderatorsSee: event.target.checked })}
						/>{' '}
						Let the server's moderators see this section, read-only
					</label>
					<Button type="submit" disabled={busy !== null || !generalChanged}>
						{busy === 'general' ? 'Saving…' : 'Save region'}
					</Button>
					{saidFor('general')}
				</form>
			) : (
				<p>Region: {REGIONS[section.locale] ?? section.locale}.</p>
			)}

			{section.categories.map(({ category, subscription }) => {
				const draft = draftOf(category);
				const saved = savedDraft(section, category);
				// Saving a paused one as it is resumes it, so it counts as a change then.
				const changed =
					!!subscription?.paused || draft.channelId !== saved.channelId || draft.mentionRoleId !== saved.mentionRoleId;
				const edit = (next: Partial<Draft>) => {
					setDrafts((all) => ({ ...all, [category]: { ...draft, ...next } }));
					setSaid(null);
				};
				const headingId = `lodestone-${category}`;
				return (
					<fieldset key={category} aria-labelledby={headingId}>
						<legend id={headingId}>{LABELS[category]}</legend>
						<StatusLines lines={statusLines(subscription, section.canEdit, saved.channelId !== KEEP)} />
						{section.canEdit && (
							<form onSubmit={(event) => void saveOne(event, category)}>
								<label>
									Channel{' '}
									<select value={draft.channelId} onChange={(event) => edit({ channelId: event.target.value })}>
										{draft.channelId === KEEP && (
											<option value={KEEP} disabled>
												Choose a channel
											</option>
										)}
										<option value={OFF}>Off</option>
										{section.channels.map((choice) => (
											<option key={choice.id} value={choice.id}>
												#{choice.name}
												{choice.botMissing && choice.botMissing.length > 0
													? ` (the bot lacks ${choice.botMissing.map((name) => PERMISSION_NAMES[name]).join(', ')})`
													: ''}
											</option>
										))}
									</select>
								</label>
								<label>
									Ping{' '}
									<select
										value={draft.mentionRoleId}
										disabled={draft.channelId === OFF || draft.channelId === KEEP}
										onChange={(event) => edit({ mentionRoleId: event.target.value })}
									>
										<option value={NO_PING}>No one</option>
										{section.roles.map((role) => (
											<option key={role.id} value={role.id}>
												@{role.name}
												{role.mentionable ? '' : ' (takes Mention Everyone)'}
											</option>
										))}
									</select>
								</label>
								<ButtonRow>
									<Button type="submit" disabled={busy !== null || !changed || draft.channelId === KEEP}>
										{busy === category ? 'Saving…' : `Save ${LABELS[category]}`}
									</Button>
									{subscription && (
										<Button type="button" disabled={busy !== null} onClick={() => test(category)}>
											{busy === category ? 'Sending…' : 'Send a test post'}
										</Button>
									)}
								</ButtonRow>
								{saidFor(category)}
							</form>
						)}
					</fieldset>
				);
			})}
			{section.canEdit && (
				<Hint>
					Only text and announcement channels you can send messages in are listed. A test post sends the category's
					newest post to its channel, pinging no one: one a category a minute.
				</Hint>
			)}

			<fieldset aria-labelledby="lodestone-events">
				<legend id="lodestone-events">Maintenance events</legend>
				<p>
					A Discord event in the server for each maintenance of the kinds chosen, from its post's times, so members see
					when it is. A later post about the same maintenance moves its event; one deleted in Discord isn't made again.
				</p>
				<StatusLines
					lines={[
						...(!section.events.offered
							? [
									{
										text: "Events aren't made in this region: its maintenance posts give no usable times. North America and Europe have them.",
										problem: true,
									},
								]
							: []),
						...(section.events.on && section.events.botCanCreate === false
							? [
									{
										text: 'The bot lacks Create Events in this server: give it in Discord, or no event is made.',
										problem: true,
									},
								]
							: []),
						...(section.events.on && !maintenanceOn
							? [
									{
										text: 'Events are made from the Maintenance posts the server is sent: turn on Maintenance above too.',
										problem: true,
									},
								]
							: []),
					]}
				/>
				{section.canEdit ? (
					<form onSubmit={(event) => void saveEventsNow(event)}>
						<label>
							<input
								type="checkbox"
								checked={shownEvents.on}
								onChange={(event) => editEvents({ ...shownEvents, on: event.target.checked })}
							/>{' '}
							Make Discord events for maintenance
						</label>
						<fieldset disabled={!shownEvents.on}>
							<legend>For these kinds</legend>
							{section.events.allKinds.map((kind) => (
								<label key={kind}>
									<input
										type="checkbox"
										checked={shownEvents.kinds.includes(kind)}
										onChange={(event) => tick(kind, event.target.checked)}
									/>{' '}
									{KIND_LABELS[kind]}
								</label>
							))}
							<label>
								Your data center{' '}
								<select
									value={shownEvents.dataCenter ?? ''}
									onChange={(event) => editEvents({ ...shownEvents, dataCenter: event.target.value || null })}
								>
									<option value="">None chosen</option>
									{section.events.dataCenters.map((name) => (
										<option key={name} value={name}>
											{name}
										</option>
									))}
								</select>
							</label>
						</fieldset>
						<Hint id="lodestone-events-hint" aria-live="polite">
							{eventsHint ?? ''}
						</Hint>
						<Button
							type="submit"
							aria-describedby="lodestone-events-hint"
							disabled={busy !== null || !eventsChanged || eventsHint !== null}
						>
							{busy === 'events' ? 'Saving…' : 'Save events'}
						</Button>
						{saidFor('events')}
					</form>
				) : (
					<p>
						{section.events.on && section.events.kinds.length === 0
							? 'On, but for no kind of maintenance, so none gets an event.'
							: section.events.on
								? `On, for: ${section.events.kinds
										.map((kind) =>
											kind === 'data-center' && section.events.dataCenter
												? `the ${section.events.dataCenter} data center`
												: KIND_LABELS[kind],
										)
										.join('; ')}.`
								: 'Off.'}
					</p>
				)}
			</fieldset>

			<fieldset aria-labelledby="lodestone-announcements">
				<legend id="lodestone-announcements">Events from announcements</legend>
				<p>
					A topic or notice that gives a date (a season, a seasonal event, a live letter) can become a Discord event.
					With the Create event button, a member who may create events in the server presses it, types the times from
					the post, and the bot makes the event. Automatic, the bot makes the event itself where the post states one
					time or one range plainly, with its date and time zone, says in the event it read them itself, and puts{' '}
					<strong>Fix times</strong> and <strong>Remove event</strong> on the post, which members with Manage Events can
					use; where it isn't sure, the post gets the button. Only new posts change when this does.
				</p>
				<StatusLines
					lines={[
						...(!section.announcements.offered
							? [
									{
										text: 'No post gets an event or the button in this region: the bot reads English posts only (North America and Europe).',
										problem: true,
									},
								]
							: []),
						...(savedMode !== 'off' && section.announcements.offered && !announcementsOn
							? [
									{
										text: 'Events and the button come from Topics and Notices posts: turn on one of them above for them to appear.',
										problem: true,
									},
								]
							: []),
						// The bot makes the event either way: without Create Events, none is made.
						...(savedMode !== 'off' && section.events.botCanCreate === false
							? [
									{
										text: 'The bot lacks Create Events in this server: give it in Discord, or no event is made.',
										problem: true,
									},
								]
							: []),
					]}
				/>
				{section.canEdit ? (
					<form onSubmit={(event) => void saveMode(event)}>
						<fieldset>
							<legend>What a dated announcement gets</legend>
							<ChoiceList>
								{/* Only the modes the bot says it takes: a page newer than the bot offers none it would refuse. */}
								{ANNOUNCEMENT_MODES.filter((choice) => section.announcements.modes.includes(choice)).map((choice) => (
									<li key={choice}>
										<label>
											<input
												type="radio"
												name="announcement-mode"
												value={choice}
												checked={shownMode === choice}
												onChange={() => {
													setMode(choice);
													setSaid(null);
												}}
											/>{' '}
											{MODES[choice].label}
										</label>
									</li>
								))}
							</ChoiceList>
						</fieldset>
						<Button type="submit" disabled={busy !== null || shownMode === savedMode}>
							{busy === 'announcements' ? 'Saving…' : 'Save events from announcements'}
						</Button>
						{saidFor('announcements')}
					</form>
				) : (
					<p>{MODES[savedMode].shown}</p>
				)}
				{/*
					Track C's evidence for staying on Automatic: shown once there's any, whatever the mode now. The bot
					keeps an event until 90 days after it ends, so the counts are of those to come and those ended since.
				*/}
				{counts && (savedMode === 'auto' || counts.made > 0) && (
					<p>
						{counts.made === 0
							? 'No recent event made automatically.'
							: `Recently (events to come, or ended in the last 90 days): ${plural(counts.made, 'event')} made automatically, ${counts.corrected} corrected with Fix times, ${counts.removed} removed.`}
					</p>
				)}
			</fieldset>
		</PageSection>
	);
}
