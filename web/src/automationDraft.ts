import type { AutomationSpec, Condition, Step } from './automations.ts';

// The editor's form (decision 0028): what an admin is filling in, kept apart
// from the spec the bot takes, so a half-filled form (no role chosen yet, a
// wait typed as 30 days) has a shape of its own. toSpec turns it into a
// spec, or says what's missing; the bot's parseSpec has the last word.

export type WaitUnit = 'minutes' | 'hours' | 'days';

export const UNIT_MINUTES: Record<WaitUnit, number> = { minutes: 1, hours: 60, days: 24 * 60 };

/** A condition as the form picks it: "has any of", "has all of", "has none of", or the bot flag. */
export type ConditionDraft =
	{ kind: 'has_any' | 'has_all' | 'lacks'; roleIds: string[] } | { kind: 'is_bot' | 'not_bot' };

export type StepDraft =
	| { kind: 'wait'; amount: string; unit: WaitUnit }
	| { kind: 'check'; condition: ConditionDraft }
	| { kind: 'post'; channelId: string; message: string }
	| { kind: 'add_roles'; roleIds: string[] }
	| { kind: 'remove_roles'; roleIds: string[] };

export type TriggerKind = 'member_joined' | 'role_gained' | 'role_lost';

export interface Draft {
	name: string;
	trigger: TriggerKind;
	/** The trigger's role; '' until chosen. */
	roleId: string;
	conditions: ConditionDraft[];
	steps: StepDraft[];
	botChangesTrigger: boolean;
}

/** The largest unit a wait is a whole number of, as the page words it. */
export function waitParts(minutes: number): { amount: string; unit: WaitUnit } {
	if (minutes % UNIT_MINUTES.days === 0) return { amount: String(minutes / UNIT_MINUTES.days), unit: 'days' };
	if (minutes % UNIT_MINUTES.hours === 0) return { amount: String(minutes / UNIT_MINUTES.hours), unit: 'hours' };
	return { amount: String(minutes), unit: 'minutes' };
}

function conditionDraft(condition: Condition): ConditionDraft {
	switch (condition.kind) {
		case 'has_roles':
			return { kind: condition.match === 'all' ? 'has_all' : 'has_any', roleIds: [...condition.roleIds] };
		case 'lacks_roles':
			return { kind: 'lacks', roleIds: [...condition.roleIds] };
		case 'is_bot':
			return { kind: condition.value ? 'is_bot' : 'not_bot' };
	}
}

/**
 * The form for an automation saved before. A hidden post can't be shown in
 * it, so it's null for one with any: the page doesn't offer to edit those.
 */
export function draftOf(name: string, spec: AutomationSpec): Draft | null {
	const steps: StepDraft[] = [];
	for (const step of spec.steps) {
		if (step.kind === 'wait') steps.push({ kind: 'wait', ...waitParts(step.minutes) });
		else if (step.kind === 'check') steps.push({ kind: 'check', condition: conditionDraft(step.condition) });
		else if (step.kind === 'add_roles' || step.kind === 'remove_roles') {
			steps.push({ kind: step.kind, roleIds: [...step.roleIds] });
		} else if ('hidden' in step) return null;
		else steps.push({ kind: 'post', channelId: step.channelId, message: step.message });
	}
	return {
		name,
		trigger: spec.trigger.kind,
		roleId: spec.trigger.kind === 'member_joined' ? '' : spec.trigger.roleId,
		conditions: spec.conditions.map(conditionDraft),
		steps,
		botChangesTrigger: spec.botChangesTrigger,
	};
}

/** Where the form's own check found a gap, as the page shows it beside the field. */
export interface DraftProblem {
	/** `name`, `role`, `conditions[0]`, `steps[2]`: the field, as the page marks it. */
	field: string;
	text: string;
}

function conditionSpec(condition: ConditionDraft): Condition | null {
	switch (condition.kind) {
		case 'has_any':
		case 'has_all':
			return condition.roleIds.length === 0
				? null
				: { kind: 'has_roles', roleIds: condition.roleIds, match: condition.kind === 'has_all' ? 'all' : 'any' };
		case 'lacks':
			return condition.roleIds.length === 0 ? null : { kind: 'lacks_roles', roleIds: condition.roleIds };
		case 'is_bot':
			return { kind: 'is_bot', value: true };
		case 'not_bot':
			return { kind: 'is_bot', value: false };
	}
}

