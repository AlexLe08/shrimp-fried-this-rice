import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { __resetForTests } from '../../src/core/database.ts';
import type { MemberState } from '../../src/automations/conditions.ts';
import type { AutomationSpec } from '../../src/automations/spec.ts';
import { __resetBotChangesForTests, noteBotChange } from '../../src/automations/botChanges.ts';
import {
	MAX_CHAIN_DEPTH,
	MAX_RUNS_PER_MINUTE,
	__resetRateCapForTests,
	catchUpServer,
	memberJoined,
	memberLeft,
	memberUpdated,
} from '../../src/automations/memberEvents.ts';
import {
	createAutomation,
	deleteAutomation,
	deleteGuildAutomations,
	getMemberRuns,
	getPendingMembers,
	getRoleHolders,
	getAutomation,
	getSeededRoles,
	pauseAutomation,
	seedRole,
	setAutomationEnabled,
	updateAutomation,
} from '../../src/automations/storage.ts';

const GUEST = '111111111111111111';
const FC = '222222222222222222';
const CHANNEL = '333333333333333333';

/** The roles the test server has. */
const ROLES = new Set([GUEST, FC]);

const post = { kind: 'post', channelId: CHANNEL, message: 'hi {user}' } as const;

function spec(trigger: AutomationSpec['trigger'], conditions: AutomationSpec['conditions'] = []): AutomationSpec {
	return { version: 1, trigger, conditions, steps: [post], botChangesTrigger: false };
}

function automation(name: string, s: AutomationSpec, guildId = 'g1'): number {
	const result = createAutomation(guildId, { name, spec: s }, 'admin', 0);
	if (!result.ok) throw new Error(result.error);
	return result.value.id;
}

function member(userId: string, roles: string[] = [], extra: Partial<MemberState> = {}): MemberState {
	return { guildId: 'g1', userId, roleIds: new Set(roles), pending: false, isBot: false, ...extra };
}

function runsOf(userId: string, guildId = 'g1'): number[] {
	return getMemberRuns(guildId, userId).map((run) => run.automation_id);
}

beforeEach(() => {
	__resetForTests();
	__resetRateCapForTests();
	__resetBotChangesForTests();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('a role gained or lost', () => {
	it('starts a run of the automations triggered by that role, once the role is seeded', () => {
		const checkIn = automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		automation('fc welcome', spec({ kind: 'role_gained', roleId: FC }));
		seedRole('g1', GUEST, [], 0);
		seedRole('g1', FC, [], 0);

		memberUpdated(member('u1', [GUEST]), 1000);

		expect(runsOf('u1')).toEqual([checkIn]);
		expect(getMemberRuns('g1', 'u1')[0]).toMatchObject({ step: 0, due_at: 1000, started_at: 1000 });
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set(['u1']));
	});

	it("doesn't count a role not seeded yet: turning one on fires for nobody already holding it", () => {
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));

		memberUpdated(member('u1', [GUEST]), 1000);

		expect(runsOf('u1')).toEqual([]);
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
	});

	it('fires once per gain: a second update with the role changes nothing', () => {
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, [], 0);

		memberUpdated(member('u1', [GUEST]), 1000);
		memberUpdated(member('u1', [GUEST, FC]), 2000);

		expect(getMemberRuns('g1', 'u1')).toHaveLength(1);
		expect(getMemberRuns('g1', 'u1')[0]?.started_at).toBe(1000);
	});

	it('fires a loss for a recorded holder who no longer has the role', () => {
		const left = automation('left the FC', spec({ kind: 'role_lost', roleId: FC }));
		seedRole('g1', FC, ['u1'], 0);

		memberUpdated(member('u1', []), 1000);

		expect(runsOf('u1')).toEqual([left]);
		expect(getRoleHolders('g1', FC)).toEqual(new Set());
	});

	it("doesn't start a second run while one is under way for the member", () => {
		const checkIn = automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, [], 0);

		memberUpdated(member('u1', [GUEST]), 1000);
		memberUpdated(member('u1', []), 2000);
		memberUpdated(member('u1', [GUEST]), 3000);

		expect(getMemberRuns('g1', 'u1')).toEqual([expect.objectContaining({ automation_id: checkIn, started_at: 1000 })]);
	});

	it("starts no run for one that's switched off or paused, but keeps the record right", () => {
		const off = automation('off', spec({ kind: 'role_gained', roleId: GUEST }));
		const paused = automation('paused', spec({ kind: 'role_gained', roleId: GUEST }));
		setAutomationEnabled('g1', off, false, 0);
		pauseAutomation(paused, 'refused');
		seedRole('g1', GUEST, [], 0);

		memberUpdated(member('u1', [GUEST]), 1000);

		expect(runsOf('u1')).toEqual([]);
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set(['u1']));
	});

	it('starts a run only where its conditions hold for the member now', () => {
		const notBots = automation(
			'humans',
			spec({ kind: 'role_gained', roleId: GUEST }, [{ kind: 'is_bot', value: false }]),
		);
		const notFc = automation(
			'not FC',
			spec({ kind: 'role_gained', roleId: GUEST }, [{ kind: 'lacks_roles', roleIds: [FC] }]),
		);
		seedRole('g1', GUEST, [], 0);

		memberUpdated(member('bot', [GUEST], { isBot: true }), 1000);
		memberUpdated(member('fc', [GUEST, FC]), 1000);
		memberUpdated(member('guest', [GUEST]), 1000);

		expect(runsOf('bot')).toEqual([notFc]);
		expect(runsOf('fc')).toEqual([notBots]);
		expect(runsOf('guest')).toEqual([notBots, notFc]);
	});

	it("keeps each server's record apart", () => {
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }), 'g2');
		seedRole('g2', GUEST, [], 0);

		memberUpdated(member('u1', [GUEST]), 1000);

		expect(runsOf('u1', 'g1')).toEqual([]);
		expect(getRoleHolders('g2', GUEST)).toEqual(new Set());
	});
});

