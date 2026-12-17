import { useEffect, useId, useState } from 'react';
import type { RequestProblem } from './api.ts';
import {
	fromNowText,
	intervalText,
	loadReminders,
	plural,
	type Reminder,
	type ReminderState,
	type ServerReminders,
} from './reminders.ts';
import { HOME_PATH } from './routes.ts';
import { LoadProblem, PageSection } from './ui.tsx';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: RequestProblem } | ({ state: 'ready' } & ServerReminders);

function problemText(problem: RequestProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This page is for a server's admins, in a server the bot is in. If that's you, Discord may not have answered: try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

// Worded from the bot's clock, so a browser's wrong clock can't shift it; the
// exact time, in the viewer's own time zone, is the element's tooltip. As of
// the page load: it doesn't update while open (live updates come after the
// plan, docs/plans/dashboard-pages-to-app.md).
function When({ at, now }: { at: number; now: number }) {
	const date = new Date(at);
	return (
		<time
			dateTime={date.toISOString()}
			title={date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
		>
			{fromNowText(at, now)}
		</time>
	);
}

function StateText({ state, now }: { state: ReminderState; now: number }) {
	switch (state.kind) {
		case 'paused':
			return <>Paused: this server's reminders are off.</>;
		case 'disabled':
			return <>Disabled.</>;
		case 'snoozed':
			return (
				<>
					Snoozed, next <When at={state.at} now={now} />.
				</>
			);
		case 'due':
			return <>Due on the next check.</>;
		case 'scheduled':
			return (
				<>
					Next <When at={state.at} now={now} />.
				</>
			);
	}
}

function ReminderSection({ reminder, now }: { reminder: Reminder; now: number }) {
	const headingId = useId();
	const channel =
		reminder.channel.name === null
			? `a channel the bot can't see (ID ${reminder.channel.id})`
			: `#${reminder.channel.name}`;
	// The setting, not what Discord gets: a message with a link, or a channel
	// without Embed Links, is still sent as plain text (reminderMessage.ts).
	const format = reminder.embed ? 'set to an embed' : 'set to plain text';
	return (
		<PageSection headingId={headingId} title={reminder.label}>
			<p>
				Every {intervalText(reminder.intervalMinutes)} in {channel}, {format}.
			</p>
			<p>
				<StateText state={reminder.state} now={now} />
			</p>
			<blockquote>{reminder.message}</blockquote>
		</PageSection>
	);
}

/**
 * A server's reminders, read-only (decision 0038, P3), for its admins:
 * changing them is still `/reminder`'s, in Discord. What it shows and how is
 * the bot's own page's, moved as it was.
 */
export function RemindersPage({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let stale = false;
		void loadReminders(guildId, fetchFn).then((answer) => {
			if (stale) return;
			setLoaded(answer.ok ? { state: 'ready', ...answer.value } : { state: 'problem', problem: answer.problem });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, attempt]);

	if (loaded.state === 'loading') return <p>Loading the reminders…</p>;

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<LoadProblem
				text={problemText(loaded.problem)}
				way={
					final
						? { href: HOME_PATH, label: 'Go to the dashboard' }
						: {
								retry: () => {
									setLoaded({ state: 'loading' });
									setAttempt((count) => count + 1);
								},
							}
				}
			/>
		);
	}

	return (
		<>
			<p>
				{loaded.masterEnabled
					? 'Reminders are on for this server.'
					: 'Reminders are off for this server (/reminder master), so none are sent.'}{' '}
				{plural(loaded.reminders.length, 'reminder')} of {loaded.max}. Change them with <code>/reminder</code> in
				Discord.
			</p>
			{loaded.reminders.length === 0 ? (
				<p>
					No reminders yet. Use <code>/reminder create</code> in Discord to add one.
				</p>
			) : (
				loaded.reminders.map((reminder) => (
					<ReminderSection key={reminder.label} reminder={reminder} now={loaded.now} />
				))
			)}
		</>
	);
}
