import { RESTJSONErrorCodes, escapeMarkdown, type MessageCreateOptions } from 'discord.js';
import {
	DISCORD_MESSAGE_LIMIT,
	describeDiscordFailure,
	fitTo,
	isNoLongerMember,
	isRefusedByDiscord,
} from '../core/discord.ts';
import type { ScheduledCheck } from '../core/scheduler.ts';
import { dropBotChange, noteBotChange, renewBotChange } from './botChanges.ts';
import { conditionHolds } from './conditions.ts';
import { memberState, type AutomationMember } from './discordMembers.ts';
import type { AutomationSpec, Step } from './spec.ts';
import {
	advanceRun,
	endRun,
	getAutomation,
	getAutomationSwitch,
	getDueRuns,
	pauseAutomation,
	type Automation,
	type RunRow,
} from './storage.ts';

// Carries automations' runs through their steps (decision 0028): each poll,
// every run whose next step is due goes as far as it can, up to a wait or its
// end. Progress is saved after each step, so a step already posted isn't
// posted again (short of a post Discord took but whose answer was lost).

/** Runs taken a poll, soonest first; a raid's backlog drains over the next polls. */
export const RUNS_PER_POLL = 100;

/**
 * A run that couldn't go on (Discord failing, the server unavailable) is due
 * again this much later: behind the others, so a hundred stuck runs can't
 * hold up every other server's.
 */
export const RETRY_AFTER_MS = 60_000;

interface Sendable {
	send(options: MessageCreateOptions): Promise<unknown>;
}

interface RunnerChannel {
	isSendable(): this is Sendable;
}

/** What the runner needs of a server; discord.js's Guild fits it. */
export interface RunnerGuild {
	id: string;
	name: string;
	/** False in an outage: discord.js keeps the server, without its channels. */
	available: boolean;
	members: {
		fetch(options: { user: string; force: true; cache: false }): Promise<AutomationMember>;
		addRole(options: { user: string; role: string; reason: string }): Promise<unknown>;
		removeRole(options: { user: string; role: string; reason: string }): Promise<unknown>;
	};
	channels: { cache: { get(id: string): RunnerChannel | undefined } };
}

/** What the runner needs of the client: discord.js's Client fits it. */
export interface RunnerClient {
	guilds: { cache: { get(id: string): RunnerGuild | undefined } };
}

/** The runner for startScheduler. */
export function automationRunCheck(client: RunnerClient, now: () => number = Date.now): ScheduledCheck {
	return { name: 'Automation runs', run: (signal) => runDue(client, signal, now) };
}

/** How a step leaves the run: on to the next, done, waiting, to try again later, or the automation paused. */
type Outcome = 'next' | 'end' | 'retry' | { waitUntil: number } | { pause: string };

async function runDue(client: RunnerClient, signal: AbortSignal, now: () => number): Promise<void> {
	for (const run of getDueRuns(now(), RUNS_PER_POLL)) {
		if (signal.aborted) break;
		// One try per run: one failing mustn't stop the batch (AGENTS.md).
		try {
			await carryOn(client, run, signal, now);
		} catch (error) {
			console.error(`Automation run ${run.id} failed (automation ${run.automation_id}):`, error);
		}
	}
}

