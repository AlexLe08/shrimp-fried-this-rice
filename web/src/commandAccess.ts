import { askBot, isRecord } from './api.ts';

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
	// 503 when the bot couldn't read the command permissions from Discord.
	const answer = await askBot(fetchFn, commandAccessUrl(guildId), { cache: 'no-store' }, isReport, (status, body) =>
		status === 503 && body['error'] === 'unavailable' ? 'unavailable' : undefined,
	);
	return answer.ok ? { ok: true, report: answer.value } : answer;
}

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
