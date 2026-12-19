import { askBot, isRecord, postJson, type BotAnswer, type RequestProblem } from './api.ts';

/** A channel the admin may pick for a bridge: one they can view and make webhooks in. */
export interface PairingChoice {
	id: string;
	name: string;
}

/**
 * `GET /api/servers/<id>/minecraft/new` (decision 0038, P6): the channels
 * offered, asked of Discord for this admin, and the one-time token the form
 * sends, which the bot uses up before pairing.
 */
export interface PairingForm {
	token: string;
	choices: PairingChoice[];
}

/** The helper's config, as the bot made it; shown once, as it is, to save as `mcbridge.json`. */
export interface Paired {
	serverName: string;
	config: Record<string, unknown>;
}

export type BotPermission = 'ViewChannel' | 'ManageWebhooks' | 'ReadMessageHistory' | 'AddReactions';

/** Why pairing refused, with the form to send again (a new token, the channels afresh). */
export type PairingRefusal =
	| { error: 'no-channel' | 'bad-name' | 'error' }
	| { error: 'unusable-channel' | 'member-cant-manage-channel'; channelId: string }
	| { error: 'bot-missing-permissions'; channelId: string; missing: BotPermission[] }
	| { error: 'webhook-limit'; channelId: string; scope: 'channel' | 'server' };

/**
 * What stops the form besides a refusal:
 * - `pairing-off`: 503, this bot can't pair Minecraft servers.
 * - `bridge-limit`: 409, the server has its most (`max`).
 * - `sent`: 409, the token was used already (sent twice) or has expired.
 */
export type PairingStop = { problem: 'pairing-off' } | { problem: 'bridge-limit'; max: number } | { problem: 'sent' };

export type FormAnswer = { ok: true; form: PairingForm } | { ok: false; problem: RequestProblem | PairingStop };

export type PairAnswer =
	| { ok: true; paired: Paired }
	| { ok: false; refusal: PairingRefusal; form: PairingForm }
	| { ok: false; problem: RequestProblem | PairingStop };

export function pairingUrl(guildId: string): string {
	return `/api/servers/${guildId}/minecraft/new`;
}

const isChoice = (value: unknown): value is PairingChoice =>
	isRecord(value) && typeof value['id'] === 'string' && typeof value['name'] === 'string';

function isForm(value: unknown): value is PairingForm {
	return (
		isRecord(value) &&
		typeof value['token'] === 'string' &&
		Array.isArray(value['choices']) &&
		value['choices'].every(isChoice)
	);
}

function isPaired(value: unknown): value is Paired {
	return isRecord(value) && typeof value['serverName'] === 'string' && isRecord(value['config']);
}

const PERMISSIONS: readonly BotPermission[] = ['ViewChannel', 'ManageWebhooks', 'ReadMessageHistory', 'AddReactions'];

function refusalOf(body: Record<string, unknown>): PairingRefusal | undefined {
	const { error, channelId, missing, scope } = body;
	if (error === 'no-channel' || error === 'bad-name' || error === 'error') return { error };
	if (typeof channelId !== 'string') return undefined;
	if (error === 'unusable-channel' || error === 'member-cant-manage-channel') return { error, channelId };
	if (
		error === 'bot-missing-permissions' &&
		Array.isArray(missing) &&
		missing.every((name) => PERMISSIONS.includes(name as BotPermission))
	) {
		return { error, channelId, missing: missing as BotPermission[] };
	}
	if (error === 'webhook-limit' && (scope === 'channel' || scope === 'server')) return { error, channelId, scope };
	return undefined;
}

function stopOf(status: number, body: Record<string, unknown>): PairingStop | undefined {
	if (status === 503 && body['error'] === 'pairing-off') return { problem: 'pairing-off' };
	if (status === 409 && body['error'] === 'bridge-limit' && typeof body['max'] === 'number') {
		return { problem: 'bridge-limit', max: body['max'] };
	}
	if (status === 409 && body['error'] === 'sent') return { problem: 'sent' };
	return undefined;
}