async function carryOn(client: RunnerClient, run: RunRow, signal: AbortSignal, now: () => number): Promise<void> {
	const automation = getAutomation(run.guild_id, run.automation_id);
	if (!automation) {
		// Deleted: its runs go with it. Saved but failing its check (logged by
		// storage; a rollback past a spec change, say): paused, its runs kept,
		// rather than every waiting check-in deleted (decision 0028).
		if (getAutomationSwitch(run.automation_id)) {
			pauseAutomation(run.automation_id, 'its saved settings no longer pass their check');
			return;
		}
		return endRun(run.id);
	}
	// Not in the server any more, or in an outage: tried again later, behind the others.
	const guild = client.guilds.cache.get(run.guild_id);
	if (!guild || !guild.available) {
		advanceRun(run.id, run.step, now() + RETRY_AFTER_MS);
		return;
	}

	for (let index = run.step; ; index++) {
		// Stopping between steps is safe, as each step's progress is saved:
		// a shutdown waits for the step under way only (core/scheduler.ts).
		if (signal.aborted) return;
		// Another run in this batch may have paused it, or an admin switched it
		// off: its runs wait where they are.
		const current = getAutomationSwitch(automation.id);
		if (!current || !current.enabled || current.pausedReason !== null) return;
		// Steps edited away end the run (an edit between polls ends it anyway).
		const step = automation.spec.steps[index];
		if (!step) return endRun(run.id);
		const outcome = await take(step, guild, automation, run, index, now);
		if (outcome === 'next') {
			// An edit to its trigger or steps while this step waited on Discord
			// ended the run (storage's updateAutomation): the rest of the old
			// steps aren't taken.
			if (!advanceRun(run.id, index + 1, run.due_at)) return;
			continue;
		}
		if (outcome === 'end') return endRun(run.id);
		if (outcome === 'retry') {
			advanceRun(run.id, index, now() + RETRY_AFTER_MS);
			return;
		}
		if ('waitUntil' in outcome) {
			advanceRun(run.id, index + 1, outcome.waitUntil);
			return;
		}
		console.error(`Pausing automation ${automation.id} in server ${guild.id}: ${outcome.pause}.`);
		pauseAutomation(automation.id, outcome.pause);
		// The run stays at this step, to carry on once an admin resumes it.
		advanceRun(run.id, index, run.due_at);
		return;
	}
}

async function take(
	step: Step,
	guild: RunnerGuild,
	automation: Automation,
	run: RunRow,
	index: number,
	now: () => number,
): Promise<Outcome> {
	switch (step.kind) {
		case 'wait':
			return { waitUntil: now() + step.minutes * 60_000 };
		case 'check':
			return check(step.condition, guild, run.user_id);
		case 'post':
			return post(step.channelId, step.message, guild, automation.spec, run.user_id, index);
		case 'add_roles':
		case 'remove_roles':
			return changeRoles(step.roleIds, step.kind === 'add_roles', guild, automation, run, now);
	}
}

/** Discord's limit for an audit log reason, counted URL-encoded (its Audit Logs page, checked 2026-12-10). */
const AUDIT_LOG_REASON_LIMIT = 512;

/**
 * The automation named as the reason in the server's audit log. A name of 100
 * characters outside ASCII (Japanese, say) can pass 512 once URL-encoded,
 * which Discord would refuse, pausing the automation: it's cut until it fits.
 */
export function auditLogReason(name: string): string {
	const chars = [...`Automation: ${name}`];
	while (encodeURIComponent(chars.join('')).length > AUDIT_LOG_REASON_LIMIT) chars.pop();
	return chars.join('');
}

/**
 * Gives or takes the member each role, one request a role (Discord's own
 * add and remove: no fetch, and giving a role they have changes nothing, so
 * a step tried again after a failure part way is safe). Each change is noted
 * first as the bot's (botChanges.ts), as its member update can come before
 * Discord's answer, and its 30 s counted again from that answer, as
 * discord.js may have waited out rate limits and retries first. A failure
 * Discord didn't refuse (a timeout, a 5xx) may still have changed the role,
 * so its note is left to lapse rather than dropped: otherwise that update
 * would count as a person's, starting unticked automations and losing the
 * chain's depth. The reason shows in the server's audit log.
 */
async function changeRoles(
	roleIds: readonly string[],
	add: boolean,
	guild: RunnerGuild,
	automation: Automation,
	run: RunRow,
	now: () => number,
): Promise<Outcome> {
	const reason = auditLogReason(automation.name);
	for (const roleId of roleIds) {
		noteBotChange(guild.id, run.user_id, roleId, add, run.depth, now());
		try {
			const options = { user: run.user_id, role: roleId, reason };
			await (add ? guild.members.addRole(options) : guild.members.removeRole(options));
			renewBotChange(guild.id, run.user_id, roleId, add, now());
		} catch (error) {
			if (isNoLongerMember(error) || isRefusedByDiscord(error)) dropBotChange(guild.id, run.user_id, roleId, add);
			else renewBotChange(guild.id, run.user_id, roleId, add, now());
			if (isNoLongerMember(error)) return 'end';
			const doing = add ? 'give' : 'take';
			console.error(
				`An automation couldn't ${doing} role ${roleId} for member ${run.user_id}: ${describeDiscordFailure(error)}`,
			);
			// Missing Permissions (no Manage Roles, or the role at or above the
			// bot's highest) and a deleted role hold for every member until an
			// admin acts, so the automation pauses; the rest are tried again.
			if (!isRefusedByDiscord(error)) return 'retry';
			return error.code === RESTJSONErrorCodes.UnknownRole
				? { pause: `role ${roleId} was deleted` }
				: { pause: `Discord refused to ${doing} role ${roleId} (${error.code})` };
		}
	}
	return 'next';
}

