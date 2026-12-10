import { conditionsHold, type MemberState } from './conditions.ts';
import type { TriggerKind } from './spec.ts';
import {
	addPendingMember,
	forgetMember,
	forgetUnwatchedRoles,
	getPendingMembers,
	getRoleHolders,
	getSeededRoles,
	recordHolding,
	rolesWatchedBy,
	seedRole,
	startRun,
	takePendingMember,
	getAutomationsTriggeredBy,
} from './storage.ts';

// Member events turned into runs (decision 0028): a role gained or lost is
// told from the member's roles now against the record of who held it, never
// from discord.js's old member (decision 0027). The runner (R3b) carries the
// runs through their steps.

/**
 * Runs one automation may start a minute, the rest dropped and logged: a raid
 * (hundreds joining at once) can't make the bot flood a channel (decision 0028).
 */
export const MAX_RUNS_PER_MINUTE = 30;

const started = new Map<number, { windowStart: number; count: number; dropped: number }>();

function underCap(automationId: number, now: number): boolean {
	let window = started.get(automationId);
	if (!window || now - window.windowStart >= 60_000) {
		if (window && window.dropped > 0) {
			console.warn(
				`Automation ${automationId} dropped ${window.dropped} runs over its ${MAX_RUNS_PER_MINUTE} a minute.`,
			);
		}
		window = { windowStart: now, count: 0, dropped: 0 };
		started.set(automationId, window);
	}
	if (window.count >= MAX_RUNS_PER_MINUTE) {
		window.dropped++;
		return false;
	}
	window.count++;
	return true;
}

/** Test-only: forgets the rate windows between tests. Not used in application code. */
export function __resetRateCapForTests(): void {
	started.clear();
}

function fire(kind: TriggerKind, member: MemberState, now: number, roleId?: string): void {
	for (const automation of getAutomationsTriggeredBy(member.guildId, kind)) {
		const { trigger, conditions } = automation.spec;
		if (trigger.kind !== 'member_joined' && trigger.roleId !== roleId) continue;
		if (!conditionsHold(conditions, member)) continue;
		if (!underCap(automation.id, now)) continue;
		startRun(automation.id, member.guildId, member.userId, now);
	}
}

/** Compares the member's roles with the record for each seeded role, firing each gain and loss. */
function compareRoles(member: MemberState, now: number): void {
	for (const roleId of getSeededRoles(member.guildId)) {
		const holds = member.roleIds.has(roleId);
		if (recordHolding(member.guildId, roleId, member.userId, holds)) {
			fire(holds ? 'role_gained' : 'role_lost', member, now, roleId);
		}
	}
}

/**
 * A member joined. Their join fires once they're past rules screening, now or
 * on the update that clears it: a role given before then would let them skip
 * it (decision 0028).
 */
export function memberJoined(member: MemberState, now: number): void {
	if (member.pending) {
		addPendingMember(member.guildId, member.userId, now);
	} else {
		fire('member_joined', member, now);
	}
	compareRoles(member, now);
}

export function memberUpdated(member: MemberState, now: number): void {
	if (!member.pending && takePendingMember(member.guildId, member.userId)) {
		fire('member_joined', member, now);
	}
	compareRoles(member, now);
}

export function memberLeft(guildId: string, userId: string): void {
	forgetMember(guildId, userId);
}

/**
 * Brings a server's record up to date with its members as they are now: once
 * on startup, for what changed while the bot was down, and after a role starts
 * being watched. A role not yet seeded is recorded without firing anything;
 * for the others, each difference fires as it would have live. Members gone
 * are forgotten, and those who cleared screening meanwhile join. Joins while
 * the bot was down aren't seen: nothing records who was a member before.
 */
export function catchUpServer(guildId: string, members: readonly MemberState[], now: number): void {
	forgetUnwatchedRoles(guildId);
	const byId = new Map(members.map((m) => [m.userId, m]));
	const seeded = getSeededRoles(guildId);
	for (const roleId of rolesWatchedBy(guildId)) {
		const holders = members.filter((m) => m.roleIds.has(roleId)).map((m) => m.userId);
		if (!seeded.has(roleId)) {
			seedRole(guildId, roleId, holders, now);
			continue;
		}
		for (const userId of getRoleHolders(guildId, roleId)) {
			if (!byId.has(userId)) forgetMember(guildId, userId);
		}
	}
	for (const userId of getPendingMembers(guildId)) {
		if (!byId.has(userId)) forgetMember(guildId, userId);
	}
	for (const member of members) memberUpdated(member, now);
}
