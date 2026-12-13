import { useEffect, useRef, useState, type FormEvent } from 'react';
import { openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import {
	lodestoneUrl,
	saveCategory,
	saveGeneral,
	sendTestPost,
	type BotPermission,
	type Category,
	type LodestoneAnswer,
	type LodestoneProblem,
	type LodestoneSection as Section,
	type NewsSubscription,
	type PauseReason,
} from './lodestone.ts';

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
};

function problemText(problem: LodestoneProblem): string {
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
			return 'Too many requests: one test post a category a minute. Wait a minute, then try again.';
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

/** The last outcome, beside the part it was about: a category, or the region and toggle. */
type Said = { about: Category | 'general'; text: string; problem: boolean } | null;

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
function statusLines(subscription: NewsSubscription | null, canEdit: boolean): { text: string; problem: boolean }[] {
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

function Lines({ lines }: { lines: { text: string; problem: boolean }[] }) {
	return (
		<>
			{lines.map(({ text, problem }) => (
				<p key={text} className={problem ? 'notice notice-problem' : undefined}>
					{text}
				</p>
			))}
		</>
	);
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
	const [busy, setBusy] = useState<Category | 'general' | null>(null);
	const [said, setSaid] = useState<Said>(null);
	// Sections the stream has brought: an action's answer older than the
	// latest isn't shown over it (another admin's change, or a pause).
	const streamed = useRef(0);

	useEffect(() => {
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<Section>(
			lodestoneUrl(guildId),
			{
				onData: (next) => {
					streamed.current++;
					setSection(next);
				},
				onStatus: setStatus,
			},
			deps,
		);
	}, [guildId, fetchFn, EventSourceImpl]);

	// A moderator without the admins' leave, or one whose leave was taken
	// back (the stream ends), doesn't see the section at all.
	if (status === 'not-found') return null;
	if (!section) {
		return (
			<section aria-labelledby="lodestone-heading">
				<h2 id="lodestone-heading">Lodestone news</h2>
				<p aria-live="polite">{status === 'signed-out' ? LIVE_TEXT['signed-out'] : 'Loading the Lodestone news…'}</p>
			</section>
		);
	}

	const act = async (about: Category | 'general', request: () => Promise<LodestoneAnswer>, done: string) => {
		setBusy(about);
		setSaid(null);
		const before = streamed.current;
		const answer = await request();
		setBusy(null);
		if (!answer.ok) {
			setSaid({ about, text: problemText(answer.problem), problem: true });
			return false;
		}
		if (streamed.current === before) setSection(answer.section);
		setSaid({ about, text: done, problem: false });
		return true;
	};

	const saveOne = async (event: FormEvent, category: Category) => {
		event.preventDefault();
		const draft = drafts[category] ?? savedDraft(section, category);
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
		void act(category, () => sendTestPost(guildId, category, fetchFn), `Sent the newest ${LABELS[category]} post.`);

	const shownGeneral = general ?? { locale: section.locale, moderatorsSee: section.moderatorsSee };
	const generalChanged = shownGeneral.locale !== section.locale || shownGeneral.moderatorsSee !== section.moderatorsSee;
	const saveRegion = async (event: FormEvent) => {
		event.preventDefault();
		if (await act('general', () => saveGeneral(guildId, shownGeneral, fetchFn), 'Saved.')) setGeneral(null);
	};

	const saidFor = (about: Category | 'general') => (
		<div aria-live="polite">
			{said?.about === about && (
				<p className={said.problem ? 'notice notice-problem' : 'notice notice-saved'}>{said.text}</p>
			)}
		</div>
	);

	return (
		<section aria-labelledby="lodestone-heading">
			<h2 id="lodestone-heading">Lodestone news</h2>
			<p>
				New posts from the Lodestone, Final Fantasy XIV's official news site, sent to the channels chosen here. The bot
				reads them from Lodestone News every 10 minutes and sends only posts that appear after a category is turned on.
			</p>
			{LIVE_TEXT[status] && <p aria-live="polite">{LIVE_TEXT[status]}</p>}
			{!section.canEdit && <p>The server's admins set this up; you see it read-only.</p>}

			{section.canEdit ? (
				<form onSubmit={(event) => void saveRegion(event)}>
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
					<p className="hint">
						The language of every post. Changing it, each category receives only posts that appear from then on.
					</p>
					<label>
						<input
							type="checkbox"
							checked={shownGeneral.moderatorsSee}
							onChange={(event) => setGeneral({ ...shownGeneral, moderatorsSee: event.target.checked })}
						/>{' '}
						Let the server's moderators see this section, read-only
					</label>
					<button type="submit" disabled={busy !== null || !generalChanged}>
						{busy === 'general' ? 'Saving…' : 'Save region'}
					</button>
					{saidFor('general')}
				</form>
			) : (
				<p>Region: {REGIONS[section.locale] ?? section.locale}.</p>
			)}

			{section.categories.map(({ category, subscription }) => {
				const draft = drafts[category] ?? savedDraft(section, category);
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
						<Lines lines={statusLines(subscription, section.canEdit)} />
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
								<button type="submit" disabled={busy !== null || !changed || draft.channelId === KEEP}>
									{busy === category ? 'Saving…' : `Save ${LABELS[category]}`}
								</button>{' '}
								{subscription && (
									<button type="button" disabled={busy !== null} onClick={() => test(category)}>
										Send a test post
									</button>
								)}
								{saidFor(category)}
							</form>
						)}
					</fieldset>
				);
			})}
			{section.canEdit && (
				<p className="hint">
					Only text and announcement channels you can send messages in are listed. A test post sends the category's
					newest post to its channel, pinging no one: one a category a minute.
				</p>
			)}
		</section>
	);
}
