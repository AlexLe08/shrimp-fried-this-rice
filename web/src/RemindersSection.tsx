import { useEffect, useState } from 'react';
import {
	loadRemindersSwitch,
	saveRemindersSwitch,
	type RemindersSwitch,
	type RemindersSwitchProblem,
} from './remindersSwitch.ts';

type Loaded =
	| { state: 'loading' }
	| { state: 'problem'; problem: RemindersSwitchProblem }
	| { state: 'ready'; setting: RemindersSwitch };

type Notice = 'saved' | RemindersSwitchProblem;

function problemText(problem: RemindersSwitchProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "The bot couldn't check you're still an admin: Discord may not have answered. Try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

/**
 * All of the server's reminders on or off at once, as `/reminder master`
 * (decision 0030), which still works. Loaded on its own, as the other
 * sections are. Each reminder keeps its own switch, which this doesn't change.
 */
export function RemindersSection({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch | undefined }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<Notice | null>(null);

	useEffect(() => {
		let stale = false;
		void loadRemindersSwitch(guildId, fetchFn).then((answer) => {
			if (stale) return;
			setLoaded(
				answer.ok ? { state: 'ready', setting: answer.setting } : { state: 'problem', problem: answer.problem },
			);
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn]);

	const toggle = async (enabled: boolean) => {
		setSaving(true);
		setNotice(null);
		const answer = await saveRemindersSwitch(guildId, enabled, fetchFn);
		if (answer.ok) {
			setLoaded({ state: 'ready', setting: answer.setting });
			setNotice('saved');
		} else {
			setNotice(answer.problem);
		}
		setSaving(false);
	};

	return (
		<section aria-labelledby="reminders-heading">
			<h2 id="reminders-heading">Reminders</h2>
			{loaded.state === 'loading' && <p aria-live="polite">Loading the reminders' switch…</p>}
			{loaded.state === 'problem' && <p className="notice notice-problem">{problemText(loaded.problem)}</p>}
			{loaded.state === 'ready' && (
				<>
					<p>
						{loaded.setting.enabled
							? "This server's reminders are on: each sends unless it's switched off or snoozed."
							: "This server's reminders are off: none sends until they're turned back on."}
					</p>
					<button type="button" disabled={saving} onClick={() => void toggle(!loaded.setting.enabled)}>
						{saving ? 'Saving…' : loaded.setting.enabled ? 'Turn all reminders off' : 'Turn reminders back on'}
					</button>
					<p className="hint">The same as /reminder master in Discord. The /reminder status message follows.</p>
					<div aria-live="polite">
						{notice === 'saved' && <p className="notice notice-saved">Saved.</p>}
						{notice !== null && notice !== 'saved' && <p className="notice notice-problem">{problemText(notice)}</p>}
					</div>
				</>
			)}
		</section>
	);
}
