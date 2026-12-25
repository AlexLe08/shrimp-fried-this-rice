import { useEffect, useState, type FormEvent } from 'react';
import {
	loadNoticesChannel,
	saveNoticesChannel,
	type NoticesChannel,
	type NoticesChannelProblem,
	type NoticesChannelState,
} from './noticesChannel.ts';
import { Button, Field, FormOutcome, Notice, PageSection } from './ui.tsx';

type Loaded =
	| { state: 'loading' }
	| { state: 'problem'; problem: NoticesChannelProblem }
	| { state: 'ready'; setting: NoticesChannel };

type Outcome = 'saved' | NoticesChannelProblem;

// The select's value for the setting as it is when it can't be offered by
// name: a channel this admin can't see, or one deleted. Never sent.
const AS_IS = 'as-is';
const NONE = '';
const SAVED = { kind: 'saved', text: 'Saved.' } as const;

function problemText(problem: NoticesChannelProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "The bot couldn't read your channels: this is for the server's admins, and Discord may not have answered. Try again in a minute.";
		case 'unusable-channel':
			return "You can't choose that channel now: it's gone, or you can no longer send messages there. The list is up to date: choose again.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

/** What the select shows for the setting as saved. */
function selectedOf(setting: NoticesChannel): string {
	const { current } = setting;
	if (current.state === 'unset') return NONE;
	if (current.state === 'set' && setting.choices.some((choice) => choice.id === current.id)) return current.id;
	return AS_IS;
}

// A channel set but not among the choices: deleted, out of the admin's sight,
// or one they can view but not send in (set by another admin).
function asIsLabel(current: NoticesChannelState): string {
	if (current.state === 'missing') return 'A deleted channel';
	if (current.state === 'set') return `#${current.name} (you can't send messages here)`;
	return "A channel you can't see";
}

function Status({ setting }: { setting: NoticesChannel }) {
	const { current } = setting;
	switch (current.state) {
		case 'unset':
			return <p>No channel is set yet.</p>;
		case 'missing':
			return <Notice kind="problem">The channel set was deleted. Choose another.</Notice>;
		case 'hidden':
			return <p>It's set to a channel you can't see. Choosing one here replaces it.</p>;
		case 'set':
			return current.botCanPost ? (
				<p>Notices go to #{current.name}.</p>
			) : (
				<Notice kind="problem">
					The bot can't post in #{current.name}. In Discord, give the bot View Channel and Send Messages there.
				</Notice>
			);
	}
}

/**
 * The server's notices channel (decisions 0024 and 0025): where the bot tells
 * a member when a moderator changes their data on the dashboard. Loaded on its
 * own, as the bot asks Discord for the admin's permissions in each channel.
 * Only channels the admin can view and send in are offered; one the bot can't
 * post in may be chosen, and is marked, so the admin can grant it after.
 */
export function NoticesChannelSection({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch | undefined }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [selected, setSelected] = useState(NONE);
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<Outcome | null>(null);

	const show = (setting: NoticesChannel) => {
		setLoaded({ state: 'ready', setting });
		setSelected(selectedOf(setting));
	};

	useEffect(() => {
		let stale = false;
		void loadNoticesChannel(guildId, fetchFn).then((answer) => {
			if (stale) return;
			if (!answer.ok) {
				setLoaded({ state: 'problem', problem: answer.problem });
				return;
			}
			setLoaded({ state: 'ready', setting: answer.setting });
			setSelected(selectedOf(answer.setting));
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn]);

	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		if (selected === AS_IS) return;
		setSaving(true);
		setNotice(null);
		const answer = await saveNoticesChannel(guildId, selected === NONE ? null : selected, fetchFn);
		if (answer.ok) {
			show(answer.setting);
			setNotice('saved');
		} else {
			setNotice(answer.problem);
			// The channels changed under them: show them as they are now.
			if (answer.problem === 'unusable-channel') {
				const fresh = await loadNoticesChannel(guildId, fetchFn);
				if (fresh.ok) show(fresh.setting);
			}
		}
		setSaving(false);
	};

	return (
		<PageSection headingId="notices-channel-heading" title="Notices channel">
			<p>
				Where the bot tells members when a moderator changes their data on the dashboard, pinging only them. Choose a
				channel they can all see.
			</p>
			{loaded.state === 'loading' && <p aria-live="polite">Loading your channels…</p>}
			{loaded.state === 'problem' && <Notice kind="problem">{problemText(loaded.problem)}</Notice>}
			{loaded.state === 'ready' && (
				<form onSubmit={(event) => void onSubmit(event)}>
					<Status setting={loaded.setting} />
					<Field hint="Only text and announcement channels you can send messages in are listed.">
						<label>
							Channel{' '}
							<select value={selected} disabled={saving} onChange={(event) => setSelected(event.target.value)}>
								<option value={NONE}>None</option>
								{selectedOf(loaded.setting) === AS_IS && (
									<option value={AS_IS} disabled>
										{asIsLabel(loaded.setting.current)}
									</option>
								)}
								{loaded.setting.choices.map((choice) => (
									<option key={choice.id} value={choice.id}>
										#{choice.name}
										{choice.botCanPost ? '' : " (the bot can't post here)"}
									</option>
								))}
							</select>
						</label>
					</Field>
					<Button type="submit" disabled={saving || selected === AS_IS || selected === selectedOf(loaded.setting)}>
						{saving ? 'Saving…' : 'Save channel'}
					</Button>
					<FormOutcome
						outcome={
							notice === null ? null : notice === 'saved' ? SAVED : { kind: 'problem', text: problemText(notice) }
						}
					/>
				</form>
			)}
		</PageSection>
	);
}
