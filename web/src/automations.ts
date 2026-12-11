// A server's automations (decision 0028), as the bot sends them at
// `/api/servers/<id>/automations`: types mirroring src/automations/spec.ts and
// dashboard/automationsApi.ts, the page's changes, and each automation in
// words.

export type Trigger =
	{ kind: 'member_joined' } | { kind: 'role_gained'; roleId: string } | { kind: 'role_lost'; roleId: string };

export type Condition =
	| { kind: 'has_roles'; roleIds: string[]; match: 'any' | 'all' }
	| { kind: 'lacks_roles'; roleIds: string[] }
	| { kind: 'is_bot'; value: boolean };

export type Step =
	| { kind: 'wait'; minutes: number }
	| { kind: 'check'; condition: Condition }
	| { kind: 'post'; channelId: string; message: string }
	/** A post in a channel this admin can't view: neither its channel nor its message is sent. */
	| { kind: 'post'; hidden: true }
	| { kind: 'add_roles'; roleIds: string[] }
	| { kind: 'remove_roles'; roleIds: string[] };

export interface AutomationSpec {
	version: 1;
	trigger: Trigger;
	conditions: Condition[];
	steps: Step[];
	botChangesTrigger: boolean;
}

export interface AutomationSummary {
	id: number;
	name: string;
	spec: AutomationSpec;
	/** False when it has a post in a channel this admin can't view: its switch and delete are theirs, not its editor. */
	editable: boolean;
	enabled: boolean;
	/** Why Discord's refusal paused it, until an admin switches it on again. */
	pausedReason: string | null;
	updatedAt: number;
	/** Members part way through it (a check-in waiting its 30 days, say). */
	runsUnderWay: number;
}

export interface RoleChoice {
	id: string;
	name: string;
	/** Whether this admin could give or take it in Discord themselves. */
	canGive: boolean;
	/** Whether the bot can give or take it now: Manage Roles, and the role below the bot's highest. */
	botCanGive: boolean;
}

export interface ChannelChoice {
	id: string;
	name: string;
	botCanPost: boolean;
}

/** What the page shows, for this admin. */
export interface AutomationsPage {
	automations: AutomationSummary[];
	roles: RoleChoice[];
	/** Whether the bot has Manage Roles, which every role step needs. */
	botManagesRoles: boolean;
	channels: ChannelChoice[];
	limits: Record<string, number>;
}

export function automationsUrl(guildId: string): string {
	return `/api/servers/${guildId}/automations`;
}

/**
 * Why a change didn't work:
 * - `signed-out`: 401.
 * - `not-found`: 404 (no longer an admin, Discord failing, or the automation gone).
 * - `role-not-yours`: switching on one that gives a role they couldn't give.
 * - `too-many-requests`: 429.
 * - `unreachable`: no answer from the bot, or not its JSON.
 * - `failed`: anything else.
 */
export type AutomationsProblem =
	'signed-out' | 'not-found' | 'role-not-yours' | 'too-many-requests' | 'unreachable' | 'failed';

export type AutomationsAnswer = { ok: true; page: AutomationsPage } | { ok: false; problem: AutomationsProblem };

export function setEnabled(
	guildId: string,
	id: number,
	enabled: boolean,
	fetchFn: typeof fetch = fetch,
): Promise<AutomationsAnswer> {
	return send(fetchFn, `${automationsUrl(guildId)}/${id}/enabled`, { enabled });
}

export function deleteAutomation(
	guildId: string,
	id: number,
	fetchFn: typeof fetch = fetch,
): Promise<AutomationsAnswer> {
	return send(fetchFn, `${automationsUrl(guildId)}/${id}/delete`, {});
}

async function send(fetchFn: typeof fetch, url: string, body: unknown): Promise<AutomationsAnswer> {
	let response: Response;
	let answer: unknown;
	try {
		response = await fetchFn(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		});
		answer = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) return isPage(answer) ? { ok: true, page: answer } : { ok: false, problem: 'failed' };
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	const error = isRecord(answer) ? answer['error'] : undefined;
	return { ok: false, problem: error === 'role-not-yours' ? 'role-not-yours' : 'failed' };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Enough of the page to show it; the stream's data is the bot's own, so its shape is trusted past this. */
export function isPage(body: unknown): body is AutomationsPage {
	return (
		isRecord(body) &&
		Array.isArray(body['automations']) &&
		Array.isArray(body['roles']) &&
		Array.isArray(body['channels']) &&
		isRecord(body['limits'])
	);
}

