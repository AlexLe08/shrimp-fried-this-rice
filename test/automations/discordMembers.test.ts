import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { __resetForTests } from '../../src/core/database.ts';
import { conditionHolds, type MemberState } from '../../src/automations/conditions.ts';
import { catchUpAutomations, memberState, type AutomationMember } from '../../src/automations/discordMembers.ts';
import { __resetRateCapForTests } from '../../src/automations/memberEvents.ts';
import {
	createAutomation,
	getAutomation,
	getMemberRuns,
	getRoleHolders,
	getSeededRoles,
	seedRole,
} from '../../src/automations/storage.ts';
import roleDelete from '../../src/automations/events/roleDelete.ts';
import type { AutomationSpec, Condition } from '../../src/automations/spec.ts';

const GUEST = '111111111111111111';
const FC = '222222222222222222';

const checkIn: AutomationSpec = {
	version: 1,
	trigger: { kind: 'role_gained', roleId: GUEST },
	conditions: [],
	steps: [{ kind: 'post', channelId: '333333333333333333', message: 'hi' }],
	botChangesTrigger: false,
};

function fakeMember(guildId: string, id: string, roles: string[], extra: { bot?: boolean; pending?: boolean } = {}) {
	return {
		id,
		guild: { id: guildId },
		user: { bot: extra.bot ?? false },
		pending: extra.pending ?? false,
		roles: { cache: new Map(roles.map((r) => [r, {}])) },
	} satisfies AutomationMember;
}

function fakeGuild(id: string, members: AutomationMember[] | Error) {
	return {
		id,
		members: {
			fetch: vi.fn(async () => {
				if (members instanceof Error) throw members;
				return new Map(members.map((m) => [m.id, m]));
			}),
		},
	};
}

beforeEach(() => {
	__resetForTests();
	__resetRateCapForTests();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('memberState', () => {
	it("reads a member's server, roles, screening and bot flag", () => {
		expect(memberState(fakeMember('g1', 'u1', [GUEST, FC], { bot: true, pending: true }))).toEqual({
			guildId: 'g1',
			userId: 'u1',
			roleIds: new Set([GUEST, FC]),
			pending: true,
			isBot: true,
		});
	});
});

describe('conditionHolds', () => {
	const m: MemberState = { guildId: 'g1', userId: 'u1', roleIds: new Set([GUEST]), pending: false, isBot: false };

	it.each([
		[{ kind: 'has_roles', roleIds: [GUEST, FC], match: 'any' }, true],
		[{ kind: 'has_roles', roleIds: [GUEST, FC], match: 'all' }, false],
		[{ kind: 'has_roles', roleIds: [GUEST], match: 'all' }, true],
		[{ kind: 'lacks_roles', roleIds: [FC] }, true],
		[{ kind: 'lacks_roles', roleIds: [FC, GUEST] }, false],
		[{ kind: 'is_bot', value: false }, true],
		[{ kind: 'is_bot', value: true }, false],
	] satisfies [Condition, boolean][])('%o is %s for a human guest', (condition, holds) => {
		expect(conditionHolds(condition, m)).toBe(holds);
	});
});

describe('catchUpAutomations', () => {
	it('fetches the members of servers with automations only, and catches each up', async () => {
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		const withAutomations = fakeGuild('g1', [fakeMember('g1', 'u1', [GUEST])]);
		const without = fakeGuild('g2', [fakeMember('g2', 'u2', [GUEST])]);

		await catchUpAutomations(
			{
				guilds: {
					cache: new Map([
						['g1', withAutomations],
						['g2', without],
					]),
				},
			},
			() => 1000,
		);

		expect(without.members.fetch).not.toHaveBeenCalled();
		expect(getSeededRoles('g1')).toEqual(new Set([GUEST]));
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set(['u1']));
	});

	it('carries on with the other servers when one fails, logging it', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		const g2 = createAutomation('g2', { name: 'check-in', spec: checkIn }, 'admin', 0);
		seedRole('g2', GUEST, [], 0);
		const failure = new Error('Members didn’t arrive in time.');

		await catchUpAutomations(
			{
				guilds: {
					cache: new Map([
						['g1', fakeGuild('g1', failure)],
						['g2', fakeGuild('g2', [fakeMember('g2', 'u2', [GUEST])])],
					]),
				},
			},
			() => 1000,
		);

		expect(error).toHaveBeenCalledWith("Couldn't catch up the automations of server g1:", failure);
		expect(getMemberRuns('g2', 'u2').map((r) => r.automation_id)).toEqual([g2.ok && g2.value.id]);
	});
});

describe('a deleted role', () => {
	it('pauses the automations naming it, and forgets who held it', () => {
		const created = createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		seedRole('g1', GUEST, ['u1'], 0);

		void roleDelete.execute({ id: GUEST, name: 'Guest', guild: { id: 'g1' } } as never);

		expect(created.ok && getAutomation('g1', created.value.id)?.pausedReason).toBe('the role Guest was deleted');
		expect(getSeededRoles('g1')).toEqual(new Set());
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
	});
});