describe('joining', () => {
	it('fires a join for a member past rules screening', () => {
		const welcome = automation('welcome', spec({ kind: 'member_joined' }));

		memberJoined(member('u1'), 1000);

		expect(runsOf('u1')).toEqual([welcome]);
	});

	it('waits for screening to clear, firing the join on the update that clears it', () => {
		const welcome = automation('welcome', spec({ kind: 'member_joined' }));

		memberJoined(member('u1', [], { pending: true }), 1000);
		expect(runsOf('u1')).toEqual([]);
		expect(getPendingMembers('g1')).toEqual(['u1']);

		memberUpdated(member('u1', [], { pending: true }), 1500);
		expect(runsOf('u1')).toEqual([]);

		memberUpdated(member('u1'), 2000);
		expect(runsOf('u1')).toEqual([welcome]);
		expect(getPendingMembers('g1')).toEqual([]);

		deleteAutomation('g1', welcome);
		const again = automation('welcome again', spec({ kind: 'member_joined' }));
		memberUpdated(member('u1'), 3000);
		expect(runsOf('u1')).toEqual([]);
		expect(again).toBeGreaterThan(0);
	});

	it("doesn't fire a join for a member updated who never joined in the bot's sight", () => {
		automation('welcome', spec({ kind: 'member_joined' }));

		memberUpdated(member('u1'), 1000);

		expect(runsOf('u1')).toEqual([]);
	});

	it('counts the roles a member arrives with', () => {
		const checkIn = automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, [], 0);

		memberJoined(member('u1', [GUEST]), 1000);

		expect(runsOf('u1')).toEqual([checkIn]);
	});
});

describe('leaving', () => {
	it('ends their runs and forgets what was kept of them', () => {
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, [], 0);
		memberUpdated(member('u1', [GUEST]), 1000);
		memberJoined(member('u2', [], { pending: true }), 1000);

		memberLeft('g1', 'u1');
		memberLeft('g1', 'u2');

		expect(runsOf('u1')).toEqual([]);
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
		expect(getPendingMembers('g1')).toEqual([]);
	});
});

