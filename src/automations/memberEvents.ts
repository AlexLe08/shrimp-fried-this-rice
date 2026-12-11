import { takeBotChange } from './botChanges.ts';
import { conditionsHold, type MemberState } from './conditions.ts';
import type { TriggerKind } from './spec.ts';
import {
	addPendingMember,
	forgetMember,
	forgetRole,
	forgetUnwatchedRoles,
	getAutomationsTriggeredBy,
	getPendingMembers,
	getRoleHolders,
	getSeededRoles,
	hasAutomations,
	inOneTransaction,
	pauseAutomationsUsingRole,
	recordHolding,
	rolesWatchedBy,
	runUnderWay,
	seedRole,
	startRun,
	takePendingMember,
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

/**
 * Automations that may lead one to another through the roles they give and
 * take: a run started by a role a run at this depth gave isn't started, and
 * is logged. Saving refuses loops it can see (loops.ts); this stops the rest.
 */
export const MAX_CHAIN_DEPTH = 3;

/** What led to a role event: a person (or another bot), or one of this bot's runs at that depth. */
type Cause = { byBot: false } | { byBot: true; depth: number };

const BY_A_PERSON: Cause = { byBot: false };

const windows = new Map<number, { windowStart: number; count: number; dropped: number }>();

function windowOf(automationId: number, now: number) {
	let window = windows.get(automationId);
	if (!window || now - window.windowStart >= 60_000) {
		if (window && window.dropped > 1) {
			console.warn(`Automation ${automationId} dropped ${window.dropped} runs in all over its cap that minute.`);
		}
		window = { windowStart: now, count: 0, dropped: 0 };
		windows.set(automationId, window);
	}
	return window;
}

/** Test-only: forgets the rate windows between tests. Not used in application code. */
export function __resetRateCapForTests(): void {
	windows.clear();
}

function fire(kind: TriggerKind, member: MemberState, now: number, cause: Cause, roleId?: string): void {
	for (const automation of getAutomationsTriggeredBy(member.guildId, kind)) {
		const { trigger, conditions, botChangesTrigger } = automation.spec;
		if (trigger.kind !== 'member_joined' && trigger.roleId !== roleId) continue;
		// The admin's checkbox: unticked, the bot's own role changes don't start it.
		if (cause.byBot && !botChangesTrigger) continue;
		if (!conditionsHold(conditions, member)) continue;
		// A trigger while the member's run waits is ignored without using a slot.
		if (runUnderWay(automation.id, member.userId)) continue;
		const window = windowOf(automation.id, now);
		if (window.count >= MAX_RUNS_PER_MINUTE) {
			// Logged at the first drop, as a burst may have no later event to
			// report it; the total once the minute is over, if more followed.
			if (++window.dropped === 1) {
				console.warn(`Automation ${automation.id} is dropping runs past its ${MAX_RUNS_PER_MINUTE} a minute.`);
			}
			continue;
		}
		const depth = cause.byBot ? cause.depth + 1 : 0;
		if (depth > MAX_CHAIN_DEPTH) {
			console.warn(
				`Automation ${automation.id} wasn't started for member ${member.userId}: ${depth} automations would have led to it, past ${MAX_CHAIN_DEPTH}.`,
			);
			continue;
		}
		if (startRun(automation.id, member.guildId, member.userId, now, depth)) window.count++;
	}
}

/** Compares the member's roles with the record for each seeded role, firing each gain and loss. */
function compareRoles(member: MemberState, now: number): void {
	for (const roleId of getSeededRoles(member.guildId)) {
		const holds = member.roleIds.has(roleId);
		if (recordHolding(member.guildId, roleId, member.userId, holds)) {
			const depth = takeBotChange(member.guildId, member.userId, roleId, holds, now);
			const cause: Cause = depth === null ? BY_A_PERSON : { byBot: true, depth };
			fire(holds ? 'role_gained' : 'role_lost', member, now, cause, roleId);
		}
	}
}

/**
 * A member joined. Their join fires once they're past rules screening, now or
 * on the update that clears it: a role given before then would let them skip
 * it (decision 0028). Only servers with automations keep anyone waiting.
 */
export function memberJoined(member: MemberState, now: number): void {
	if (!hasAutomations(member.guildId)) return;
	if (member.pending) {
		addPendingMember(member.guildId, member.userId, now);
	} else {
		fire('member_joined', member, now, BY_A_PERSON);
	}
	compareRoles(member, now);
}

export function memberUpdated(member: MemberState, now: number): void {
	if (!member.pending && takePendingMember(member.guildId, member.userId)) {
		fire('member_joined', member, now, BY_A_PERSON);
	}
	compareRoles(member, now);
}

export function memberLeft(guildId: string, userId: string): void {
	forgetMember(guildId, userId);
}

/**
 * Brings a server's record up to date with its members and roles as they are
 * now: on startup, for what changed while the bot was down, and once a role
 * starts being watched (R4, on saving an automation). A watched role deleted
 * meanwhile pauses its automations, as a live deletion does, rather than
 * every former holder "losing" it. A role not yet seeded is recorded without
 * firing anything; for the others, each difference fires as it would have
 * live. Members gone are forgotten, and those who cleared screening meanwhile
 * join. Joins while the bot was down aren't seen: nothing records who was a
 * member before. One transaction, so a failure leaves the record as it was.
 */
export function catchUpServer(
	guildId: string,
	members: readonly MemberState[],
	roleIds: ReadonlySet<string>,
	now: number,
): void {
	inOneTransaction(() => {
		forgetUnwatchedRoles(guildId);
		for (const roleId of rolesWatchedBy(guildId)) {
			if (roleIds.has(roleId)) continue;
			pauseAutomationsUsingRole(guildId, roleId, `a role it names (${roleId}) was deleted`);
			forgetRole(guildId, roleId);
		}
		const byId = new Map(members.map((m) => [m.userId, m]));
		const seeded = getSeededRoles(guildId);
		for (const roleId of rolesWatchedBy(guildId)) {
			if (!roleIds.has(roleId)) continue;
			if (!seeded.has(roleId)) {
				seedRole(
					guildId,
					roleId,
					members.filter((m) => m.roleIds.has(roleId)).map((m) => m.userId),
					now,
				);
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
	});
}