export function automationsProblemText(problem: AutomationsProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. Automations are for the server's admins, and this one may have been deleted. If you're an admin, Discord may not have answered: try again in a minute.";
		case 'role-not-yours':
			return "It gives or takes a role you can't give in Discord yourself, so only an admin above that role can switch it on.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

const MINUTES_A_DAY = 24 * 60;

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** A wait in the largest unit it's a whole number of: 30 days, 2 hours, 90 minutes. */
export function formatWait(minutes: number): string {
	if (minutes % MINUTES_A_DAY === 0) return plural(minutes / MINUTES_A_DAY, 'day');
	if (minutes % 60 === 0) return plural(minutes / 60, 'hour');
	return plural(minutes, 'minute');
}

/** What the words name things by: the server's roles and channels as the page has them. */
export interface Names {
	roles: readonly { id: string; name: string }[];
	channels: readonly { id: string; name: string }[];
}

function roleName(names: Names, id: string): string {
	const role = names.roles.find((r) => r.id === id);
	return role ? `@${role.name}` : 'a deleted role';
}

/** A channel the admin can't post in (or one deleted) isn't among the choices, so it isn't named. */
function channelName(names: Names, id: string): string {
	const channel = names.channels.find((c) => c.id === id);
	return channel ? `#${channel.name}` : "a channel you can't post in, or one since deleted";
}

function roleList(names: Names, ids: readonly string[], joiner: 'or' | 'and'): string {
	const shown = ids.map((id) => roleName(names, id));
	if (shown.length <= 1) return shown[0] ?? '';
	return `${shown.slice(0, -1).join(', ')} ${joiner} ${shown.at(-1)}`;
}

/** The roles a spec's steps give or take, once each. */
export function rolesChangedBy(spec: AutomationSpec): string[] {
	return [
		...new Set(spec.steps.flatMap((s) => (s.kind === 'add_roles' || s.kind === 'remove_roles' ? s.roleIds : []))),
	];
}

/**
 * Why the bot can't give these roles now, in words, or null if it can: what
 * an admin fixes in Discord's Server Settings. A saved automation still runs
 * until Discord refuses, which pauses it.
 */
export function botRoleWarning(
	roleIds: readonly string[],
	page: Pick<AutomationsPage, 'roles' | 'botManagesRoles'>,
): string | null {
	if (roleIds.length === 0) return null;
	if (!page.botManagesRoles) return 'The bot needs the Manage Roles permission to give or take roles.';
	const above = roleIds.filter((id) => page.roles.find((role) => role.id === id)?.botCanGive === false);
	if (above.length === 0) return null;
	const list = roleList({ roles: page.roles, channels: [] }, above, 'and');
	return `The bot can't give or take ${list}: in Server Settings → Roles, drag the bot's role above ${above.length === 1 ? 'it' : 'them'}.`;
}

export function describeTrigger(trigger: Trigger, names: Names): string {
	switch (trigger.kind) {
		case 'member_joined':
			return 'When a member joins (once past the server’s rules screening)';
		case 'role_gained':
			return `When a member gets ${roleName(names, trigger.roleId)}`;
		case 'role_lost':
			return `When a member loses ${roleName(names, trigger.roleId)}`;
	}
}

export function describeCondition(condition: Condition, names: Names): string {
	switch (condition.kind) {
		case 'has_roles':
			return condition.roleIds.length === 1
				? `they have ${roleName(names, condition.roleIds[0]!)}`
				: `they have ${roleList(names, condition.roleIds, condition.match === 'all' ? 'and' : 'or')}`;
		case 'lacks_roles':
			return `they don't have ${roleList(names, condition.roleIds, 'or')}`;
		case 'is_bot':
			return condition.value ? "they're a bot" : "they're not a bot";
	}
}

export function describeStep(step: Step, names: Names): string {
	switch (step.kind) {
		case 'wait':
			return `Wait ${formatWait(step.minutes)}`;
		case 'check':
			return `Stop unless ${describeCondition(step.condition, names)}`;
		case 'post':
			return 'hidden' in step
				? "Post in a channel you can't see"
				: `Post in ${channelName(names, step.channelId)}: “${step.message}”`;
		case 'add_roles':
			return `Give ${roleList(names, step.roleIds, 'and')}`;
		case 'remove_roles':
			return `Take ${roleList(names, step.roleIds, 'and')}`;
	}
}

/**
 * Why a save didn't work: the bot's refusals with what they name, or one of
 * the changes' problems.
 */
export type SaveProblem =
	| { kind: 'invalid-spec'; path: string; problem: string }
	| { kind: 'unknown-role'; roleId: string }
	| { kind: 'role-not-yours'; roleId: string }
	| { kind: 'unusable-channel'; channelId: string }
	| { kind: 'duplicate' }
	| { kind: 'invalid-name' }
	/** With the server's others (switched off too), its role steps could start one another forever. */
	| { kind: 'loop'; names: string[] }
	| { kind: 'limit' }
	| { kind: Exclude<AutomationsProblem, 'role-not-yours'> };

export type SaveAnswer = { ok: true; page: AutomationsPage } | { ok: false; problem: SaveProblem };

/** Creates one (`id` null) or replaces one's name and spec whole. */
export async function saveAutomation(
	guildId: string,
	id: number | null,
	name: string,
	spec: AutomationSpec,
	fetchFn: typeof fetch = fetch,
): Promise<SaveAnswer> {
	const url = id === null ? automationsUrl(guildId) : `${automationsUrl(guildId)}/${id}`;
	let response: Response;
	let answer: unknown;
	try {
		response = await fetchFn(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name, spec }),
		});
		answer = await response.json();
	} catch {
		return { ok: false, problem: { kind: 'unreachable' } };
	}
	if (response.ok) return isPage(answer) ? { ok: true, page: answer } : { ok: false, problem: { kind: 'failed' } };
	if (response.status === 401) return { ok: false, problem: { kind: 'signed-out' } };
	if (response.status === 404) return { ok: false, problem: { kind: 'not-found' } };
	if (response.status === 429) return { ok: false, problem: { kind: 'too-many-requests' } };
	const body = isRecord(answer) ? answer : {};
	const text = (key: string) => {
		const value = body[key];
		return typeof value === 'string' ? value : '';
	};
	switch (body['error']) {
		case 'invalid-spec':
			return { ok: false, problem: { kind: 'invalid-spec', path: text('path'), problem: text('problem') } };
		case 'unknown-role':
			return { ok: false, problem: { kind: 'unknown-role', roleId: text('roleId') } };
		case 'role-not-yours':
			return { ok: false, problem: { kind: 'role-not-yours', roleId: text('roleId') } };
		case 'unusable-channel':
			return { ok: false, problem: { kind: 'unusable-channel', channelId: text('channelId') } };
		case 'duplicate':
			return { ok: false, problem: { kind: 'duplicate' } };
		case 'invalid-name':
			return { ok: false, problem: { kind: 'invalid-name' } };
		case 'limit':
			return { ok: false, problem: { kind: 'limit' } };
		case 'loop': {
			const names = body['names'];
			const list = Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : [];
			return { ok: false, problem: { kind: 'loop', names: list } };
		}
		default:
			return { ok: false, problem: { kind: 'failed' } };
	}
}