describe('catching up', () => {
	it('seeds a role not yet seeded from the members now, firing nothing', () => {
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));

		catchUpServer('g1', [member('u1', [GUEST]), member('u2')], ROLES, 1000);

		expect(getSeededRoles('g1')).toEqual(new Set([GUEST]));
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set(['u1']));
		expect(runsOf('u1')).toEqual([]);
	});

	it('fires the gains and losses of seeded roles that happened while the bot was down', () => {
		const gained = automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		const lost = automation('left guests', spec({ kind: 'role_lost', roleId: GUEST }));
		seedRole('g1', GUEST, ['was-guest'], 0);

		catchUpServer('g1', [member('was-guest'), member('new-guest', [GUEST])], ROLES, 1000);

		expect(runsOf('new-guest')).toEqual([gained]);
		expect(runsOf('was-guest')).toEqual([lost]);
	});

	it('forgets members who left meanwhile, firing nothing for them', () => {
		const lost = automation('left guests', spec({ kind: 'role_lost', roleId: GUEST }));
		seedRole('g1', GUEST, ['gone'], 0);
		memberJoined(member('gone-pending', [], { pending: true }), 0);

		catchUpServer('g1', [member('stayed')], ROLES, 1000);

		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
		expect(getPendingMembers('g1')).toEqual([]);
		expect(runsOf('gone')).toEqual([]);
		expect(lost).toBeGreaterThan(0);
	});

	it('joins members who cleared screening meanwhile', () => {
		const welcome = automation('welcome', spec({ kind: 'member_joined' }));
		memberJoined(member('u1', [], { pending: true }), 0);

		catchUpServer('g1', [member('u1')], ROLES, 1000);

		expect(runsOf('u1')).toEqual([welcome]);
	});

	it('drops the record of a role no automation watches any more', () => {
		const id = automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, ['u1'], 0);
		deleteAutomation('g1', id);

		expect(getSeededRoles('g1')).toEqual(new Set());

		seedRole('g1', FC, ['u1'], 0);
		catchUpServer('g1', [member('u1', [FC])], ROLES, 1000);
		expect(getSeededRoles('g1')).toEqual(new Set());
	});
});

describe('the rate cap', () => {
	it(`starts at most ${MAX_RUNS_PER_MINUTE} runs of one automation a minute, logging the rest`, () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const welcome = automation('welcome', spec({ kind: 'member_joined' }));

		for (let i = 0; i < MAX_RUNS_PER_MINUTE + 5; i++) memberJoined(member(`raider${i}`), 1000 + i);

		const started = Array.from({ length: MAX_RUNS_PER_MINUTE + 5 }, (_, i) => runsOf(`raider${i}`)).filter(
			(runs) => runs.length > 0,
		);
		expect(started).toHaveLength(MAX_RUNS_PER_MINUTE);

		memberJoined(member('a minute later'), 61_000);
		expect(runsOf('a minute later')).toEqual([welcome]);
		expect(warn).toHaveBeenCalledWith(
			`Automation ${welcome} is dropping runs past its ${MAX_RUNS_PER_MINUTE} a minute.`,
		);
		expect(warn).toHaveBeenCalledWith(`Automation ${welcome} dropped 5 runs in all over its cap that minute.`);
		expect(warn).toHaveBeenCalledTimes(2);
	});

	it('caps each automation on its own', () => {
		const first = automation('first', spec({ kind: 'member_joined' }));
		for (let i = 0; i < MAX_RUNS_PER_MINUTE; i++) memberJoined(member(`m${i}`), 1000);
		const second = automation('second', spec({ kind: 'member_joined' }));

		memberJoined(member('late'), 2000);

		expect(runsOf('late')).toEqual([second]);
		expect(first).toBeGreaterThan(0);
	});
});

describe('what the storage keeps for the member events', () => {
	it("an edit that changes the trigger's role forgets the old role's record", () => {
		const id = automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, ['u1'], 0);

		updateAutomation('g1', id, { name: 'check-in', spec: spec({ kind: 'role_gained', roleId: FC }) }, 1);

		expect(getSeededRoles('g1')).toEqual(new Set());
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
	});

	it('deleting an automation ends its runs', () => {
		const id = automation('welcome', spec({ kind: 'member_joined' }));
		memberJoined(member('u1'), 1000);

		deleteAutomation('g1', id);

		expect(runsOf('u1')).toEqual([]);
	});

	it("deleting a server's automations deletes all they kept of its members, and no other server's", () => {
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }), 'g2');
		seedRole('g1', GUEST, ['u1'], 0);
		seedRole('g2', GUEST, ['u1'], 0);
		memberJoined(member('u2', [], { pending: true }), 0);

		deleteGuildAutomations('g1');

		expect(getSeededRoles('g1')).toEqual(new Set());
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
		expect(getPendingMembers('g1')).toEqual([]);
		expect(getRoleHolders('g2', GUEST)).toEqual(new Set(['u1']));
	});
});