/** The bot's limits the form checks itself, from the page; any left out aren't checked here. */
export interface FormLimits {
	waitMinutes?: number;
	rolesPerList?: number;
}

/**
 * The spec the form describes, or the first gap in it, in the form's own words
 * and numbering (Step 1, not the bot's steps[0]): a role chosen, a whole
 * number to wait, a message written, and what the bot refuses of a spec's
 * shape (a last step that does nothing, the waits' year, a list's roles). The
 * server's own checks (each role and channel) are the bot's, whose answer names any.
 */
export function toSpec(
	draft: Draft,
	limits: FormLimits = {},
): { ok: true; spec: AutomationSpec } | { ok: false; problem: DraftProblem } {
	const gap = (field: string, text: string) => ({ ok: false as const, problem: { field, text } });
	const maxRoles = limits.rolesPerList ?? Infinity;
	const maxWait = limits.waitMinutes ?? Infinity;
	if (draft.name.trim() === '') return gap('name', 'Give it a name.');
	if (draft.trigger !== 'member_joined' && draft.roleId === '') return gap('role', 'Choose the role.');
	const conditions: Condition[] = [];
	for (const [index, condition] of draft.conditions.entries()) {
		const field = `conditions[${index}]`;
		if ('roleIds' in condition && condition.roleIds.length > maxRoles) {
			return gap(field, `Condition ${index + 1}: choose at most ${maxRoles} roles.`);
		}
		const spec = conditionSpec(condition);
		if (!spec) return gap(field, `Condition ${index + 1}: choose at least one role.`);
		conditions.push(spec);
	}
	const steps: Step[] = [];
	let waited = 0;
	for (const [index, step] of draft.steps.entries()) {
		const field = `steps[${index}]`;
		const place = `Step ${index + 1}`;
		if (step.kind === 'wait') {
			// Digits only: Number() would take 1e3 or 0x10.
			const amount = /^\d+$/.test(step.amount.trim()) ? Number(step.amount) : NaN;
			if (!Number.isSafeInteger(amount) || amount < 1) return gap(field, `${place}: wait a whole number, 1 or more.`);
			const minutes = amount * UNIT_MINUTES[step.unit];
			if (minutes > maxWait) return gap(field, `${place}: wait a year at most.`);
			waited += minutes;
			steps.push({ kind: 'wait', minutes });
		} else if (step.kind === 'check') {
			if ('roleIds' in step.condition && step.condition.roleIds.length > maxRoles) {
				return gap(field, `${place}: choose at most ${maxRoles} roles.`);
			}
			const condition = conditionSpec(step.condition);
			if (!condition) return gap(field, `${place}: choose at least one role.`);
			steps.push({ kind: 'check', condition });
		} else if (step.kind === 'add_roles' || step.kind === 'remove_roles') {
			if (step.roleIds.length === 0) return gap(field, `${place}: choose at least one role.`);
			if (step.roleIds.length > maxRoles) return gap(field, `${place}: choose at most ${maxRoles} roles.`);
			steps.push({ kind: step.kind, roleIds: step.roleIds });
		} else {
			if (step.channelId === '') return gap(field, `${place}: choose the channel.`);
			if (step.message.trim() === '') return gap(field, `${place}: write the message.`);
			steps.push({ kind: 'post', channelId: step.channelId, message: step.message });
		}
	}
	if (steps.length === 0) return gap('steps', 'Add a step.');
	const doesSomething = (step: Step) => step.kind !== 'wait' && step.kind !== 'check';
	if (!steps.some(doesSomething)) return gap('steps', 'Add a post or a role step: waits and checks alone do nothing.');
	const last = steps.length - 1;
	if (!doesSomething(steps[last]!)) {
		return gap(
			`steps[${last}]`,
			`Step ${last + 1}: the last step must do something. End with a post, or giving or taking roles.`,
		);
	}
	if (waited > maxWait) return gap('steps', 'The waits add up to more than a year.');
	const trigger: AutomationSpec['trigger'] =
		draft.trigger === 'member_joined' ? { kind: 'member_joined' } : { kind: draft.trigger, roleId: draft.roleId };
	return {
		ok: true,
		spec: { version: 1, trigger, conditions, steps, botChangesTrigger: draft.botChangesTrigger },
	};
}

/**
 * The form without the roles and channels the page no longer offers (deleted
 * since, or a channel the admin can no longer post in), which it couldn't show
 * or untick; whether any went, for the form to say so.
 */
