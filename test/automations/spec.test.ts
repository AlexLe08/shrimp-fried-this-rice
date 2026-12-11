import { describe, it, expect } from 'vitest';
import {
	MAX_CONDITIONS,
	MAX_ROLES_PER_LIST,
	MAX_STEPS,
	MAX_WAIT_MINUTES,
	minutesWaitedBefore,
	parseSpec,
	rolesChangedBy,
	rolesNamedBy,
	type AutomationSpec,
} from '../../src/automations/spec.ts';

const GUEST = '111111111111111111';
const MEMBER = '222222222222222222';
const CHANNEL = '333333333333333333';

/** The role check-in, the plan's first template. */
function checkIn(): AutomationSpec {
	return {
		version: 1,
		trigger: { kind: 'role_gained', roleId: GUEST },
		conditions: [],
		steps: [
			{ kind: 'wait', minutes: 30 * 24 * 60 },
			{ kind: 'check', condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' } },
			{ kind: 'post', channelId: CHANNEL, message: "{user}, it's been {days} days: still a guest?" },
		],
		botChangesTrigger: true,
	};
}

/** checkIn with one part replaced, as a request body might send it. */
function withChange(change: (spec: Record<string, unknown>) => void): unknown {
	const spec = structuredClone(checkIn()) as unknown as Record<string, unknown>;
	change(spec);
	return spec;
}

function problemOf(value: unknown) {
	const result = parseSpec(value);
	if (result.ok) throw new Error('expected a problem');
	return result.error;
}

describe('parseSpec', () => {
	it('accepts the role check-in and a join role', () => {
		expect(parseSpec(checkIn())).toEqual({ ok: true, spec: checkIn() });
		const joinRole: AutomationSpec = {
			version: 1,
			trigger: { kind: 'member_joined' },
			conditions: [{ kind: 'is_bot', value: false }],
			steps: [{ kind: 'add_roles', roleIds: [MEMBER] }],
			botChangesTrigger: false,
		};
		expect(parseSpec(joinRole)).toEqual({ ok: true, spec: joinRole });
	});

	it('reads a spec back from its JSON as it was written', () => {
		expect(parseSpec(JSON.parse(JSON.stringify(checkIn())))).toEqual({ ok: true, spec: checkIn() });
	});

	it.each([
		['not an object', [], 'spec', 'must be an object'],
		['another version', withChange((s) => (s['version'] = 2)), 'spec.version', 'must be 1'],
		['an unknown field', withChange((s) => (s['extra'] = true)), 'spec.extra', 'is not a field here'],
		[
			'an unknown trigger',
			withChange((s) => (s['trigger'] = { kind: 'message_sent' })),
			'spec.trigger.kind',
			'must be one of member_joined, role_gained, role_lost',
		],
		[
			'a role trigger without a role',
			withChange((s) => (s['trigger'] = { kind: 'role_gained' })),
			'spec.trigger.roleId',
			'must be a Discord ID',
		],
		[
			'a join trigger with a role',
			withChange((s) => (s['trigger'] = { kind: 'member_joined', roleId: GUEST })),
			'spec.trigger.roleId',
			'is not a field here',
		],
		[
			'a role that is not an ID',
			withChange((s) => (s['trigger'] = { kind: 'role_lost', roleId: '@Guest' })),
			'spec.trigger.roleId',
			'must be a Discord ID',
		],
		[
			'has_roles without any or all',
			withChange((s) => (s['conditions'] = [{ kind: 'has_roles', roleIds: [GUEST], match: 'some' }])),
			'spec.conditions[0].match',
			'must be any or all',
		],
		[
			'a role listed twice',
			withChange((s) => (s['conditions'] = [{ kind: 'lacks_roles', roleIds: [GUEST, GUEST] }])),
			'spec.conditions[0].roleIds',
			'lists a role twice',
		],
		[
			'an empty role list',
			withChange((s) => (s['steps'] = [{ kind: 'add_roles', roleIds: [] }])),
			'spec.steps[0].roleIds',
			'must list 1 to 10 roles',
		],
		[
			'is_bot without true or false',
			withChange((s) => (s['conditions'] = [{ kind: 'is_bot', value: 'no' }])),
			'spec.conditions[0].value',
			'must be true or false',
		],
		['no steps', withChange((s) => (s['steps'] = [])), 'spec.steps', `must list 1 to ${MAX_STEPS}`],
		[
			'too many steps',
			withChange(
				(s) => (s['steps'] = Array.from({ length: MAX_STEPS + 1 }, () => ({ kind: 'add_roles', roleIds: [MEMBER] }))),
			),
			'spec.steps',
			`must list 1 to ${MAX_STEPS}`,
		],
		[
			'a wait of 0',
			withChange((s) => ((s['steps'] as { minutes?: number }[])[0]!.minutes = 0)),
			'spec.steps[0].minutes',
			`must be a whole number of minutes from 1 to ${MAX_WAIT_MINUTES}`,
		],
		[
			'a wait in part minutes',
			withChange((s) => ((s['steps'] as { minutes?: number }[])[0]!.minutes = 1.5)),
			'spec.steps[0].minutes',
			`must be a whole number of minutes from 1 to ${MAX_WAIT_MINUTES}`,
		],
		[
			'waits over a year in all',
			withChange(
				(s) =>
					(s['steps'] = [
						{ kind: 'wait', minutes: MAX_WAIT_MINUTES },
						{ kind: 'wait', minutes: 1 },
						{ kind: 'add_roles', roleIds: [MEMBER] },
					]),
			),
			'spec.steps',
			`must wait ${MAX_WAIT_MINUTES} minutes (a year) at most in all`,
		],
		[
			'only waits and checks',
			withChange((s) => (s['steps'] = [{ kind: 'wait', minutes: 5 }])),
			'spec.steps',
			'must include a step that does something (post, add or remove roles)',
		],
		[
			'a blank message',
			withChange((s) => (s['steps'] = [{ kind: 'post', channelId: CHANNEL, message: '   ' }])),
			'spec.steps[0].message',
			'must be 1 to 2000 characters',
		],
		[
			'a message past 2000 characters',
			withChange((s) => (s['steps'] = [{ kind: 'post', channelId: CHANNEL, message: 'x'.repeat(2001) }])),
			'spec.steps[0].message',
			'must be 1 to 2000 characters',
		],
		[
			'a check with a field of a post',
			withChange(
				(s) => (s['steps'] = [{ kind: 'check', condition: { kind: 'is_bot', value: true }, channelId: CHANNEL }]),
			),
			'spec.steps[0].channelId',
			'is not a field here',
		],
		[
			'no checkbox for bot changes',
			withChange((s) => delete s['botChangesTrigger']),
			'spec.botChangesTrigger',
			'must be true or false',
		],
		[
			'a channel that is not an ID',
			withChange((s) => (s['steps'] = [{ kind: 'post', channelId: '#check-ins', message: 'hi' }])),
			'spec.steps[0].channelId',
			'must be a Discord ID',
		],
		[
			'too many conditions',
			withChange(
				(s) => (s['conditions'] = Array.from({ length: MAX_CONDITIONS + 1 }, () => ({ kind: 'is_bot', value: false }))),
			),
			'spec.conditions',
			`must list 0 to ${MAX_CONDITIONS}`,
		],
		[
			'too many roles in a list',
			withChange(
				(s) =>
					(s['steps'] = [
						{
							kind: 'add_roles',
							roleIds: Array.from({ length: MAX_ROLES_PER_LIST + 1 }, (_, i) => `1${String(i).padStart(17, '0')}`),
						},
					]),
			),
			'spec.steps[0].roleIds',
			`must list 1 to ${MAX_ROLES_PER_LIST} roles`,
		],
		[
			'an unknown step',
			withChange((s) => (s['steps'] = [{ kind: 'send_dm', message: 'hi' }])),
			'spec.steps[0].kind',
			'must be one of wait, check, post, add_roles, remove_roles',
		],
		[
			'an unknown trigger with a field of its own, named by its kind',
			withChange((s) => (s['trigger'] = { kind: 'command_used', commandId: '444444444444444444' })),
			'spec.trigger.kind',
			'must be one of member_joined, role_gained, role_lost',
		],
		[
			'one wait over a year',
			withChange(
				(s) =>
					(s['steps'] = [
						{ kind: 'wait', minutes: MAX_WAIT_MINUTES + 1 },
						{ kind: 'add_roles', roleIds: [MEMBER] },
					]),
			),
			'spec.steps[0].minutes',
			`must be a whole number of minutes from 1 to ${MAX_WAIT_MINUTES}`,
		],
		[
			'a wait at the end',
			withChange(
				(s) =>
					(s['steps'] = [
						{ kind: 'add_roles', roleIds: [MEMBER] },
						{ kind: 'wait', minutes: 60 },
					]),
			),
			'spec.steps[1]',
			"can't be a wait: the last step must do something",
		],
		[
			'a check at the end',
			withChange(
				(s) =>
					(s['steps'] = [
						{ kind: 'add_roles', roleIds: [MEMBER] },
						{ kind: 'check', condition: { kind: 'is_bot', value: false } },
					]),
			),
			'spec.steps[1]',
			"can't be a check: the last step must do something",
		],
	])('refuses %s, naming where', (_name, value, path, problem) => {
		expect(problemOf(value)).toEqual({ path, problem });
	});

	it('keeps exactly what it was given: nothing added, nothing coerced', () => {
		const result = parseSpec(checkIn());
		expect(result.ok && JSON.stringify(result.spec)).toBe(JSON.stringify(checkIn()));
	});
});

describe('rolesNamedBy', () => {
	it("names the trigger's, the conditions', the checks' and the steps' roles once each", () => {
		const spec: AutomationSpec = {
			...checkIn(),
			conditions: [{ kind: 'lacks_roles', roleIds: [MEMBER] }],
			steps: [...checkIn().steps, { kind: 'remove_roles', roleIds: [GUEST] }],
		};
		expect(rolesNamedBy(spec)).toEqual([GUEST, MEMBER]);
	});

	it('names none for a join that only posts', () => {
		expect(
			rolesNamedBy({
				version: 1,
				trigger: { kind: 'member_joined' },
				conditions: [{ kind: 'is_bot', value: false }],
				steps: [{ kind: 'post', channelId: CHANNEL, message: 'Welcome {user}!' }],
				botChangesTrigger: false,
			}),
		).toEqual([]);
	});
});

describe('rolesChangedBy', () => {
	it("names only the roles its steps give or take, not the trigger's or the checks'", () => {
		const spec: AutomationSpec = {
			...checkIn(),
			conditions: [{ kind: 'lacks_roles', roleIds: [CHANNEL] }],
			steps: [
				...checkIn().steps.slice(0, 2),
				{ kind: 'remove_roles', roleIds: [GUEST] },
				{ kind: 'add_roles', roleIds: [MEMBER, GUEST] },
			],
		};
		expect(rolesChangedBy(spec)).toEqual([GUEST, MEMBER]);
		expect(rolesChangedBy(checkIn())).toEqual([]);
	});
});

describe('minutesWaitedBefore', () => {
	it("adds up the waits before a step, and all of them at the steps' length", () => {
		const spec = {
			steps: [
				{ kind: 'wait', minutes: 10 },
				{ kind: 'add_roles', roleIds: [MEMBER] },
				{ kind: 'wait', minutes: 5 },
				{ kind: 'post', channelId: CHANNEL, message: 'hi' },
			],
		} satisfies Pick<AutomationSpec, 'steps'>;
		expect(minutesWaitedBefore(spec, 0)).toBe(0);
		expect(minutesWaitedBefore(spec, 1)).toBe(10);
		expect(minutesWaitedBefore(spec, 3)).toBe(15);
		expect(minutesWaitedBefore(spec, spec.steps.length)).toBe(15);
	});
});
