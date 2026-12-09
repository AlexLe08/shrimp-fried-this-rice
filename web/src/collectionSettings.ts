/** A role the owner may choose, as the bot offers it (highest first). */
export interface RoleChoice {
	id: string;
	name: string;
}

/**
 * Who sees members' usernames on the collections page, besides the server's
 * owner (decision 0021): `GET /api/servers/<id>/collection-settings`.
 */
export interface UsernameSettings {
	manageServer: boolean;
	/** In the order the owner chose them; only roles among `choices`. */
	roleIds: string[];
	choices: RoleChoice[];
	maxRoles: number;
}

/** What the page sends: the setting whole, as the bot replaces it whole. */
export type UsernameSettingsChange = Pick<UsernameSettings, 'manageServer' | 'roleIds'>;

/**
 * Why a load or save didn't work, from the bot's JSON answers:
 * - `signed-out`: 401, the session has ended.
 * - `not-found`: 404, which the bot answers alike for a server the bot isn't
 *   in, one the viewer isn't the owner of, and Discord failing (README).
 * - `unknown-role`: a chosen role the server no longer has.
 * - `too-many-roles`: more than `maxRoles`.
 * - `too-many-requests`: 429, the dashboard's rate limits.
 * - `unreachable`: no answer from the bot (restarting, the tunnel down, or an
 *   error page from Cloudflare rather than the bot's JSON).
 * - `failed`: anything else.
 */
export type SettingsProblem =
	'signed-out' | 'not-found' | 'unknown-role' | 'too-many-roles' | 'too-many-requests' | 'unreachable' | 'failed';

export type SettingsAnswer = { ok: true; settings: UsernameSettings } | { ok: false; problem: SettingsProblem };

export function settingsUrl(guildId: string): string {
	return `/api/servers/${guildId}/collection-settings`;
}

export function loadSettings(guildId: string, fetchFn: typeof fetch = fetch): Promise<SettingsAnswer> {
	return ask(fetchFn, settingsUrl(guildId), { cache: 'no-store' });
}

export function saveSettings(
	guildId: string,
	change: UsernameSettingsChange,
	fetchFn: typeof fetch = fetch,
): Promise<SettingsAnswer> {
	return ask(fetchFn, settingsUrl(guildId), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ manageServer: change.manageServer, roleIds: change.roleIds }),
	});
}

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<SettingsAnswer> {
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
		return isSettings(body) ? { ok: true, settings: body } : { ok: false, problem: 'failed' };
	}
	return { ok: false, problem: problemOf(response.status, body) };
}

function problemOf(status: number, body: unknown): SettingsProblem {
	if (status === 401) return 'signed-out';
	if (status === 404) return 'not-found';
	if (status === 429) return 'too-many-requests';
	const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
	if (error === 'unknown-role' || error === 'too-many-roles') return error;
	return 'failed';
}

function isSettings(body: unknown): body is UsernameSettings {
	if (typeof body !== 'object' || body === null) return false;
	const value = body as Record<string, unknown>;
	return (
		typeof value['manageServer'] === 'boolean' &&
		Array.isArray(value['roleIds']) &&
		value['roleIds'].every((id) => typeof id === 'string') &&
		Array.isArray(value['choices']) &&
		value['choices'].every(
			(choice: unknown) =>
				typeof choice === 'object' &&
				choice !== null &&
				typeof (choice as Record<string, unknown>)['id'] === 'string' &&
				typeof (choice as Record<string, unknown>)['name'] === 'string',
		) &&
		typeof value['maxRoles'] === 'number'
	);
}
