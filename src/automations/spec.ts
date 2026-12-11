// An automation's spec (decision 0028): its trigger, the conditions that must
// all hold when it fires, and the steps it then runs in order, stored as JSON
// in one column. SQLite checks only that it's JSON; parseSpec is the one gate
// for its shape, on every write and every read. Only the kinds built so far
// are here: command, button and message triggers join the unions as they're
// built, each a new kind rather than a migration.

import { DISCORD_MESSAGE_LIMIT, isSnowflake } from '../core/discord.ts';

export const SPEC_VERSION = 1;

// Shape limits. A server's own limits (how many automations, names) are
// storage.ts's.
export const MAX_CONDITIONS = 10;
export const MAX_STEPS = 10;
/**
 * Posts a run may make: a welcome or a check-in needs one or two; more is
 * likelier a mistake, and in a raid each run's posts multiply (the owner's
 * call, 2026-12-10, from R3b's review).
 */
export const MAX_POSTS = 3;
export const MAX_ROLES_PER_LIST = 10;
/** A year, the longest a run waits in all (the plan's Waits). */
export const MAX_WAIT_MINUTES = 365 * 24 * 60;

export type Trigger =
	/** A member in the server and past rules screening (pending false). */
	{ kind: 'member_joined' } | { kind: 'role_gained'; roleId: string } | { kind: 'role_lost'; roleId: string };

export type TriggerKind = Trigger['kind'];

export type Condition =
	| { kind: 'has_roles'; roleIds: string[]; match: 'any' | 'all' }
	| { kind: 'lacks_roles'; roleIds: string[] }
	/** Discord's own flag on the account, not a role (the plan's checkbox section). */
	| { kind: 'is_bot'; value: boolean };

export type Step =
	| { kind: 'wait'; minutes: number }
	/** Ends the run quietly when the condition doesn't hold. */
	| { kind: 'check'; condition: Condition }
	| { kind: 'post'; channelId: string; message: string }
	| { kind: 'add_roles'; roleIds: string[] }
	| { kind: 'remove_roles'; roleIds: string[] };

export interface AutomationSpec {
	version: typeof SPEC_VERSION;
	trigger: Trigger;
	conditions: Condition[];
	steps: Step[];
	/** Whether a change this bot made (a role one of its automations gave) may trigger this one. */
	botChangesTrigger: boolean;
}

/** Where a spec is wrong, as a path the dashboard can point at (`steps[2].minutes`), and why. */
export interface SpecProblem {
	path: string;
	problem: string;
}

export type SpecResult = { ok: true; spec: AutomationSpec } | { ok: false; error: SpecProblem };

/** Thrown inside the parse and caught at its top, so each check is one line. */
class Invalid extends Error {
	readonly path: string;
	readonly problem: string;
	constructor(path: string, problem: string) {
		super(`${path}: ${problem}`);
		this.path = path;
		this.problem = problem;
	}
}

type Fields = Record<string, unknown>;

function object(value: unknown, path: string, keys: readonly string[]): Fields {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Invalid(path, 'must be an object');
	// Unknown keys are refused rather than dropped, so a misspelt field from
	// the page is an error, not a setting quietly lost.
	for (const key of Object.keys(value)) {
		if (!keys.includes(key)) throw new Invalid(`${path}.${key}`, 'is not a field here');
	}
	return value as Fields;
}

// Read before the fields are checked, so an unknown kind (a newer spec read
// by older code) is named as one, not by a field only that kind has.
function kindOf(value: unknown, path: string, kinds: readonly string[]): string {
	const kind = object(value, path, Object.keys(value ?? {}))['kind'];
	if (typeof kind !== 'string' || !kinds.includes(kind)) {
		throw new Invalid(`${path}.kind`, `must be one of ${kinds.join(', ')}`);
	}
	return kind;
}

function snowflake(value: unknown, path: string): string {
	if (!isSnowflake(value)) throw new Invalid(path, 'must be a Discord ID');
	return value;
}

function roleIds(value: unknown, path: string): string[] {
	if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROLES_PER_LIST) {
		throw new Invalid(path, `must list 1 to ${MAX_ROLES_PER_LIST} roles`);
	}
	const ids = value.map((id, i) => snowflake(id, `${path}[${i}]`));
	if (new Set(ids).size !== ids.length) throw new Invalid(path, 'lists a role twice');
	return ids;
}

function boolean(value: unknown, path: string): boolean {
	if (typeof value !== 'boolean') throw new Invalid(path, 'must be true or false');
	return value;
}

const TRIGGER_KINDS = ['member_joined', 'role_gained', 'role_lost'] as const;

function trigger(value: unknown, path: string): Trigger {
	const kind = kindOf(value, path, TRIGGER_KINDS);
	if (kind === 'member_joined') {
		object(value, path, ['kind']);
		return { kind };
	}
	const fields = object(value, path, ['kind', 'roleId']);
	return { kind: kind as 'role_gained' | 'role_lost', roleId: snowflake(fields['roleId'], `${path}.roleId`) };
}

const CONDITION_KINDS = ['has_roles', 'lacks_roles', 'is_bot'] as const;

function condition(value: unknown, path: string): Condition {
	const kind = kindOf(value, path, CONDITION_KINDS);
	switch (kind) {
		case 'has_roles': {
			const fields = object(value, path, ['kind', 'roleIds', 'match']);
			const match = fields['match'];
			if (match !== 'any' && match !== 'all') throw new Invalid(`${path}.match`, 'must be any or all');
			return { kind, roleIds: roleIds(fields['roleIds'], `${path}.roleIds`), match };
		}
		case 'lacks_roles': {
			const fields = object(value, path, ['kind', 'roleIds']);
			return { kind, roleIds: roleIds(fields['roleIds'], `${path}.roleIds`) };
		}
		default: {
			const fields = object(value, path, ['kind', 'value']);
			return { kind: 'is_bot', value: boolean(fields['value'], `${path}.value`) };
		}
	}
}

