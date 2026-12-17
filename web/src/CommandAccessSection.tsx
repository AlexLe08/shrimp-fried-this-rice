import { useEffect, useState } from 'react';
import {
	loadCommandAccess,
	type CommandAccess,
	type CommandAccessProblem,
	type CommandAccessReport,
} from './commandAccess.ts';
import { Button, Notice, PageSection } from './ui.tsx';

type Loaded =
	| { state: 'loading' }
	| { state: 'problem'; problem: CommandAccessProblem }
	| { state: 'ready'; report: CommandAccessReport };

function problemText(problem: CommandAccessProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out, so the bot couldn't check.";
		case 'not-found':
			return "The bot couldn't check: this is for the server's admins, and Discord may not have answered.";
		case 'unavailable':
			return "The bot couldn't read the commands' permissions from Discord just now.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then check again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting.";
		case 'failed':
			return 'Something went wrong checking.';
	}
}

const tierRoles = (command: CommandAccess) => (command.tier === 'admin' ? 'admin roles' : 'admin and moderator roles');

function CommandRow({
	command,
	roleCounts,
}: {
	command: CommandAccess;
	roleCounts: { admin: number; moderator: number };
}) {
	const chosen = command.tier === 'admin' ? roleCounts.admin : roleCounts.admin + roleCounts.moderator;
	let verdict: string;
	if (!command.registered) verdict = "Discord doesn't have this command on the bot yet.";
	else if (chosen === 0) verdict = `No ${tierRoles(command)} are chosen yet.`;
	else if (command.blocked.length === 0) verdict = `Every one of the ${tierRoles(command)} can use it.`;
	else verdict = `These ${tierRoles(command)} can't use it yet:`;
	return (
		<li>
			<code>/{command.name}</code>, for {command.tier === 'admin' ? 'admins' : 'moderators and admins'}. {verdict}
			{command.registered && command.blocked.length > 0 && (
				<ul>
					{command.blocked.map((role) => (
						<li key={role.id}>
							{role.name}
							{role.reason === 'denied' ? ' (turned off in Discord)' : ''}
						</li>
					))}
				</ul>
			)}
			{command.registered && command.limitedToChannels && (
				<p className="hint">Discord also turns it off in some channels (Administrators aside).</p>
			)}
			{command.name === 'collectionadmin' && (
				<p className="hint">Its catalog subcommands stay the admins', whatever Discord allows.</p>
			)}
		</li>
	);
}

function Step({ botName }: { botName: string }) {
	return (
		<p className="hint">
			To let a role use a command: in Discord, open Server Settings → Integrations, choose Manage beside {botName}, pick
			the command, add the role, and allow it. Allow it on the command itself: allowing a role for the whole bot doesn't
			get past the command's Manage Server requirement. The bot can't change this for you.
		</p>
	);
}

/**
 * Which admin and moderator roles can't use the admin commands in Discord yet
 * (decision 0025). The commands keep Discord's Manage Server default, which
 * only the server can widen, in Integrations; this shows where a role chosen
 * on this page still needs it. Loaded after the rest of the page, as Discord
 * took up to 2.6 s to answer the bot, and again whenever the roles are saved
 * (`rolesKey`) or the admin asks after changing Integrations. When the bot
 * can't read it, the step is given alone.
 */
export function CommandAccessSection({
	guildId,
	fetchFn,
	rolesKey,
	roleCounts,
}: {
	guildId: string;
	fetchFn?: typeof fetch | undefined;
	/** Changes when the saved roles do, to check again. */
	rolesKey: string;
	roleCounts: { admin: number; moderator: number };
}) {
	const [attempt, setAttempt] = useState(0);
	// Each answer kept with what it was asked for, so a new check shows as
	// loading until its own answer comes, without resetting state in the effect.
	const asking = `${guildId}|${rolesKey}|${attempt}`;
	const [answered, setAnswered] = useState<{ asked: string; loaded: Loaded } | null>(null);
	const loaded: Loaded = answered?.asked === asking ? answered.loaded : { state: 'loading' };

	useEffect(() => {
		let stale = false;
		void loadCommandAccess(guildId, fetchFn).then((answer) => {
			if (stale) return;
			setAnswered({
				asked: asking,
				loaded: answer.ok ? { state: 'ready', report: answer.report } : { state: 'problem', problem: answer.problem },
			});
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, asking]);

	return (
		<PageSection headingId="command-access-heading" title="Command access">
			<p>
				Discord decides who can use the bot's admin commands. They start out needing Manage Server, so a role chosen
				above may still need allowing in Discord.
			</p>
			<div aria-live="polite">
				{loaded.state === 'loading' && <p>Checking with Discord…</p>}
				{loaded.state === 'problem' && (
					<>
						<Notice kind="problem">{problemText(loaded.problem)}</Notice>
						<Step botName="the bot" />
					</>
				)}
				{loaded.state === 'ready' && (
					<>
						<ul>
							{loaded.report.commands.map((command) => (
								<CommandRow key={command.name} command={command} roleCounts={roleCounts} />
							))}
						</ul>
						{loaded.report.commands.some((command) => command.blocked.length > 0) && (
							<Step botName={loaded.report.botName} />
						)}
					</>
				)}
			</div>
			<Button type="button" disabled={loaded.state === 'loading'} onClick={() => setAttempt((count) => count + 1)}>
				Check again
			</Button>
		</PageSection>
	);
}
