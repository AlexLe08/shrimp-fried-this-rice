import type { RoleChoice } from './collectionSettings.ts';

/**
 * A server's settings every feature reads (decision 0025):
 * `GET /api/servers/<id>/settings`, an admin's to see.
 */
export interface ServerSettings {
	/** Members with Manage Server are admins; off until the owner or an Administrator turns it on. */
	manageServerIsAdmin: boolean;
	/** In the order saved; only roles among `choices`, and none in both tiers. */
	adminRoleIds: string[];
	moderatorRoleIds: string[];
	choices: RoleChoice[];
	/** Per tier. */
	maxRoles: number;
	/** The owner or an Administrator: only they may change the admin roles and the switch. */
	canChangeAdmins: boolean;
}

/** What the page sends: the switch and both tiers whole, as the bot replaces them whole. */
export type ServerSettingsChange = Pick<ServerSettings, 'manageServerIsAdmin' | 'adminRoleIds' | 'moderatorRoleIds'>;

/**
 * Why a load or save didn't work, from the bot's JSON answers:
 * - `signed-out`: 401, the session has ended.
 * - `not-found`: 404, alike for a server the bot isn't in, one where the
 *   viewer isn't an admin, and Discord failing (README).
 * - `unknown-role`: a chosen role the server no longer has.
 * - `too-many-roles`: more than `maxRoles` in a tier.
 * - `role-in-both`: a role in both tiers (the page doesn't allow it).
 * - `admins-not-yours`: a change to the admins by an admin who isn't the
 *   owner or an Administrator, such as one who lost Administrator since loading.
 * - `too-many-requests`: 429, the dashboard's rate limits.
 * - `unreachable`: no answer from the bot (restarting, the tunnel down, or an
 *   error page from Cloudflare rather than the bot's JSON).
 * - `failed`: anything else.
 */
export type ServerSettingsProblem =
	| 'signed-out'
	| 'not-found'
	| 'unknown-role'
	| 'too-many-roles'
	| 'role-in-both'
	| 'admins-not-yours'
	| 'too-many-requests'
	| 'unreachable'
	| 'failed';

export type ServerSettingsAnswer =
	{ ok: true; settings: ServerSettings } | { ok: false; problem: ServerSettingsProblem };

export function serverSettingsUrl(guildId: string): string {
	return `/api/servers/${guildId}/settings`;
}

export function loadServerSettings(guildId: string, fetchFn: typeof fetch = fetch): Promise<ServerSettingsAnswer> {
	return ask(fetchFn, serverSettingsUrl(guildId), { cache: 'no-store' });
}

export function saveServerSettings(
	guildId: string,
	change: ServerSettingsChange,
	fetchFn: typeof fetch = fetch,
): Promise<ServerSettingsAnswer> {
	return ask(fetchFn, serverSettingsUrl(guildId), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			manageServerIsAdmin: change.manageServerIsAdmin,
			adminRoleIds: change.adminRoleIds,
			moderatorRoleIds: change.moderatorRoleIds,
		}),
	});
}

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<ServerSettingsAnswer> {
	let response: Response;
	let body: unknown;
	try {
		response = await fetchFn(url, init);
		body = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) {
		return isServerSettings(body) ? { ok: true, settings: body } : { ok: false, problem: 'failed' };
	}
	return { ok: false, problem: problemOf(response.status, body) };
}

const ANSWERED_ERRORS = new Set<ServerSettingsProblem>([
	'unknown-role',
	'too-many-roles',
	'role-in-both',
	'admins-not-yours',
]);

function problemOf(status: number, body: unknown): ServerSettingsProblem {
	if (status === 401) return 'signed-out';
	if (status === 404) return 'not-found';
	if (status === 429) return 'too-many-requests';
	const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
	return ANSWERED_ERRORS.has(error as ServerSettingsProblem) ? (error as ServerSettingsProblem) : 'failed';
}

const isStringList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === 'string');

function isServerSettings(body: unknown): body is ServerSettings {
	if (typeof body !== 'object' || body === null) return false;
	const value = body as Record<string, unknown>;
	return (
		typeof value['manageServerIsAdmin'] === 'boolean' &&
		isStringList(value['adminRoleIds']) &&
		isStringList(value['moderatorRoleIds']) &&
		Array.isArray(value['choices']) &&
		value['choices'].every(
			(choice: unknown) =>
				typeof choice === 'object' &&
				choice !== null &&
				typeof (choice as Record<string, unknown>)['id'] === 'string' &&
				typeof (choice as Record<string, unknown>)['name'] === 'string',
		) &&
		typeof value['maxRoles'] === 'number' &&
		typeof value['canChangeAdmins'] === 'boolean'
	);
}
