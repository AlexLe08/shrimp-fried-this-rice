/** A channel the admin may choose, and whether the bot can post there now. */
export interface NoticesChannelChoice {
	id: string;
	name: string;
	botCanPost: boolean;
}

/**
 * The setting as this admin sees it: `unset`; `missing` (deleted, or no longer
 * a text or announcement channel); `hidden` (one they can't view, so not
 * named); or `set`, with its name and whether the bot can post there.
 */
export type NoticesChannelState =
	{ state: 'unset' } | { state: 'missing' } | { state: 'hidden' } | ({ state: 'set' } & NoticesChannelChoice);

/**
 * The server's notices channel (decisions 0024 and 0025):
 * `GET /api/servers/<id>/settings/notices-channel`, an admin's to see. Asked
 * on its own, as the bot asks Discord for the admin's permissions in each
 * channel.
 */
export interface NoticesChannel {
	current: NoticesChannelState;
	/** The text and announcement channels the admin can view and send in, by name. */
	choices: NoticesChannelChoice[];
}

/**
 * Why a load or save didn't work:
 * - `signed-out`: 401.
 * - `not-found`: 404, as for the settings (no longer an admin, or Discord failing).
 * - `unusable-channel`: one the admin can no longer post in, or gone.
 * - `too-many-requests`: 429.
 * - `unreachable`: no answer from the bot, or not its JSON.
 * - `failed`: anything else.
 */
export type NoticesChannelProblem =
	'signed-out' | 'not-found' | 'unusable-channel' | 'too-many-requests' | 'unreachable' | 'failed';

export type NoticesChannelAnswer =
	{ ok: true; setting: NoticesChannel } | { ok: false; problem: NoticesChannelProblem };

export function noticesChannelUrl(guildId: string): string {
	return `/api/servers/${guildId}/settings/notices-channel`;
}

export function loadNoticesChannel(guildId: string, fetchFn: typeof fetch = fetch): Promise<NoticesChannelAnswer> {
	return ask(fetchFn, noticesChannelUrl(guildId), { cache: 'no-store' });
}

/** `null` for none. */
export function saveNoticesChannel(
	guildId: string,
	channelId: string | null,
	fetchFn: typeof fetch = fetch,
): Promise<NoticesChannelAnswer> {
	return ask(fetchFn, noticesChannelUrl(guildId), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ channelId }),
	});
}

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<NoticesChannelAnswer> {
	let response: Response;
	let body: unknown;
	try {
		response = await fetchFn(url, init);
		body = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) return isNoticesChannel(body) ? { ok: true, setting: body } : { ok: false, problem: 'failed' };
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	const error = isRecord(body) ? body['error'] : undefined;
	return { ok: false, problem: error === 'unusable-channel' ? 'unusable-channel' : 'failed' };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function isChoice(value: unknown): value is NoticesChannelChoice {
	return (
		isRecord(value) &&
		typeof value['id'] === 'string' &&
		typeof value['name'] === 'string' &&
		typeof value['botCanPost'] === 'boolean'
	);
}

function isState(value: unknown): value is NoticesChannelState {
	if (!isRecord(value)) return false;
	const state = value['state'];
	return state === 'unset' || state === 'missing' || state === 'hidden' || (state === 'set' && isChoice(value));
}

function isNoticesChannel(body: unknown): body is NoticesChannel {
	return (
		isRecord(body) && isState(body['current']) && Array.isArray(body['choices']) && body['choices'].every(isChoice)
	);
}
