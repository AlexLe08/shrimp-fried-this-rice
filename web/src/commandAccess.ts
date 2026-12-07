/**
 * Which admin and moderator roles can't use the bot's admin commands in
 * Discord yet (decision 0025): `GET /api/servers/<id>/settings/command-access`,
 * an admin's to see. The bot reads it from Discord each time, so it's asked
 * on its own, after the rest of the settings page.
 */
export interface CommandAccess {
	/** Without the slash: `reminder`, `recruit`, `collectionadmin`. */
	name: string;
	/** `admin`: checked against the admin roles; `moderator`: the admin and moderator roles. */
	tier: 'admin' | 'moderator';
	/** False if Discord doesn't have the command on this bot yet. */
	registered: boolean;
	/** `denied`: turned off for it in Integrations; `not-allowed`: lacks Manage Server and isn't allowed there. */
	blocked: { id: string; name: string; reason: 'denied' | 'not-allowed' }[];
	/** Integrations turns the command off in some channels. */
	limitedToChannels: boolean;
}

export interface CommandAccessReport {
	/** The name the bot is listed under in Integrations. */
	botName: string;
	commands: CommandAccess[];
}

/**
 * Why it couldn't be shown:
 * - `signed-out`: 401.
 * - `not-found`: 404, as for the settings (no longer an admin, or Discord failing).
 * - `unavailable`: 503 from the bot, which couldn't read the command permissions from Discord.
 * - `too-many-requests`: 429.
 * - `unreachable`: no answer from the bot, or not its JSON.
 * - `failed`: anything else.
 */
export type CommandAccessProblem =
	'signed-out' | 'not-found' | 'unavailable' | 'too-many-requests' | 'unreachable' | 'failed';

export type CommandAccessAnswer =
	{ ok: true; report: CommandAccessReport } | { ok: false; problem: CommandAccessProblem };

export function commandAccessUrl(guildId: string): string {
	return `/api/servers/${guildId}/settings/command-access`;
}

export async function loadCommandAccess(guildId: string, fetchFn: typeof fetch = fetch): Promise<CommandAccessAnswer> {
	let response: Response;
	let body: unknown;
	try {
		response = await fetchFn(commandAccessUrl(guildId), { cache: 'no-store' });
		body = await response.json();
	} catch {
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) return isReport(body) ? { ok: true, report: body } : { ok: false, problem: 'failed' };
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
	return { ok: false, problem: response.status === 503 && error === 'unavailable' ? 'unavailable' : 'failed' };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function isCommand(value: unknown): value is CommandAccess {
	return (
		isRecord(value) &&
		typeof value['name'] === 'string' &&
		(value['tier'] === 'admin' || value['tier'] === 'moderator') &&
		typeof value['registered'] === 'boolean' &&
		typeof value['limitedToChannels'] === 'boolean' &&
		Array.isArray(value['blocked']) &&
		value['blocked'].every(
			(role: unknown) =>
				isRecord(role) &&
				typeof role['id'] === 'string' &&
				typeof role['name'] === 'string' &&
				(role['reason'] === 'denied' || role['reason'] === 'not-allowed'),
		)
	);
}

function isReport(body: unknown): body is CommandAccessReport {
	return (
		isRecord(body) &&
		typeof body['botName'] === 'string' &&
		Array.isArray(body['commands']) &&
		body['commands'].every(isCommand)
	);
}