export function withoutMissing(
	draft: Draft,
	roles: readonly { id: string }[],
	channels: readonly { id: string }[],
): { draft: Draft; dropped: boolean } {
	const roleIds = new Set(roles.map((role) => role.id));
	const channelIds = new Set(channels.map((channel) => channel.id));
	let dropped = false;
	const keepRoles = (ids: string[]) => {
		const kept = ids.filter((id) => roleIds.has(id));
		if (kept.length !== ids.length) dropped = true;
		return kept;
	};
	const condition = (c: ConditionDraft): ConditionDraft =>
		'roleIds' in c ? { ...c, roleIds: keepRoles(c.roleIds) } : c;
	const roleId = draft.roleId === '' || roleIds.has(draft.roleId) ? draft.roleId : '';
	if (roleId !== draft.roleId) dropped = true;
	const steps = draft.steps.map((step): StepDraft => {
		if (step.kind === 'check') return { ...step, condition: condition(step.condition) };
		if (step.kind === 'add_roles' || step.kind === 'remove_roles') return { ...step, roleIds: keepRoles(step.roleIds) };
		if (step.kind === 'post' && step.channelId !== '' && !channelIds.has(step.channelId)) {
			dropped = true;
			return { ...step, channelId: '' };
		}
		return step;
	});
	return { draft: { ...draft, roleId, conditions: draft.conditions.map(condition), steps }, dropped };
}

/** Whether saving `next` ends the runs under way, as the bot does when its trigger or steps change. */
export function endsRuns(before: AutomationSpec, next: AutomationSpec): boolean {
	return JSON.stringify([before.trigger, before.steps]) !== JSON.stringify([next.trigger, next.steps]);
}

/**
 * The check-in's message by default, worded for any server: Discord's own
 * link to the server's Channels & Roles (`<id:customize>`, verified 2026-11-20
 * in Track E), where members change the roles onboarding gave them. An admin
 * words it for their own (a guest asked whether they've joined the FC).
 */
export const CHECK_IN_MESSAGE =
	"{user}, it's been {days} days since you got {role}. Is that still right? If not, update your roles in <id:customize>.";

export type TemplateName = 'blank' | 'check-in' | 'welcome' | 'join-role';

/** What New automation starts from. */
export function template(name: TemplateName): Draft {
	switch (name) {
		case 'blank':
			return { name: '', trigger: 'member_joined', roleId: '', conditions: [], steps: [], botChangesTrigger: false };
		// Track E's E2: a member who took a role 30 days ago and still has it is asked to update it.
		case 'check-in':
			return {
				name: 'Role check-in',
				trigger: 'role_gained',
				roleId: '',
				conditions: [{ kind: 'not_bot' }],
				steps: [
					{ kind: 'wait', amount: '30', unit: 'days' },
					{ kind: 'check', condition: { kind: 'has_any', roleIds: [] } },
					{ kind: 'post', channelId: '', message: CHECK_IN_MESSAGE },
				],
				// A role a join role automation gave (Guest) starts the check-in
				// too, as the plan's chain has it.
				botChangesTrigger: true,
			};
		case 'welcome':
			return {
				name: 'Welcome',
				trigger: 'member_joined',
				roleId: '',
				conditions: [{ kind: 'not_bot' }],
				steps: [{ kind: 'post', channelId: '', message: 'Welcome to {server}, {user}!' }],
				botChangesTrigger: false,
			};
		// Given once they're past the rules screening (a role given before
		// would let them skip it), to people and not bots, as most servers want.
		case 'join-role':
			return {
				name: 'Join role',
				trigger: 'member_joined',
				roleId: '',
				conditions: [{ kind: 'not_bot' }],
				steps: [{ kind: 'add_roles', roleIds: [] }],
				botChangesTrigger: false,
			};
	}
}

/**
 * The trigger's role chosen: a check that asked about the role the trigger had
 * (the check-in's "do they still have it?") follows it, so the template needs
 * the role chosen once.
 */
export function withTriggerRole(draft: Draft, roleId: string): Draft {
	const followed = (ids: string[]) => ids.length === 0 || (ids.length === 1 && ids[0] === draft.roleId);
	return {
		...draft,
		roleId,
		steps: draft.steps.map((step) =>
			step.kind === 'check' && step.condition.kind === 'has_any' && followed(step.condition.roleIds)
				? { kind: 'check', condition: { kind: 'has_any', roleIds: roleId === '' ? [] : [roleId] } }
				: step,
		),
	};
}
