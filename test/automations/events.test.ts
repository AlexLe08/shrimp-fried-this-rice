import { describe, it, expect, beforeEach } from 'vitest';
import { __resetForTests } from '../../src/core/database.ts';
import { __resetRateCapForTests } from '../../src/automations/memberEvents.ts';
import {
	createAutomation,
	getAutomation,
	getAutomations,
	getMemberRuns,
	getRoleHolders,
	getSeededRoles,
	seedRole,
} from '../../src/automations/storage.ts';
import type { AutomationSpec } from '../../src/automations/spec.ts';
import guildMemberAdd from '../../src/automations/events/guildMemberAdd.ts';
import guildMemberUpdate from '../../src/automations/events/guildMemberUpdate.ts';
import guildMemberRemove from '../../src/automations/events/guildMemberRemove.ts';
import guildDelete from '../../src/automations/events/guildDelete.ts';
import roleDelete from '../../src/automations/events/roleDelete.ts';

const GUEST = '111111111111111111';

function spec(trigger: AutomationSpec['trigger']): AutomationSpec {
	return {
		version: 1,
		trigger,
		conditions: [],
		steps: [{ kind: 'post', channelId: '333333333333333333', message: 'hi' }],
		botChangesTrigger: false,
	};
}

function created(name: string, s: AutomationSpec): number {
	const result = createAutomation('g1', { name, spec: s }, 'admin', 0);
	if (!result.ok) throw new Error(result.error);
	return result.value.id;
}

/** A discord.js member as the events get it; @everyone among its roles, as discord.js has it. */
function member(id: string, roles: string[], pending = false) {
	return {
		id,
		guild: { id: 'g1' },
		user: { bot: false },
		pending,
		roles: { cache: new Map(['g1', ...roles].map((r) => [r, {}])) },
	} as never;
}

beforeEach(() => {
	__resetForTests();
	__resetRateCapForTests();
});

describe('the automations event files', () => {
	it('guildMemberAdd starts a join run', () => {
		const welcome = created('welcome', spec({ kind: 'member_joined' }));

		void guildMemberAdd.execute(member('u1', []));

		expect(getMemberRuns('g1', 'u1').map((r) => r.automation_id)).toEqual([welcome]);
	});

	it('guildMemberUpdate reads only the new member, the old one being partial', () => {
		const checkIn = created('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, [], 0);

		void guildMemberUpdate.execute({ partial: true, id: 'u1' } as never, member('u1', [GUEST]));

		expect(getMemberRuns('g1', 'u1').map((r) => r.automation_id)).toEqual([checkIn]);
	});

	it('guildMemberRemove forgets a partial member by server and id', () => {
		created('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, ['u1'], 0);

		void guildMemberRemove.execute({ partial: true, id: 'u1', guild: { id: 'g1' } } as never);

		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
	});

	it("guildDelete deletes the server's automations", () => {
		created('welcome', spec({ kind: 'member_joined' }));

		void guildDelete.execute({ id: 'g1' } as never);

		expect(getAutomations('g1')).toEqual([]);
	});

	it('roleDelete pauses the automations naming the role, and forgets who held it', () => {
		const checkIn = created('check-in', spec({ kind: 'role_gained', roleId: GUEST }));
		seedRole('g1', GUEST, ['u1'], 0);

		void roleDelete.execute({ id: GUEST, name: 'Guest', guild: { id: 'g1' } } as never);

		expect(getAutomation('g1', checkIn)?.pausedReason).toBe('the role Guest was deleted');
		expect(getSeededRoles('g1')).toEqual(new Set());
		expect(getRoleHolders('g1', GUEST)).toEqual(new Set());
	});
});
