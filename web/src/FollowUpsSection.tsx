import { useEffect, useState, type FormEvent } from 'react';
import {
	loadFollowUps,
	saveFollowUps,
	type FollowUps,
	type FollowUpsChange,
	type FollowUpsProblem,
} from './followUps.ts';
import { Button, Field, Notice, PageSection } from './ui.tsx';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: FollowUpsProblem } | { state: 'ready'; setting: FollowUps };

type Outcome = 'saved' | FollowUpsProblem;

// The form's values: the channel's ID or '' for none chosen yet, the role's ID
// or '' for no ping, and the days as typed.
interface Form {
	channelId: string;
	pingRoleId: string;
	days: string;
}

const NO_PING = '';

function problemText(problem: FollowUpsProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "The bot couldn't read your channels: this is for the server's moderators and admins, and Discord may not have answered. Try again in a minute.";
		case 'unusable-channel':
			return "You can't choose that channel now: it's gone, or you can no longer send messages there. The list is up to date: choose again.";
		case 'unknown-role':
			return 'That role is no longer in the server. The list is up to date: choose again.';
		case 'role-not-pingable':
			return 'No one may mention that role, and you can\'t mention it yourself (Mention Everyone) in that channel, so the bot won\'t ping it for you. Turn on "Allow anyone to @mention this role" in its settings, or choose another.';
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

function formOf(setting: FollowUps): Form {
	const channel = setting.channel;
	const offered = channel?.state === 'set' && setting.channels.some((choice) => choice.id === channel.id);
	return {
		channelId: offered ? channel.id : '',
		pingRoleId: setting.pingRoleId !== null && setting.pingRoleExists ? setting.pingRoleId : NO_PING,
		days: String(setting.followUpDays),
	};
}

function Status({ setting }: { setting: FollowUps }) {
	const { channel } = setting;
	const lines: { text: string; problem: boolean }[] = [];
	if (channel === null) lines.push({ text: 'Not set up yet: choose a channel for follow-ups.', problem: false });
	else if (channel.state === 'missing')
		lines.push({ text: 'The channel set was deleted, so follow-ups wait. Choose another.', problem: true });
	else if (channel.state === 'hidden')
		lines.push({ text: "Follow-ups go to a channel you can't see. Choosing one here replaces it.", problem: false });
	else if (!channel.botCanPost)
		lines.push({
			text: `The bot can't post in #${channel.name}. In Discord, give it View Channel and Send Messages there.`,
			problem: true,
		});
	else lines.push({ text: `Follow-ups go to #${channel.name}.`, problem: false });
	// The list offers only channels they can send in, so the form starts with none chosen.
	if (channel?.state === 'set' && !setting.channels.some((choice) => choice.id === channel.id))
		lines.push({
			text: `You can't send messages in #${channel.name}, so choose a channel you can to save.`,
			problem: false,
		});
	if (setting.paused)
		lines.push({
			text: 'Follow-ups are paused: Discord refused one. Saving the channel resumes them, once the bot may post there.',
			problem: true,
		});
	if (setting.pingRoleId !== null && !setting.pingRoleExists)
		lines.push({ text: 'The role it pinged was deleted, so it pings no one.', problem: true });
	else if (setting.pingRoleId !== null && !setting.botCanPing)
		lines.push({
			text: 'The bot may not reach the role: allow anyone to mention it, or give the bot Mention Everyone in the channel.',
			problem: true,
		});
	return (
		<>
			{lines.map(({ text, problem }) =>
				problem ? (
					<Notice key={text} kind="problem">
						{text}
					</Notice>
				) : (
					<p key={text}>{text}</p>
				),
			)}
		</>
	);
}

/**
 * Trial member follow-ups on the FFXIV page (decision 0030), the moderators',
 * as `/recruit config` sets them until the command goes: the channel
 * `/recruit` posts a follow-up in, the role it pings, and the days until one
 * for members added from then on. Loaded on its own, as the bot asks Discord
 * for the moderator's permissions in each channel. The bot checks everything
 * again on save.
 */
export function FollowUpsSection({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch | undefined }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [form, setForm] = useState<Form>({ channelId: '', pingRoleId: NO_PING, days: '' });
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<Outcome | null>(null);

	const show = (setting: FollowUps) => {
		setLoaded({ state: 'ready', setting });
		setForm(formOf(setting));
	};

	useEffect(() => {
		let stale = false;
		void loadFollowUps(guildId, fetchFn).then((answer) => {
			if (stale) return;
			if (answer.ok) show(answer.setting);
			else setLoaded({ state: 'problem', problem: answer.problem });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn]);

	const edit = (next: Partial<Form>) => {
		setForm({ ...form, ...next });
		setNotice(null);
	};

	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		const change: FollowUpsChange = {
			channelId: form.channelId,
			pingRoleId: form.pingRoleId === NO_PING ? null : form.pingRoleId,
			followUpDays: Number(form.days),
		};
		setSaving(true);
		setNotice(null);
		const answer = await saveFollowUps(guildId, change, fetchFn);
		if (answer.ok) {
			show(answer.setting);
			setNotice('saved');
		} else {
			setNotice(answer.problem);
			// The channels or roles changed under them: show them as they are now, keeping the days.
			if (answer.problem === 'unusable-channel' || answer.problem === 'unknown-role') {
				const fresh = await loadFollowUps(guildId, fetchFn);
				if (fresh.ok) {
					setLoaded({ state: 'ready', setting: fresh.setting });
					setForm({ ...formOf(fresh.setting), days: form.days });
				}
			}
		}
		setSaving(false);
	};

	return (
		<PageSection headingId="follow-ups-heading" title="Trial member follow-ups">
			<p>
				Where <code>/recruit</code> posts when a trial member's follow-up is due, and who it pings. The same as{' '}
				<code>/recruit config</code> in Discord.
			</p>
			{loaded.state === 'loading' && <p aria-live="polite">Loading your channels…</p>}
			{loaded.state === 'problem' && <Notice kind="problem">{problemText(loaded.problem)}</Notice>}
			{loaded.state === 'ready' && (
				<FollowUpsForm
					setting={loaded.setting}
					form={form}
					saving={saving}
					notice={notice}
					edit={edit}
					onSubmit={(event) => void onSubmit(event)}
				/>
			)}
		</PageSection>
	);
}

function FollowUpsForm({
	setting,
	form,
	saving,
	notice,
	edit,
	onSubmit,
}: {
	setting: FollowUps;
	form: Form;
	saving: boolean;
	notice: Outcome | null;
	edit: (next: Partial<Form>) => void;
	onSubmit: (event: FormEvent) => void;
}) {
	const days = Number(form.days);
	const daysValid = Number.isInteger(days) && days >= setting.minDays && days <= setting.maxDays;
	const saved = formOf(setting);
	// Saving the channel as it is resumes paused follow-ups, so it counts as a change then.
	const changed =
		setting.paused ||
		form.channelId !== saved.channelId ||
		form.pingRoleId !== saved.pingRoleId ||
		form.days !== saved.days;
	return (
		<form onSubmit={onSubmit}>
			<Status setting={setting} />
			<Field hint="Only text channels you can send messages in are listed.">
				<label>
					Channel{' '}
					<select value={form.channelId} onChange={(event) => edit({ channelId: event.target.value })}>
						<option value="" disabled>
							Choose a channel
						</option>
						{setting.channels.map((choice) => (
							<option key={choice.id} value={choice.id}>
								#{choice.name}
								{choice.botCanPost ? '' : " (the bot can't post here)"}
							</option>
						))}
					</select>
				</label>
			</Field>
			<label>
				Ping{' '}
				<select value={form.pingRoleId} onChange={(event) => edit({ pingRoleId: event.target.value })}>
					<option value={NO_PING}>No one</option>
					{setting.roles.map((role) => (
						<option key={role.id} value={role.id}>
							@{role.name}
							{role.mentionable ? '' : ' (takes Mention Everyone)'}
						</option>
					))}
				</select>
			</label>
			<Field hint={`For trial members added from now on, ${setting.minDays} to ${setting.maxDays} days.`}>
				<label>
					Days until a follow-up{' '}
					<input
						type="number"
						min={setting.minDays}
						max={setting.maxDays}
						step={1}
						value={form.days}
						onChange={(event) => edit({ days: event.target.value })}
					/>
				</label>
			</Field>
			<Button type="submit" disabled={saving || form.channelId === '' || !daysValid || !changed}>
				{saving ? 'Saving…' : 'Save follow-ups'}
			</Button>
			<div aria-live="polite">
				{notice === 'saved' && <Notice kind="saved">Saved.</Notice>}
				{notice !== null && notice !== 'saved' && <Notice kind="problem">{problemText(notice)}</Notice>}
			</div>
		</form>
	);
}
