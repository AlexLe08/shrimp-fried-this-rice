import { askBot, isRecord, namedErrors, postJson } from './api.ts';
import type { RoleChoice } from './choices.ts';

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
	return ask(fetchFn, settingsUrl(guildId), postJson({ manageServer: change.manageServer, roleIds: change.roleIds }));
}

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<SettingsAnswer> {
	const answer = await askBot(fetchFn, url, init, isSettings, namedErrors(['unknown-role', 'too-many-roles']));
	return answer.ok ? { ok: true, settings: answer.value } : answer;
}

function isSettings(body: unknown): body is UsernameSettings {
	if (!isRecord(body)) return false;
	const value = body;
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
