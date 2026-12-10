import { RESTJSONErrorCodes, type MessageCreateOptions } from 'discord.js';
import {
	DISCORD_MESSAGE_LIMIT,
	describeDiscordFailure,
	fitTo,
	isNoLongerMember,
	isRefusedByDiscord,
} from '../core/discord.ts';
import type { ScheduledCheck } from '../core/scheduler.ts';
import { conditionHolds } from './conditions.ts';
import { memberState, type AutomationMember } from './discordMembers.ts';
import type { AutomationSpec, Step } from './spec.ts';
import {
	advanceRun,
	endRun,
	getAutomation,
	getDueRuns,
	pauseAutomation,
	type Automation,
	type RunRow,
} from './storage.ts';

// Carries automations' runs through their steps (decision 0028): each poll,
// every run whose next step is due goes as far as it can, up to a wait or its
// end. Progress is saved after each step, so a failure partway never repeats
// a post already made.

/** Runs taken a poll, soonest first; a raid's backlog drains over the next polls. */
export const RUNS_PER_POLL = 100;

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
	members: { fetch(options: { user: string; force: true; cache: false }): Promise<AutomationMember> };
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

/** Why a step stopped the run where it is: done for good, waiting, or to try again next poll. */
type Outcome = 'next' | 'end' | 'retry' | { waitUntil: number } | { pause: string };

async function runDue(client: RunnerClient, signal: AbortSignal, now: () => number): Promise<void> {
	for (const run of getDueRuns(now(), RUNS_PER_POLL)) {
		if (signal.aborted) break;
		// One try per run: one failing mustn't stop the batch (AGENTS.md).
		try {
			await carryOn(client, run, now);
		} catch (error) {
			console.error(`Automation run ${run.id} failed (automation ${run.automation_id}):`, error);
		}
	}
}

async function carryOn(client: RunnerClient, run: RunRow, now: () => number): Promise<void> {
	const automation = getAutomation(run.guild_id, run.automation_id);
	// Its spec failing its check (logged by storage), or gone: nothing to run.
	if (!automation) return endRun(run.id);
	// The bot isn't in the server, or it's in an outage: the next poll tries again.
	const guild = client.guilds.cache.get(run.guild_id);
	if (!guild) return;

	for (let index = run.step; ; index++) {
		// Steps edited away since the run started end it there.
		const step = automation.spec.steps[index];
		if (!step) return endRun(run.id);
		const outcome = await take(step, guild, automation, run, index, now());
		if (outcome === 'next') {
			advanceRun(run.id, index + 1, run.due_at);
			continue;
		}
		if (outcome === 'end') return endRun(run.id);
		if (outcome === 'retry') return advanceRun(run.id, index, run.due_at);
		if ('waitUntil' in outcome) return advanceRun(run.id, index + 1, outcome.waitUntil);
		console.error(`Pausing automation ${automation.id} in server ${guild.id}: ${outcome.pause}.`);
		pauseAutomation(automation.id, outcome.pause);
		// The run stays at this step, to carry on once an admin resumes it.
		return advanceRun(run.id, index, run.due_at);
	}
}

async function take(
	step: Step,
	guild: RunnerGuild,
	automation: Automation,
	run: RunRow,
	index: number,
	now: number,
): Promise<Outcome> {
	switch (step.kind) {
		case 'wait':
			return { waitUntil: now + step.minutes * 60_000 };
		case 'check':
			return check(step.condition, guild, run.user_id);
		case 'post':
			return post(step.channelId, step.message, guild, automation.spec, run.user_id, index);
		default:
			// The spec allows them, but nothing gives or takes roles before R6.
			return { pause: 'giving and taking roles comes in a later update' };
	}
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
		return 'retry';
	}
}

/** Minutes the run has waited before this step: what `{days}` says. */
function waitedBefore(spec: AutomationSpec, index: number): number {
	return spec.steps.slice(0, index).reduce((total, s) => total + (s.kind === 'wait' ? s.minutes : 0), 0);
}

/**
 * The message with its placeholders filled. The member is mentioned and the
 * role shown as a mention, but only the member is pinged (allowedMentions):
 * an admin's `@everyone` or role mention shows as text (decision 0028). Cut to
 * Discord's limit, which placeholders can push it past.
 */
export function fillMessage(
	message: string,
	values: { userId: string; serverName: string; roleId: string | null; minutesWaited: number },
): string {
	const filled = message
		.replaceAll('{user}', `<@${values.userId}>`)
		.replaceAll('{server}', values.serverName)
		.replaceAll('{role}', values.roleId ? `<@&${values.roleId}>` : '')
		.replaceAll('{days}', String(Math.floor(values.minutesWaited / (24 * 60))));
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
	// channel ID from elsewhere is "not found" here.
	const channel = guild.channels.cache.get(channelId);
	if (!channel || !channel.isSendable()) {
		return { pause: `channel ${channelId} is gone, or the bot can't post there` };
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
