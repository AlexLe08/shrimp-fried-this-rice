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
	| { kind: 'post'; channelId: string; message: string };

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
 * The form for an automation saved before. Its role steps (R6 builds them)
 * and hidden posts can't be shown in it, so it's null for one with either:
 * the page doesn't offer to edit those here.
 */
export function draftOf(name: string, spec: AutomationSpec): Draft | null {
	const steps: StepDraft[] = [];
	for (const step of spec.steps) {
		if (step.kind === 'wait') steps.push({ kind: 'wait', ...waitParts(step.minutes) });
		else if (step.kind === 'check') steps.push({ kind: 'check', condition: conditionDraft(step.condition) });
		else if (step.kind === 'post' && !('hidden' in step)) {
			steps.push({ kind: 'post', channelId: step.channelId, message: step.message });
		} else return null;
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

/**
 * The spec the form describes, or the first gap in it. Only what the form can
 * tell (a role chosen, a whole number of minutes, a message written); the
 * limits and the server's own checks are the bot's, whose answer names any.
 */
export function toSpec(draft: Draft): { ok: true; spec: AutomationSpec } | { ok: false; problem: DraftProblem } {
	if (draft.name.trim() === '') return { ok: false, problem: { field: 'name', text: 'Give it a name.' } };
	if (draft.trigger !== 'member_joined' && draft.roleId === '') {
		return { ok: false, problem: { field: 'role', text: 'Choose the role.' } };
	}
	const conditions: Condition[] = [];
	for (const [index, condition] of draft.conditions.entries()) {
		const spec = conditionSpec(condition);
		if (!spec) return { ok: false, problem: { field: `conditions[${index}]`, text: 'Choose at least one role.' } };
		conditions.push(spec);
	}
	const steps: Step[] = [];
	for (const [index, step] of draft.steps.entries()) {
		const field = `steps[${index}]`;
		if (step.kind === 'wait') {
			const amount = Number(step.amount);
			if (!Number.isInteger(amount) || amount < 1) {
				return { ok: false, problem: { field, text: 'Wait a whole number, 1 or more.' } };
			}
			steps.push({ kind: 'wait', minutes: amount * UNIT_MINUTES[step.unit] });
		} else if (step.kind === 'check') {
			const condition = conditionSpec(step.condition);
			if (!condition) return { ok: false, problem: { field, text: 'Choose at least one role.' } };
			steps.push({ kind: 'check', condition });
		} else {
			if (step.channelId === '') return { ok: false, problem: { field, text: 'Choose the channel.' } };
			if (step.message.trim() === '') return { ok: false, problem: { field, text: 'Write the message.' } };
			steps.push({ kind: 'post', channelId: step.channelId, message: step.message });
		}
	}
	if (steps.length === 0) return { ok: false, problem: { field: 'steps', text: 'Add a step.' } };
	const trigger: AutomationSpec['trigger'] =
		draft.trigger === 'member_joined' ? { kind: 'member_joined' } : { kind: draft.trigger, roleId: draft.roleId };
	return {
		ok: true,
		spec: { version: 1, trigger, conditions, steps, botChangesTrigger: draft.botChangesTrigger },
	};
}

/** Whether saving `next` ends the runs under way, as the bot does when its trigger or steps change. */
export function endsRuns(before: AutomationSpec, next: AutomationSpec): boolean {
	return JSON.stringify([before.trigger, before.steps]) !== JSON.stringify([next.trigger, next.steps]);
}

/**
 * The check-in's message by default: Discord's own link to the server's
 * Channels & Roles (`<id:customize>`, verified 2026-11-20 in Track E), where
 * members change the roles onboarding gave them.
 */
export const CHECK_IN_MESSAGE =
	"{user}, it's been {days} days since you got {role}. Still a guest, or have you joined? Update your roles in <id:customize>.";

export type TemplateName = 'blank' | 'check-in' | 'welcome';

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
