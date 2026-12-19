import { askBot, isRecord, postJson, type BotAnswer, type RequestProblem } from './api.ts';
import { bridgeSettingsUrl } from './bridgeSettings.ts';
import { refusalText, type BotPermission } from './pairing.ts';

/** One of the bridge's own channels, named from the bot's cache: null for one it can't see. */
export interface NamedChannel {
	id: string;
	name: string | null;
}

/** An old webhook Discord wouldn't delete: it still posts for anyone with the old config. */
export interface UndeletedWebhook {
	channel: NamedChannel;
	webhookId: string;
}

/**
 * `GET …/bridges/<bridgeId>/regenerate` (decision 0038, P9): the bridge's
 * name and the one-time token the send carries, which the bot uses up
 * before regenerating.
 */
export interface RegenerateForm {
	serverName: string;
	token: string;
}

/** The new config, shown once, as it is, for the helper's `mcbridge.json`. */
export interface Regenerated {
	serverName: string;
	config: Record<string, unknown>;
	undeleted: UndeletedWebhook[];
}

export interface Removed {
	serverName: string;
	undeleted: UndeletedWebhook[];
}

/** Why the bot didn't regenerate it; each comes with a new token to try again. */
export type RegenerateRefusal =
	| { error: 'bridge-changed' | 'error' }
	| { error: 'unusable-channel' | 'member-cant-manage-channel'; channel: NamedChannel }
	| { error: 'bot-missing-permissions'; channel: NamedChannel; missing: BotPermission[] }
	| { error: 'webhook-limit'; channel: NamedChannel; scope: 'channel' | 'server' };

/**
 * What stops a page besides a refusal:
 * - `pairing-off`: 503, this bot can't pair Minecraft servers, so it can't
 *   regenerate or remove them either.
 * - `sent`: 409, the token was used already (sent twice) or has expired.
 * - `error`: 502, removing failed in Discord or the bot; nothing was removed.
 */
export type ConfigStop = { problem: 'pairing-off' } | { problem: 'sent' } | { problem: 'error' };

export type RegenerateAnswer =
	| { ok: true; regenerated: Regenerated }
	| { ok: false; refusal: RegenerateRefusal; token: string }
	| { ok: false; problem: RequestProblem | ConfigStop };

const regenerateUrl = (guildId: string, bridgeId: string) => `${bridgeSettingsUrl(guildId, bridgeId)}/regenerate`;

const isChannel = (value: unknown): value is NamedChannel =>
	isRecord(value) && typeof value['id'] === 'string' && (typeof value['name'] === 'string' || value['name'] === null);

const isUndeleted = (value: unknown): value is UndeletedWebhook[] =>
	Array.isArray(value) &&
	value.every(
		(webhook) => isRecord(webhook) && isChannel(webhook['channel']) && typeof webhook['webhookId'] === 'string',
	);

function isForm(value: unknown): value is RegenerateForm {
	return isRecord(value) && typeof value['serverName'] === 'string' && typeof value['token'] === 'string';
}

function isRegenerated(value: unknown): value is Regenerated {
	return (
		isRecord(value) &&
		typeof value['serverName'] === 'string' &&
		isRecord(value['config']) &&
		isUndeleted(value['undeleted'])
	);
}

function isRemoved(value: unknown): value is Removed {
	return isRecord(value) && typeof value['serverName'] === 'string' && isUndeleted(value['undeleted']);
}

const PERMISSIONS: readonly BotPermission[] = ['ViewChannel', 'ManageWebhooks', 'ReadMessageHistory', 'AddReactions'];

function refusalOf(body: Record<string, unknown>): RegenerateRefusal | undefined {
	const { error, channel, missing, scope } = body;
	if (error === 'bridge-changed' || error === 'error') return { error };
	if (!isChannel(channel)) return undefined;
	if (error === 'unusable-channel' || error === 'member-cant-manage-channel') return { error, channel };
	if (
		error === 'bot-missing-permissions' &&
		Array.isArray(missing) &&
		missing.every((name) => PERMISSIONS.includes(name as BotPermission))
	) {
		return { error, channel, missing: missing as BotPermission[] };
	}
	if (error === 'webhook-limit' && (scope === 'channel' || scope === 'server')) return { error, channel, scope };
	return undefined;
}

