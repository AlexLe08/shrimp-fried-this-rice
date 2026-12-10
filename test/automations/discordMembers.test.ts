import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { __resetForTests } from '../../src/core/database.ts';
import {
	catchUpAutomations,
	memberState,
	seedAutomationsOf,
	type AutomationMember,
} from '../../src/automations/discordMembers.ts';
import { __resetRateCapForTests, memberLeft } from '../../src/automations/memberEvents.ts';
import {
	createAutomation,
	getMemberRuns,
	getRoleHolders,
	getSeededRoles,
	seedRole,
} from '../../src/automations/storage.ts';
import type { AutomationSpec } from '../../src/automations/spec.ts';

const GUEST = '111111111111111111';
const FC = '222222222222222222';

const checkIn: AutomationSpec = {
	version: 1,
	trigger: { kind: 'role_gained', roleId: GUEST },
	conditions: [],
	steps: [{ kind: 'post', channelId: '333333333333333333', message: 'hi' }],
	botChangesTrigger: false,
};

function fakeMember(
	guildId: string,
	id: string,
	roles: string[],
	extra: { bot?: boolean; pending?: boolean } = {},
): AutomationMember {
	return {
		id,
		guild: { id: guildId },
		user: { bot: extra.bot ?? false },
		pending: extra.pending ?? false,
		roles: { cache: new Map(roles.map((r) => [r, {}])) },
	};
}

/** A server whose member cache the fetch fills; `during` runs while the fetch waits, as live events would. */
function fakeGuild(
	id: string,
	members: AutomationMember[] | Error,
	during: (cache: Map<string, AutomationMember>) => void = () => {},
) {
	const cache = new Map<string, AutomationMember>();
	return {
		id,
		roles: {
			cache: new Map([
				[id, {}],
				[GUEST, {}],
				[FC, {}],
			]),
		},
		members: {
			cache,
			fetch: vi.fn(async () => {
				if (members instanceof Error) throw members;
				for (const m of members) cache.set(m.id, m);
				during(cache);
				return new Map(members.map((m) => [m.id, m]));
			}),
		},
	};
}

function clientWith(...guilds: ReturnType<typeof fakeGuild>[]) {
	return { guilds: { cache: new Map(guilds.map((g) => [g.id, g])) } };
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

	it("leaves out @everyone, which discord.js counts among every member's roles", () => {
		expect(memberState(fakeMember('g1', 'u1', ['g1', GUEST])).roleIds).toEqual(new Set([GUEST]));
	});
});

describe('catchUpAutomations', () => {
	it('fetches the members of servers with automations only, and catches each up', async () => {
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		const withAutomations = fakeGuild('g1', [fakeMember('g1', 'u1', [GUEST])]);
		const without = fakeGuild('g2', [fakeMember('g2', 'u2', [GUEST])]);

		await catchUpAutomations(clientWith(withAutomations, without), () => 1000);

		expect(without.members.fetch).not.toHaveBeenCalled();
		expect(getSeededRoles('g1')).toEqual(new Set([GUEST]));
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set(['u1']));
	});

	it('carries on with the other servers when one fails, logging it', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		const g2 = createAutomation('g2', { name: 'check-in', spec: checkIn }, 'admin', 0);
		seedRole('g2', GUEST, [], 0);
		const failure = new Error("Members didn't arrive in time.");

		await catchUpAutomations(
			clientWith(fakeGuild('g1', failure), fakeGuild('g2', [fakeMember('g2', 'u2', [GUEST])])),
			() => 1000,
		);

		expect(error).toHaveBeenCalledWith("Couldn't catch up the automations of server g1:", failure);
		expect(getMemberRuns('g2', 'u2').map((r) => r.automation_id)).toEqual([g2.ok && g2.value.id]);
	});

	it('keeps a member who joined while the fetch ran, from the cache', async () => {
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		seedRole('g1', GUEST, ['early'], 0);

		await catchUpAutomations(
			clientWith(
				fakeGuild('g1', [fakeMember('g1', 'early', [GUEST])], (cache) =>
					cache.set('joined-meanwhile', fakeMember('g1', 'joined-meanwhile', [GUEST])),
				),
			),
			() => 1000,
		);

		expect(getRoleHolders('g1', GUEST)).toEqual(new Set(['early', 'joined-meanwhile']));
	});

	it("doesn't record again a member who left while the fetch ran", async () => {
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		seedRole('g1', GUEST, [], 0);

		await catchUpAutomations(
			clientWith(
				fakeGuild('g1', [fakeMember('g1', 'leaver', [GUEST])], (cache) => {
					// discord.js drops them from its cache, and the live event forgets them.
					cache.delete('leaver');
					memberLeft('g1', 'leaver');
				}),
			),
			() => 1000,
		);

		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
		expect(getMemberRuns('g1', 'leaver')).toEqual([]);
	});
});

describe('seedAutomationsOf', () => {
	it('catches one server up, seeding its watched roles', async () => {
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);

		await seedAutomationsOf(clientWith(fakeGuild('g1', [fakeMember('g1', 'u1', [GUEST])])), 'g1', () => 1000);

		expect(getSeededRoles('g1')).toEqual(new Set([GUEST]));
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set(['u1']));
	});

	it("does nothing for a server the bot isn't in, and logs a failed fetch rather than throwing", async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		createAutomation('g1', { name: 'check-in', spec: checkIn }, 'admin', 0);
		const failure = new Error('Members timed out');

		await seedAutomationsOf(clientWith(), 'g1');
		await expect(seedAutomationsOf(clientWith(fakeGuild('g1', failure)), 'g1')).resolves.toBeUndefined();

		expect(error).toHaveBeenCalledWith("Couldn't seed the automations of server g1:", failure);
		expect(getSeededRoles('g1')).toEqual(new Set());
	});
});
