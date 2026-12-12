import { askBot, isRecord, namedErrors, postJson } from './api.ts';
import type { ChannelChoice } from './choices.ts';

/** The channel set, as this moderator sees it: not named if they can't view it. */
export type FollowUpChannel = { state: 'missing' } | { state: 'hidden' } | ({ state: 'set' } & ChannelChoice);

/** A role the follow-ups may ping; one no one may mention takes Mention Everyone in the channel. */
export interface FollowUpRole {
	id: string;
	name: string;
	mentionable: boolean;
}

/**
 * Trial member follow-ups on the FFXIV page, as `/recruit config` sets them
 * (decision 0030): `GET /api/servers/<id>/ffxiv/follow-ups`, a moderator's to see.
 */
export interface FollowUps {
	/** Null until a channel is set. */
	channel: FollowUpChannel | null;
	pingRoleId: string | null;
	/** False for a role deleted since it was chosen. */
	pingRoleExists: boolean;
	/** Whether the bot's pings reach the role in the channel set. */
	botCanPing: boolean;
	followUpDays: number;
	/** A refused post paused them; saving with a channel resumes them. */
	paused: boolean;
	/** The text channels the moderator can view and send in, by name. */
	channels: ChannelChoice[];
	/** The server's roles but @everyone, highest first. */
	roles: FollowUpRole[];
	minDays: number;
	maxDays: number;
}

/** What the page sends: the setting whole. */
export interface FollowUpsChange {
	channelId: string;
	pingRoleId: string | null;
	followUpDays: number;
}

/**
 * Why a load or save didn't work:
 * - `signed-out`: 401.
 * - `not-found`: 404 (no longer a moderator, or Discord failing).
 * - `unusable-channel`: one the moderator can no longer post in, or gone.
 * - `unknown-role`: a role the server no longer has.
 * - `role-not-pingable`: a role no one may mention, without Mention Everyone in the channel.
 * - `too-many-requests`: 429.
 * - `unreachable`: no answer from the bot, or not its JSON.
 * - `failed`: anything else.
 */
export type FollowUpsProblem =
	| 'signed-out'
	| 'not-found'
	| 'unusable-channel'
	| 'unknown-role'
	| 'role-not-pingable'
	| 'too-many-requests'
	| 'unreachable'
	| 'failed';

export type FollowUpsAnswer = { ok: true; setting: FollowUps } | { ok: false; problem: FollowUpsProblem };

export function followUpsUrl(guildId: string): string {
	return `/api/servers/${guildId}/ffxiv/follow-ups`;
}

export function loadFollowUps(guildId: string, fetchFn: typeof fetch = fetch): Promise<FollowUpsAnswer> {
	return ask(fetchFn, followUpsUrl(guildId), { cache: 'no-store' });
}

export function saveFollowUps(
	guildId: string,
	change: FollowUpsChange,
	fetchFn: typeof fetch = fetch,
): Promise<FollowUpsAnswer> {
	return ask(
		fetchFn,
		followUpsUrl(guildId),
		postJson({ channelId: change.channelId, pingRoleId: change.pingRoleId, followUpDays: change.followUpDays }),
	);
}

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<FollowUpsAnswer> {
	const answer = await askBot(
		fetchFn,
		url,
		init,
		isFollowUps,
		namedErrors(['unusable-channel', 'unknown-role', 'role-not-pingable']),
	);
	return answer.ok ? { ok: true, setting: answer.value } : answer;
}

const isChoice = (value: unknown): value is ChannelChoice =>
	isRecord(value) &&
	typeof value['id'] === 'string' &&
	typeof value['name'] === 'string' &&
	typeof value['botCanPost'] === 'boolean';

function isChannel(value: unknown): value is FollowUpChannel | null {
	if (value === null) return true;
	if (!isRecord(value)) return false;
	return value['state'] === 'missing' || value['state'] === 'hidden' || (value['state'] === 'set' && isChoice(value));
}

function isFollowUps(body: unknown): body is FollowUps {
	return (
		isRecord(body) &&
		isChannel(body['channel']) &&
		(body['pingRoleId'] === null || typeof body['pingRoleId'] === 'string') &&
		typeof body['pingRoleExists'] === 'boolean' &&
		typeof body['botCanPing'] === 'boolean' &&
		typeof body['followUpDays'] === 'number' &&
		typeof body['paused'] === 'boolean' &&
		Array.isArray(body['channels']) &&
		body['channels'].every(isChoice) &&
		Array.isArray(body['roles']) &&
		body['roles'].every(
			(role: unknown) =>
				isRecord(role) &&
				typeof role['id'] === 'string' &&
				typeof role['name'] === 'string' &&
				typeof role['mentionable'] === 'boolean',
		) &&
		typeof body['minDays'] === 'number' &&
		typeof body['maxDays'] === 'number'
	);
}