/** A save's problem in words, naming the role or channel by name where the page has it. */
export function saveProblemText(problem: SaveProblem, names: Names, limit: number | undefined): string {
	switch (problem.kind) {
		case 'invalid-spec':
			// Its paths count from 0 (steps[2].message); the form numbers from 1 (step 3's message).
			return `The bot refused it: ${problem.path
				.replace(/^spec\./, '')
				.replace(
					/(steps|conditions)\[(\d+)\](?:\.(\w+))?/g,
					(_all, list: string, index: string, field: string | undefined) =>
						`${list === 'steps' ? 'step' : 'condition'} ${Number(index) + 1}${field ? `'s ${field}` : ''}`,
				)} ${problem.problem}.`;
		case 'unknown-role': {
			const role = roleName(names, problem.roleId);
			return `${role[0]!.toUpperCase()}${role.slice(1)} isn't one of this server's roles any more. Choose another.`;
		}
		case 'role-not-yours':
			return `It gives or takes ${roleName(names, problem.roleId)}, which you can't give in Discord yourself.`;
		case 'unusable-channel':
			return `It posts in ${channelName(names, problem.channelId)}, where you can't post yourself. Choose another channel.`;
		case 'duplicate':
			return 'Another automation has that name. Choose another.';
		case 'invalid-name':
			return 'Give it a name of at most 100 characters.';
		case 'limit':
			return `This server has ${limit ?? 'the most'} automations already. Delete one first.`;
		case 'loop':
			return `Its roles could start ${problem.names.map((name) => `“${name}”`).join(', then ')}, and back again, forever. Untick “This bot's own changes can start it” on one of them, or change their roles.`;
		default:
			return automationsProblemText(problem.kind);
	}
}