async function check(
	condition: Extract<Step, { kind: 'check' }>['condition'],
	guild: RunnerGuild,
	userId: string,
): Promise<Outcome> {
	try {
		// Fresh, not the cache: a check-in's "still a Guest?" comes 30 days on.
		const member = await guild.members.fetch({ user: userId, force: true, cache: false });
		return conditionHolds(condition, memberState(member)) ? 'next' : 'end';
	} catch (error) {
		if (isNoLongerMember(error)) return 'end';
		console.error(`Couldn't fetch member ${userId} of server ${guild.id}: ${describeDiscordFailure(error)}`);
		// Any other refusal holds for every member of the server until an
		// admin acts (AGENTS.md: never retried every poll); others are tried again.
		return isRefusedByDiscord(error) ? { pause: `Discord refused to look up a member (${error.code})` } : 'retry';
	}
}

/** Minutes the run has waited before this step: what `{days}` says. */
function waitedBefore(spec: AutomationSpec, index: number): number {
	return spec.steps.slice(0, index).reduce((total, s) => total + (s.kind === 'wait' ? s.minutes : 0), 0);
}

/**
 * The message with its placeholders filled, in one pass so a value holding a
 * placeholder (or `$&`, which a string replacement would read) stays as it
 * is. The member is mentioned and the role shown as a mention, but only the
 * member is pinged (allowedMentions): an admin's `@everyone` or role mention
 * shows as text (decision 0028). The server's name is shown as written, not
 * as markdown. Cut to Discord's limit, which placeholders can push it past.
 */
export function fillMessage(
	message: string,
	values: { userId: string; serverName: string; roleId: string | null; minutesWaited: number },
): string {
	const filled = message.replace(/\{(user|server|role|days)\}/g, (_match, name: string) => {
		switch (name) {
			case 'user':
				return `<@${values.userId}>`;
			case 'server':
				return escapeMarkdown(values.serverName);
			case 'role':
				return values.roleId ? `<@&${values.roleId}>` : '';
			default:
				return String(Math.floor(values.minutesWaited / (24 * 60)));
		}
	});
	return fitTo(filled, DISCORD_MESSAGE_LIMIT);
}

async function post(
	channelId: string,
	message: string,
	guild: RunnerGuild,
	spec: AutomationSpec,
	userId: string,
	index: number,
): Promise<Outcome> {
	// The automation's own server's channels only, never the client's: a
	// channel ID from elsewhere isn't found here. discord.js's isSendable only
	// says it's a kind of channel one sends to; permissions are Discord's to
	// refuse at send.
	const channel = guild.channels.cache.get(channelId);
	if (!channel || !channel.isSendable()) {
		return { pause: `channel ${channelId} isn't one of this server's channels the bot can post in` };
	}
	const content = fillMessage(message, {
		userId,
		serverName: guild.name,
		roleId: spec.trigger.kind === 'member_joined' ? null : spec.trigger.roleId,
		minutesWaited: waitedBefore(spec, index),
	});
	try {
		await channel.send({ content, allowedMentions: { parse: [], users: [userId] } });
		return 'next';
	} catch (error) {
		console.error(`An automation's post in channel ${channelId} failed: ${describeDiscordFailure(error)}`);
		// A deleted channel or a refusal holds for every run until an admin
		// acts, so the automation pauses, shown on its page, rather than
		// trying every poll; network errors and 5xx are tried again.
		if (!isRefusedByDiscord(error)) return 'retry';
		return error.code === RESTJSONErrorCodes.UnknownChannel
			? { pause: `channel ${channelId} was deleted` }
			: { pause: `Discord refused a post in channel ${channelId} (${error.code})` };
	}
}