describe('what the review found', () => {
	it('logs the first dropped run at once, with no later event to report it', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const welcome = automation('welcome', spec({ kind: 'member_joined' }));

		for (let i = 0; i <= MAX_RUNS_PER_MINUTE; i++) memberJoined(member(`raider${i}`), 1000);

		expect(warn).toHaveBeenCalledExactlyOnceWith(
			`Automation ${welcome} is dropping runs past its ${MAX_RUNS_PER_MINUTE} a minute.`,
		);
	});

	it("doesn't use a slot of the cap for a trigger ignored while the member's run waits", () => {
		automation('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, [], 0);
		memberUpdated(member('regular', [GUEST]), 1000);
		for (let i = 0; i < MAX_RUNS_PER_MINUTE; i++) {
			memberUpdated(member('regular', []), 1000);
			memberUpdated(member('regular', [GUEST]), 1000);
		}

		memberUpdated(member('newcomer', [GUEST]), 1000);

		expect(getMemberRuns('g1', 'newcomer')).toHaveLength(1);
	});

	it('pauses, rather than firing losses for, a watched role deleted while the bot was down', () => {
		const lost = automation('left guests', spec({ kind: 'role_lost', roleId: GUEST }));
		seedRole('g1', GUEST, ['u1', 'u2'], 0);

		catchUpServer('g1', [member('u1'), member('u2')], new Set([FC]), 1000);

		expect(runsOf('u1')).toEqual([]);
		expect(runsOf('u2')).toEqual([]);
		expect(getAutomation('g1', lost)?.pausedReason).toBe(`a role it names (${GUEST}) was deleted`);
		expect(getSeededRoles('g1')).toEqual(new Set());
	});

	it('keeps no record of screened joins in a server without automations', () => {
		memberJoined(member('u1', [], { pending: true }), 1000);

		expect(getPendingMembers('g1')).toEqual([]);
	});
});

describe("this bot's own role changes", () => {
	function withBox(trigger: AutomationSpec['trigger'], botChangesTrigger: boolean): AutomationSpec {
		return { ...spec(trigger), botChangesTrigger };
	}

	it('start only the automations whose box is ticked, one deeper than the run that made them', () => {
		const ticked = automation('ticked', withBox({ kind: 'role_gained', roleId: GUEST }, true));
		automation('unticked', withBox({ kind: 'role_gained', roleId: GUEST }, false));
		seedRole('g1', GUEST, [], 0);
		noteBotChange('g1', 'u1', GUEST, true, 1, 1000);

		memberUpdated(member('u1', [GUEST]), 1000);

		expect(getMemberRuns('g1', 'u1').map((run) => [run.automation_id, run.depth])).toEqual([[ticked, 2]]);
	});

	it("count as a person's when the change went the other way, another member's, or the note expired", () => {
		const unticked = automation('unticked', withBox({ kind: 'role_lost', roleId: GUEST }, false));
		const gained = automation('gained', withBox({ kind: 'role_gained', roleId: GUEST }, false));
		seedRole('g1', GUEST, ['u1'], 0);
		noteBotChange('g1', 'u1', GUEST, true, 0, 0);
		noteBotChange('g1', 'u9', GUEST, false, 0, 0);
		noteBotChange('g1', 'u2', GUEST, true, 0, 0);

		memberUpdated(member('u1', []), 1000);
		memberUpdated(member('u2', [GUEST]), 31_000);

		expect(getMemberRuns('g1', 'u1').map((run) => [run.automation_id, run.depth])).toEqual([[unticked, 0]]);
		expect(getMemberRuns('g1', 'u2').map((run) => [run.automation_id, run.depth])).toEqual([[gained, 0]]);
	});

	it(`aren't followed past ${MAX_CHAIN_DEPTH} automations, logged`, () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const id = automation('ticked', withBox({ kind: 'role_gained', roleId: GUEST }, true));
		seedRole('g1', GUEST, [], 0);
		noteBotChange('g1', 'u1', GUEST, true, MAX_CHAIN_DEPTH - 1, 1000);
		noteBotChange('g1', 'u2', GUEST, true, MAX_CHAIN_DEPTH, 1000);

		memberUpdated(member('u1', [GUEST]), 1000);
		memberUpdated(member('u2', [GUEST]), 1000);

		expect(getMemberRuns('g1', 'u1').map((run) => run.depth)).toEqual([MAX_CHAIN_DEPTH]);
		expect(runsOf('u2')).toEqual([]);
		expect(warn).toHaveBeenCalledExactlyOnceWith(
			`Automation ${id} wasn't started for member u2: ${MAX_CHAIN_DEPTH + 1} automations would have led to it, past ${MAX_CHAIN_DEPTH}.`,
		);
	});
});