const STEP_KINDS = ['wait', 'check', 'post', 'add_roles', 'remove_roles'] as const;

function step(value: unknown, path: string): Step {
	const kind = kindOf(value, path, STEP_KINDS);
	switch (kind) {
		case 'wait': {
			const minutes = object(value, path, ['kind', 'minutes'])['minutes'];
			if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_WAIT_MINUTES) {
				throw new Invalid(`${path}.minutes`, `must be a whole number of minutes from 1 to ${MAX_WAIT_MINUTES}`);
			}
			return { kind, minutes };
		}
		case 'check':
			return {
				kind,
				condition: condition(object(value, path, ['kind', 'condition'])['condition'], `${path}.condition`),
			};
		case 'post': {
			const fields = object(value, path, ['kind', 'channelId', 'message']);
			const message = fields['message'];
			if (typeof message !== 'string' || message.trim() === '' || message.length > DISCORD_MESSAGE_LIMIT) {
				throw new Invalid(`${path}.message`, `must be 1 to ${DISCORD_MESSAGE_LIMIT} characters`);
			}
			return { kind, channelId: snowflake(fields['channelId'], `${path}.channelId`), message };
		}
		default: {
			const fields = object(value, path, ['kind', 'roleIds']);
			return { kind: kind as 'add_roles' | 'remove_roles', roleIds: roleIds(fields['roleIds'], `${path}.roleIds`) };
		}
	}
}

function list<T>(
	value: unknown,
	path: string,
	min: number,
	max: number,
	each: (item: unknown, path: string) => T,
): T[] {
	if (!Array.isArray(value) || value.length < min || value.length > max) {
		throw new Invalid(path, `must list ${min} to ${max}`);
	}
	return value.map((item, i) => each(item, `${path}[${i}]`));
}

/** The minutes a run waits before the step at `index`: all of them, at the steps' length. */
export function minutesWaitedBefore(spec: Pick<AutomationSpec, 'steps'>, index: number): number {
	return spec.steps.slice(0, index).reduce((total, s) => total + (s.kind === 'wait' ? s.minutes : 0), 0);
}

function conditionRoles(c: Condition): string[] {
	return c.kind === 'is_bot' ? [] : c.roleIds;
}

/** Every role a spec names, once each: what a deleted role pauses. */
export function rolesNamedBy(spec: AutomationSpec): string[] {
	const roles = spec.trigger.kind === 'member_joined' ? [] : [spec.trigger.roleId];
	roles.push(...spec.conditions.flatMap(conditionRoles));
	for (const s of spec.steps) {
		if (s.kind === 'check') roles.push(...conditionRoles(s.condition));
		if (s.kind === 'add_roles' || s.kind === 'remove_roles') roles.push(...s.roleIds);
	}
	return [...new Set(roles)];
}

/**
 * The roles a spec's steps give or take: what the admin saving it must be
 * able to manage themselves (decision 0028). A role it only watches or checks
 * gives nobody anything, so it may be above them.
 */
export function rolesChangedBy(spec: AutomationSpec): string[] {
	return [
		...new Set(spec.steps.flatMap((s) => (s.kind === 'add_roles' || s.kind === 'remove_roles' ? s.roleIds : []))),
	];
}

/**
 * Checks a spec's shape and returns it rebuilt from the fields it knows, or
 * the first problem found. Takes anything: a request body, or a stored spec
 * after JSON.parse.
 */
export function parseSpec(value: unknown): SpecResult {
	try {
		const fields = object(value, 'spec', ['version', 'trigger', 'conditions', 'steps', 'botChangesTrigger']);
		if (fields['version'] !== SPEC_VERSION) throw new Invalid('spec.version', `must be ${SPEC_VERSION}`);
		const spec: AutomationSpec = {
			version: SPEC_VERSION,
			trigger: trigger(fields['trigger'], 'spec.trigger'),
			conditions: list(fields['conditions'], 'spec.conditions', 0, MAX_CONDITIONS, condition),
			steps: list(fields['steps'], 'spec.steps', 1, MAX_STEPS, step),
			botChangesTrigger: boolean(fields['botChangesTrigger'], 'spec.botChangesTrigger'),
		};
		// A run made only of waits and checks would do nothing.
		if (!spec.steps.some((s) => s.kind !== 'wait' && s.kind !== 'check')) {
			throw new Invalid('spec.steps', 'must include a step that does something (post, add or remove roles)');
		}
		// Trailing waits and checks would do nothing, yet hold the member's one
		// run (a second trigger is ignored while one waits) until they end.
		const last = spec.steps.length - 1;
		const lastKind = spec.steps[last]!.kind;
		if (lastKind === 'wait' || lastKind === 'check') {
			throw new Invalid(`spec.steps[${last}]`, `can't be a ${lastKind}: the last step must do something`);
		}
		if (spec.steps.filter((s) => s.kind === 'post').length > MAX_POSTS) {
			throw new Invalid('spec.steps', `must post at most ${MAX_POSTS} times`);
		}
		if (minutesWaitedBefore(spec, spec.steps.length) > MAX_WAIT_MINUTES) {
			throw new Invalid('spec.steps', `must wait ${MAX_WAIT_MINUTES} minutes (a year) at most in all`);
		}
		return { ok: true, spec };
	} catch (error) {
		if (error instanceof Invalid) return { ok: false, error: { path: error.path, problem: error.problem } };
		throw error;
	}
}