/** A refusal's reading, kept apart from the stops so the page can tell them apart. */
type Refused = { refusal: PairingRefusal; form: PairingForm };

export async function loadPairingForm(guildId: string, fetchFn: typeof fetch = fetch): Promise<FormAnswer> {
	const answer = await askBot(fetchFn, pairingUrl(guildId), { cache: 'no-store' }, isForm, stopOf);
	return answer.ok ? { ok: true, form: answer.value } : answer;
}

export async function pair(
	guildId: string,
	fields: { token: string; serverName: string; chat: string; alerts: string },
	fetchFn: typeof fetch = fetch,
): Promise<PairAnswer> {
	const answer: BotAnswer<Paired, PairingStop | Refused> = await askBot(
		fetchFn,
		pairingUrl(guildId),
		postJson(fields),
		isPaired,
		(status, body) => {
			const refusal = refusalOf(body);
			const form = { token: body['token'], choices: body['choices'] };
			if (refusal && isForm(form)) return { refusal, form };
			return stopOf(status, body);
		},
	);
	if (answer.ok) return { ok: true, paired: answer.value };
	if (typeof answer.problem === 'object' && 'refusal' in answer.problem) return { ok: false, ...answer.problem };
	return { ok: false, problem: answer.problem };
}

const PERMISSION_NAMES: Record<BotPermission, string> = {
	ViewChannel: 'View Channel',
	ManageWebhooks: 'Manage Webhooks',
	ReadMessageHistory: 'Read Message History',
	AddReactions: 'Add Reactions',
};

/**
 * What to fix, as the bot's own page said it. A channel is named only from
 * the admin's own choices, else by the id they sent: pairing refuses some
 * channels before checking the admin can see them.
 */
export function refusalText(refusal: PairingRefusal, choices: PairingChoice[]): string {
	const channel = (id: string) => {
		const name = choices.find((choice) => choice.id === id)?.name;
		return name === undefined ? `the channel with ID ${id}` : `#${name}`;
	};
	switch (refusal.error) {
		case 'no-channel':
			return 'Pick a chat channel and an alerts channel.';
		case 'bad-name':
			return 'The name must be 1 to 80 characters, without "clyde" or "discord" (Discord refuses those in a webhook\'s name).';
		case 'unusable-channel':
			return `${channel(refusal.channelId)} can't be used: pick a text or announcement channel.`;
		case 'member-cant-manage-channel':
			return `You need View Channel and Manage Webhooks in ${channel(refusal.channelId)}.`;
		case 'bot-missing-permissions':
			return `The bot needs ${refusal.missing.map((name) => PERMISSION_NAMES[name]).join(', ')} in ${channel(refusal.channelId)}. Allow them for the bot in the channel's permissions, then try again.`;
		case 'webhook-limit':
			return refusal.scope === 'channel'
				? `${channel(refusal.channelId)} already has 15 webhooks, Discord's most for a channel. Delete one in its settings (Integrations), or pick another channel.`
				: "This Discord server already has 1000 webhooks, Discord's most for a server. Delete some in Server Settings (Integrations).";
		case 'error':
			return 'Discord or the bot failed, and nothing was paired. Please try again.';
	}
}

export function problemText(problem: RequestProblem | PairingStop): string {
	const stop = typeof problem === 'string' ? { problem } : problem;
	switch (stop.problem) {
		case 'pairing-off':
			return "Minecraft servers can't be paired on this bot.";
		case 'bridge-limit':
			return `This Discord server already has ${stop.max} Minecraft servers paired, the most it may have.`;
		case 'sent':
			return "That form was already sent, or has expired. If it paired a Minecraft server, it's listed on its Minecraft page; otherwise, load the form again.";
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This page is for a server's admins, in a server the bot is in. If that's you, Discord may not have answered: try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}
