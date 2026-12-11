import { describe, expect, it } from 'vitest';
import {
	CHECK_IN_MESSAGE,
	draftOf,
	endsRuns,
	template,
	toSpec,
	waitParts,
	withTriggerRole,
	withoutMissing,
	type Draft,
} from '../src/automationDraft.ts';
import type { AutomationSpec } from '../src/automations.ts';

const GUEST = '111111111111111111';
const FC = '222222222222222222';
const GENERAL = '333333333333333333';

function filledCheckIn(): Draft {
	const draft = withTriggerRole(template('check-in'), GUEST);
	return {
		...draft,
		steps: draft.steps.map((step) => (step.kind === 'post' ? { ...step, channelId: GENERAL } : step)),
	};
}

describe('the templates', () => {
	it('makes the role check-in: 30 days after a role, a check they still have it, then a post', () => {
		expect(toSpec(filledCheckIn())).toEqual({
			ok: true,
			spec: {
				version: 1,
				trigger: { kind: 'role_gained', roleId: GUEST },
				conditions: [{ kind: 'is_bot', value: false }],
				steps: [
					{ kind: 'wait', minutes: 30 * 24 * 60 },
					{ kind: 'check', condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' } },
					{ kind: 'post', channelId: GENERAL, message: CHECK_IN_MESSAGE },
				],
				botChangesTrigger: true,
			},
		});
	});

	it("makes the welcome: a post when a member who isn't a bot joins", () => {
		const draft = template('welcome');
		const spec = toSpec({ ...draft, steps: [{ kind: 'post', channelId: GENERAL, message: 'Hi {user}' }] });

		expect(spec).toMatchObject({
			ok: true,
			spec: { trigger: { kind: 'member_joined' }, conditions: [{ kind: 'is_bot', value: false }] },
		});
	});

	it('has the check follow the trigger role, as long as no other role was chosen for it', () => {
		const once = withTriggerRole(template('check-in'), GUEST);
		const twice = withTriggerRole(once, FC);
		const own = withTriggerRole(
			{ ...twice, steps: [{ kind: 'check', condition: { kind: 'has_any', roleIds: [GUEST, FC] } }] },
			GUEST,
		);

		expect(twice.steps[1]).toEqual({ kind: 'check', condition: { kind: 'has_any', roleIds: [FC] } });
		expect(own.steps[0]).toEqual({ kind: 'check', condition: { kind: 'has_any', roleIds: [GUEST, FC] } });
	});
});

describe('toSpec', () => {
	it.each([
		['no name', { name: '  ' }, { field: 'name', text: 'Give it a name.' }],
		['no role for a role trigger', { roleId: '' }, { field: 'role', text: 'Choose the role.' }],
		[
			'a condition with no role',
			{ conditions: [{ kind: 'lacks' as const, roleIds: [] }] },
			{ field: 'conditions[0]', text: 'Condition 1: choose at least one role.' },
		],
		[
			'a wait that is not a whole number',
			{ steps: [{ kind: 'wait' as const, amount: '1.5', unit: 'days' as const }] },
			{ field: 'steps[0]', text: 'Step 1: wait a whole number, 1 or more.' },
		],
		[
			'a post with no channel',
			{ steps: [{ kind: 'post' as const, channelId: '', message: 'hi' }] },
			{ field: 'steps[0]', text: 'Step 1: choose the channel.' },
		],
		[
			'a post with no message',
			{ steps: [{ kind: 'post' as const, channelId: GENERAL, message: ' ' }] },
			{ field: 'steps[0]', text: 'Step 1: write the message.' },
		],
		['no steps', { steps: [] }, { field: 'steps', text: 'Add a step.' }],
	])('finds %s', (_case, change, problem) => {
		expect(toSpec({ ...filledCheckIn(), ...change })).toEqual({ ok: false, problem });
	});

	it('turns a wait in hours or minutes into minutes', () => {
		const draft: Draft = {
			...filledCheckIn(),
			steps: [
				{ kind: 'wait', amount: '2', unit: 'hours' },
				{ kind: 'wait', amount: '15', unit: 'minutes' },
				{ kind: 'post', channelId: GENERAL, message: 'hi' },
			],
		};

		const spec = toSpec(draft);
		expect(spec.ok && spec.spec.steps.slice(0, 2)).toEqual([
			{ kind: 'wait', minutes: 120 },
			{ kind: 'wait', minutes: 15 },
		]);
	});
});

describe('draftOf', () => {
	it('reads a saved spec back into the form, each wait in its largest whole unit', () => {
		const result = toSpec(filledCheckIn());
		if (!result.ok) throw new Error('not a spec');

		expect(draftOf('Role check-in', result.spec)).toEqual(filledCheckIn());
		expect(waitParts(90)).toEqual({ amount: '90', unit: 'minutes' });
		expect(waitParts(120)).toEqual({ amount: '2', unit: 'hours' });
	});

	it("is null for one the form can't show: a hidden post", () => {
		const base: AutomationSpec = {
			version: 1,
			trigger: { kind: 'member_joined' },
			conditions: [],
			steps: [{ kind: 'post', hidden: true }],
			botChangesTrigger: false,
		};

		expect(draftOf('x', base)).toBeNull();
	});

	it('shows role steps, and gives the same spec back', () => {
		const spec: AutomationSpec = {
			version: 1,
			trigger: { kind: 'role_lost', roleId: FC },
			conditions: [],
			steps: [
				{ kind: 'add_roles', roleIds: [GUEST] },
				{ kind: 'remove_roles', roleIds: [FC, GUEST] },
			],
			botChangesTrigger: true,
		};

		const draft = draftOf('Swap', spec);

		expect(draft?.steps).toEqual([
			{ kind: 'add_roles', roleIds: [GUEST] },
			{ kind: 'remove_roles', roleIds: [FC, GUEST] },
		]);
		expect(toSpec(draft!)).toEqual({ ok: true, spec });
	});
});

describe('endsRuns', () => {
	it('is true when the trigger or steps change, not the conditions alone', () => {
		const result = toSpec(filledCheckIn());
		if (!result.ok) throw new Error('not a spec');
		const spec = result.spec;

		expect(endsRuns(spec, { ...spec, conditions: [] })).toBe(false);
		expect(endsRuns(spec, { ...spec, steps: spec.steps.slice(1) })).toBe(true);
		expect(endsRuns(spec, { ...spec, trigger: { kind: 'role_lost', roleId: GUEST } })).toBe(true);
	});
});

describe("toSpec against what the bot refuses of a spec's shape", () => {
	const limits = { waitMinutes: 365 * 24 * 60, rolesPerList: 2 };
	const post = { kind: 'post' as const, channelId: GENERAL, message: 'hi' };
	const wait = (amount: string, unit: 'minutes' | 'hours' | 'days' = 'days') => ({
		kind: 'wait' as const,
		amount,
		unit,
	});

	it.each([
		[
			'a last step that does nothing',
			{ steps: [post, wait('1')] },
			{
				field: 'steps[1]',
				text: 'Step 2: the last step must do something. End with a post, or giving or taking roles.',
			},
		],
		[
			'waits and checks alone',
			{ steps: [wait('1')] },
			{ field: 'steps', text: 'Add a post or a role step: waits and checks alone do nothing.' },
		],
		[
			'a role step with no role',
			{ steps: [wait('1'), { kind: 'add_roles' as const, roleIds: [] }] },
			{ field: 'steps[1]', text: 'Step 2: choose at least one role.' },
		],
		[
			'a role step naming more roles than the bot takes',
			{ steps: [{ kind: 'remove_roles' as const, roleIds: [GUEST, FC, '444444444444444444'] }] },
			{ field: 'steps[0]', text: 'Step 1: choose at most 2 roles.' },
		],
		[
			'one wait over a year',
			{ steps: [wait('366'), post] },
			{ field: 'steps[0]', text: 'Step 1: wait a year at most.' },
		],
		[
			'waits over a year in all',
			{ steps: [wait('300'), wait('100'), post] },
			{ field: 'steps', text: 'The waits add up to more than a year.' },
		],
		[
			'a wait written as hex',
			{ steps: [wait('0x10'), post] },
			{ field: 'steps[0]', text: 'Step 1: wait a whole number, 1 or more.' },
		],
		[
			'more roles in a list than the bot takes',
			{ conditions: [{ kind: 'has_any' as const, roleIds: [GUEST, FC, '444444444444444444'] }] },
			{ field: 'conditions[0]', text: 'Condition 1: choose at most 2 roles.' },
		],
	])("finds %s, in the form's numbering", (_case, change, problem) => {
		expect(toSpec({ ...filledCheckIn(), ...change }, limits)).toEqual({ ok: false, problem });
	});

	it('takes a role step as the one that does something, and as the last', () => {
		const result = toSpec({ ...filledCheckIn(), steps: [wait('1'), { kind: 'add_roles', roleIds: [FC] }] }, limits);

		expect(result.ok && result.spec.steps).toEqual([
			{ kind: 'wait', minutes: 24 * 60 },
			{ kind: 'add_roles', roleIds: [FC] },
		]);
	});
});

describe('the join role template', () => {
	it('gives a role to people who join, not bots, with a role still to choose', () => {
		const draft = template('join-role');

		expect(draft).toMatchObject({
			trigger: 'member_joined',
			conditions: [{ kind: 'not_bot' }],
			steps: [{ kind: 'add_roles', roleIds: [] }],
			botChangesTrigger: false,
		});
		expect(toSpec(draft)).toEqual({
			ok: false,
			problem: { field: 'steps[0]', text: 'Step 1: choose at least one role.' },
		});
		const chosen = toSpec({ ...draft, steps: [{ kind: 'add_roles', roleIds: [GUEST] }] });
		expect(chosen.ok && chosen.spec).toEqual({
			version: 1,
			trigger: { kind: 'member_joined' },
			conditions: [{ kind: 'is_bot', value: false }],
			steps: [{ kind: 'add_roles', roleIds: [GUEST] }],
			botChangesTrigger: false,
		});
	});
});

describe('withoutMissing', () => {
	it('clears the roles and channels the page no longer offers, saying some went', () => {
		const roles = [{ id: FC }];
		const channels: { id: string }[] = [];

		const { draft, dropped } = withoutMissing(filledCheckIn(), roles, channels);

		expect(dropped).toBe(true);
		expect(draft.roleId).toBe('');
		expect(draft.steps[1]).toEqual({ kind: 'check', condition: { kind: 'has_any', roleIds: [] } });
		expect(draft.steps[2]).toMatchObject({ kind: 'post', channelId: '' });
	});

	it('leaves one whose roles and channels are all there as it was', () => {
		const { draft, dropped } = withoutMissing(filledCheckIn(), [{ id: GUEST }], [{ id: GENERAL }]);

		expect(dropped).toBe(false);
		expect(draft).toEqual(filledCheckIn());
	});
});
