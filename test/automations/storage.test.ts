import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { __resetForTests, db } from '../../src/core/database.ts';
import { onChange } from '../../src/core/liveUpdates.ts';
import {
	MAX_AUTOMATIONS_PER_GUILD,
	automationsTopic,
	MAX_AUTOMATION_NAME_LENGTH,
	createAutomation,
	deleteAutomation,
	deleteGuildAutomations,
	getAutomation,
	getAutomations,
	getAutomationsTriggeredBy,
	pauseAutomation,
	pauseAutomationsUsingRole,
	setAutomationEnabled,
	updateAutomation,
	type Automation,
} from '../../src/automations/storage.ts';
import type { AutomationSpec } from '../../src/automations/spec.ts';

const GUEST = '111111111111111111';
const MEMBER = '222222222222222222';
const CHANNEL = '333333333333333333';

const checkIn: AutomationSpec = {
	version: 1,
	trigger: { kind: 'role_gained', roleId: GUEST },
	conditions: [],
	steps: [
		{ kind: 'wait', minutes: 43200 },
		{ kind: 'check', condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' } },
		{ kind: 'post', channelId: CHANNEL, message: '{user}, still a guest?' },
	],
	botChangesTrigger: true,
};

const joinRole: AutomationSpec = {
	version: 1,
	trigger: { kind: 'member_joined' },
	conditions: [{ kind: 'is_bot', value: false }],
	steps: [{ kind: 'add_roles', roleIds: [MEMBER] }],
	botChangesTrigger: false,
};

function created(guildId: string, name: string, spec: AutomationSpec = checkIn, now = 1000): Automation {
	const result = createAutomation(guildId, { name, spec }, 'admin1', now);
	if (!result.ok) throw new Error(`not created: ${result.error}`);
	return result.value;
}

beforeEach(() => {
	__resetForTests();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('automations storage', () => {
	it('creates one, switched on and not paused, and reads it back with its spec', () => {
		const automation = created('g1', '  Guest   check-in ', checkIn, 5000);

		expect(automation).toEqual({
			id: automation.id,
			guildId: 'g1',
			name: 'Guest check-in',
			spec: checkIn,
			enabled: true,
			pausedReason: null,
			createdBy: 'admin1',
			createdAt: 5000,
			updatedAt: 5000,
		});
		expect(getAutomation('g1', automation.id)).toEqual(automation);
		expect(getAutomation('g2', automation.id)).toBeNull();
	});

	it("lists a server's automations by name, and no other server's", () => {
		created('g1', 'b join role', joinRole);
		created('g1', 'A check-in');
		created('g2', 'elsewhere');

		expect(getAutomations('g1').map((a) => a.name)).toEqual(['A check-in', 'b join role']);
	});

	it('derives the trigger kind from the spec, for the member events to look up', () => {
		const checkInId = created('g1', 'check-in').id;
		created('g1', 'join role', joinRole);
		created('g2', 'other server');

		expect(getAutomationsTriggeredBy('g1', 'role_gained').map((a) => a.id)).toEqual([checkInId]);
		expect(getAutomationsTriggeredBy('g1', 'role_lost')).toEqual([]);
		const row = db.prepare('SELECT trigger_kind FROM automations WHERE id = ?').get(checkInId);
		expect(row).toEqual({ trigger_kind: 'role_gained' });
	});

	it("leaves out of the member events one that's switched off or paused", () => {
		const off = created('g1', 'off');
		const paused = created('g1', 'paused');
		const on = created('g1', 'on');
		setAutomationEnabled('g1', off.id, false, 2000);
		pauseAutomation(paused.id, 'Missing Permissions in #check-ins');

		expect(getAutomationsTriggeredBy('g1', 'role_gained').map((a) => a.id)).toEqual([on.id]);
		expect(getAutomations('g1')).toHaveLength(3);
	});

	it('refuses a second automation of the same name in a server, whatever its case', () => {
		created('g1', 'Check-in');

		expect(createAutomation('g1', { name: 'check-IN', spec: joinRole }, 'admin1', 1)).toEqual({
			ok: false,
			error: 'duplicate',
		});
		expect(createAutomation('g2', { name: 'Check-in', spec: joinRole }, 'admin1', 1).ok).toBe(true);
	});

	it('refuses a blank name, or one too long', () => {
		for (const name of ['   ', 'x'.repeat(MAX_AUTOMATION_NAME_LENGTH + 1)]) {
			expect(createAutomation('g1', { name, spec: checkIn }, 'admin1', 1)).toEqual({
				ok: false,
				error: 'invalid_name',
			});
		}
	});

	it('refuses a spec its checks refuse, saying where, even from a typed caller', () => {
		const spec: AutomationSpec = { ...checkIn, steps: [{ kind: 'wait', minutes: 0 }, ...checkIn.steps.slice(1)] };

		expect(createAutomation('g1', { name: 'bad', spec }, 'admin1', 1)).toEqual({
			ok: false,
			error: 'invalid_spec',
			problem: { path: 'spec.steps[0].minutes', problem: 'must be a whole number of minutes from 1 to 525600' },
		});
		expect(getAutomations('g1')).toEqual([]);
	});

	it(`stops at ${MAX_AUTOMATIONS_PER_GUILD} in a server`, () => {
		for (let i = 0; i < MAX_AUTOMATIONS_PER_GUILD; i++) created('g1', `automation ${i}`);

		expect(createAutomation('g1', { name: 'one more', spec: checkIn }, 'admin1', 1)).toEqual({
			ok: false,
			error: 'limit',
		});
		expect(createAutomation('g2', { name: 'one more', spec: checkIn }, 'admin1', 1).ok).toBe(true);
	});

	it('stores the spec as checked, so SQLite holds exactly what parseSpec gives back', () => {
		const automation = created('g1', 'check-in');
		const row = db.prepare('SELECT spec FROM automations WHERE id = ?').get(automation.id) as { spec: string };

		expect(JSON.parse(row.spec)).toEqual(checkIn);
	});

	describe('updating', () => {
		it('replaces the name and spec, keeping the switch, the pause and who made it', () => {
			const automation = created('g1', 'check-in', checkIn, 1000);
			setAutomationEnabled('g1', automation.id, false, 1500);
			pauseAutomation(automation.id, 'refused');

			const result = updateAutomation('g1', automation.id, { name: 'Join role', spec: joinRole }, 2000);

			expect(result).toEqual({
				ok: true,
				value: {
					...automation,
					name: 'Join role',
					spec: joinRole,
					enabled: false,
					pausedReason: 'refused',
					updatedAt: 2000,
				},
			});
			expect(getAutomationsTriggeredBy('g1', 'member_joined')).toEqual([]);
		});

		it("keeps its own name in another case, and refuses another automation's", () => {
			const automation = created('g1', 'check-in');
			created('g1', 'join role', joinRole);

			expect(updateAutomation('g1', automation.id, { name: 'Check-In', spec: checkIn }, 2).ok).toBe(true);
			expect(updateAutomation('g1', automation.id, { name: 'JOIN ROLE', spec: checkIn }, 3)).toEqual({
				ok: false,
				error: 'duplicate',
			});
		});

		it("answers not_found for one that isn't in that server", () => {
			const automation = created('g1', 'check-in');

			expect(updateAutomation('g2', automation.id, { name: 'x', spec: checkIn }, 2)).toEqual({
				ok: false,
				error: 'not_found',
			});
		});
	});

	describe('the switch and pauses', () => {
		it("turning one on clears its pause: the admin says the refusal's fixed", () => {
			const automation = created('g1', 'check-in');
			pauseAutomation(automation.id, 'Missing Permissions in #check-ins');

			expect(setAutomationEnabled('g1', automation.id, true, 2000)).toBe(true);
			expect(getAutomation('g1', automation.id)).toMatchObject({ enabled: true, pausedReason: null, updatedAt: 2000 });
		});

		it('turning one off keeps its pause, to show why it stopped', () => {
			const automation = created('g1', 'check-in');
			pauseAutomation(automation.id, 'channel deleted');

			setAutomationEnabled('g1', automation.id, false, 2000);

			expect(getAutomation('g1', automation.id)).toMatchObject({ enabled: false, pausedReason: 'channel deleted' });
		});

		it('answers false for one in another server, changing nothing', () => {
			const automation = created('g1', 'check-in');

			expect(setAutomationEnabled('g2', automation.id, false, 2000)).toBe(false);
			expect(getAutomation('g1', automation.id)?.enabled).toBe(true);
		});

		it('keeps the first reason given while paused', () => {
			const automation = created('g1', 'check-in');
			pauseAutomation(automation.id, 'first');
			pauseAutomation(automation.id, 'second');

			expect(getAutomation('g1', automation.id)?.pausedReason).toBe('first');
		});

		it('pauses the automations naming a deleted role, in that server only', () => {
			const usesGuest = created('g1', 'check-in');
			const usesMember = created('g1', 'join role', joinRole);
			const elsewhere = created('g2', 'check-in');

			expect(pauseAutomationsUsingRole('g1', GUEST, 'role deleted')).toBe(1);
			expect(getAutomation('g1', usesGuest.id)?.pausedReason).toBe('role deleted');
			expect(getAutomation('g1', usesMember.id)?.pausedReason).toBeNull();
			expect(getAutomation('g2', elsewhere.id)?.pausedReason).toBeNull();
		});
	});

	it("pauses for a role only checked or conditioned on, and doesn't count one already paused", () => {
		const inCheck = created('g1', 'checks a role', {
			...joinRole,
			steps: [
				{ kind: 'check', condition: { kind: 'lacks_roles', roleIds: [GUEST] } },
				{ kind: 'post', channelId: CHANNEL, message: 'hi' },
			],
		});
		const inCondition = created('g1', 'conditioned on a role', {
			...joinRole,
			conditions: [{ kind: 'has_roles', roleIds: [GUEST], match: 'all' }],
		});
		const already = created('g1', 'already paused');
		pauseAutomation(already.id, 'channel deleted');

		expect(pauseAutomationsUsingRole('g1', GUEST, 'role deleted')).toBe(2);
		expect(getAutomation('g1', inCheck.id)?.pausedReason).toBe('role deleted');
		expect(getAutomation('g1', inCondition.id)?.pausedReason).toBe('role deleted');
		expect(getAutomation('g1', already.id)?.pausedReason).toBe('channel deleted');
	});

	describe('deleting', () => {
		it('deletes one in its own server only', () => {
			const automation = created('g1', 'check-in');

			expect(deleteAutomation('g2', automation.id)).toBe(false);
			expect(deleteAutomation('g1', automation.id)).toBe(true);
			expect(getAutomations('g1')).toEqual([]);
		});

		it("deletes a server's all, for a server the bot left", () => {
			created('g1', 'a');
			created('g1', 'b', joinRole);
			created('g2', 'c');

			expect(deleteGuildAutomations('g1')).toBe(2);
			expect(getAutomations('g2')).toHaveLength(1);
		});
	});

	describe('a stored spec that fails its check', () => {
		it('is skipped and logged, never run', () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			const good = created('g1', 'good');
			const bad = db
				.prepare(
					`INSERT INTO automations (guild_id, name, name_key, spec, created_by, created_at, updated_at)
					 VALUES ('g1', 'old shape', 'old shape', ?, 'admin1', 1, 1)`,
				)
				.run(JSON.stringify({ ...checkIn, version: 0 }));

			expect(getAutomationsTriggeredBy('g1', 'role_gained').map((a) => a.id)).toEqual([good.id]);
			expect(getAutomation('g1', Number(bad.lastInsertRowid))).toBeNull();
			expect(error).toHaveBeenCalledWith(
				`Skipping automation ${bad.lastInsertRowid} in server g1: spec.version must be 1`,
			);
		});

		// The generated trigger_kind's json_extract refuses it first ("malformed
		// JSON"), the CHECK otherwise.
		it("can't be malformed JSON: SQLite refuses it", () => {
			expect(() =>
				db
					.prepare(
						`INSERT INTO automations (guild_id, name, name_key, spec, created_by, created_at, updated_at)
						 VALUES ('g1', 'broken', 'broken', '{"version": 1,', 'admin1', 1, 1)`,
					)
					.run(),
			).toThrow(/malformed JSON|CHECK constraint failed/);
			expect(getAutomations('g1')).toEqual([]);
		});
	});
});

describe("telling the server's Automations page (decision 0020)", () => {
	it('tells each change, once, and nothing when nothing changed', () => {
		const told = vi.fn();
		const stop = onChange(automationsTopic('g1'), told);
		const id = created('g1', 'check-in').id;
		expect(told).toHaveBeenCalledTimes(1);

		updateAutomation('g1', id, { name: 'renamed', spec: checkIn }, 2);
		setAutomationEnabled('g1', id, false, 3);
		setAutomationEnabled('g1', 999, false, 3);
		pauseAutomation(id, 'refused');
		pauseAutomation(id, 'refused again');
		pauseAutomationsUsingRole('g1', MEMBER, 'role deleted');
		expect(told).toHaveBeenCalledTimes(4);

		created('g1', 'join role', joinRole);
		pauseAutomationsUsingRole('g1', MEMBER, 'role deleted');
		deleteAutomation('g1', id);
		deleteAutomation('g1', id);
		deleteGuildAutomations('g1');
		deleteGuildAutomations('g1');
		stop();

		expect(told).toHaveBeenCalledTimes(8);
	});

	it("doesn't tell another server's page", () => {
		const told = vi.fn();
		const stop = onChange(automationsTopic('g2'), told);

		created('g1', 'check-in');
		stop();

		expect(told).not.toHaveBeenCalled();
	});
});