function stopOf(status: number, body: Record<string, unknown>): ConfigStop | undefined {
	if (status === 503 && body['error'] === 'pairing-off') return { problem: 'pairing-off' };
	if (status === 409 && body['error'] === 'sent') return { problem: 'sent' };
	if (status === 502 && body['error'] === 'error') return { problem: 'error' };
	return undefined;
}

// Regenerating's own failure comes as a refusal, with a token to try again.
const regenerateStopOf = (status: number, body: Record<string, unknown>) =>
	status === 502 ? undefined : stopOf(status, body);

export function loadRegenerateForm(
	guildId: string,
	bridgeId: string,
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<RegenerateForm, ConfigStop>> {
	return askBot(fetchFn, regenerateUrl(guildId, bridgeId), { cache: 'no-store' }, isForm, regenerateStopOf);
}

/** A refusal's reading, kept apart from the stops so the page can tell them apart. */
type Refused = { refusal: RegenerateRefusal; token: string };

export async function regenerate(
	guildId: string,
	bridgeId: string,
	token: string,
	fetchFn: typeof fetch = fetch,
): Promise<RegenerateAnswer> {
	const answer: BotAnswer<Regenerated, ConfigStop | Refused> = await askBot(
		fetchFn,
		regenerateUrl(guildId, bridgeId),
		postJson({ token }),
		isRegenerated,
		(status, body) => {
			const refusal = refusalOf(body);
			if (refusal && typeof body['token'] === 'string') return { refusal, token: body['token'] };
			return regenerateStopOf(status, body);
		},
	);
	if (answer.ok) return { ok: true, regenerated: answer.value };
	if (typeof answer.problem === 'object' && 'refusal' in answer.problem) return { ok: false, ...answer.problem };
	return { ok: false, problem: answer.problem };
}

export function removeBridge(
	guildId: string,
	bridgeId: string,
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<Removed, ConfigStop>> {
	return askBot(fetchFn, `${bridgeSettingsUrl(guildId, bridgeId)}/remove`, postJson({}), isRemoved, stopOf);
}

/** A channel as the bot's own page named it: by name when the bot can see it, else by ID. */
export function channelName(channel: NamedChannel): string {
	return channel.name === null ? `the channel with ID ${channel.id}` : `#${channel.name}`;
}

/** What to fix, as the bot's own page said it; pairing's wording where the two share a refusal. */
export function regenerateRefusalText(refusal: RegenerateRefusal): string {
	switch (refusal.error) {
		case 'bridge-changed':
			return 'Its channels changed meanwhile, and nothing was regenerated. Please try again.';
		case 'error':
			return 'Discord or the bot failed, and nothing was regenerated: the old config still works. Please try again.';
		case 'unusable-channel':
			return `${channelName(refusal.channel)} is gone, or no longer a text or announcement channel, so nothing was regenerated. Remove this Minecraft server and pair it again with another channel.`;
		case 'webhook-limit':
			if (refusal.scope === 'channel') {
				return `${channelName(refusal.channel)} already has 15 webhooks, Discord's most for a channel, and the new one is made before the old one is deleted. Delete one in its settings (Integrations), then try again.`;
			}
	}
	const { channel, ...rest } = refusal;
	const choices = channel.name === null ? [] : [{ id: channel.id, name: channel.name }];
	return refusalText({ ...rest, channelId: channel.id }, choices);
}

export function problemText(problem: RequestProblem | ConfigStop): string {
	const stop = typeof problem === 'string' ? { problem } : problem;
	switch (stop.problem) {
		case 'pairing-off':
			return "Minecraft servers can't be paired, regenerated or removed on this bot.";
		case 'sent':
			return 'That form was already sent, or has expired. If it regenerated the config, the old one no longer works and the new one was shown only once: regenerate it again to get a config that works.';
		case 'error':
			return 'The bot failed, and nothing was removed. Please try again.';
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This page is for a server's admins, about a Minecraft server paired with it. If that's you, Discord may not have answered: try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}
