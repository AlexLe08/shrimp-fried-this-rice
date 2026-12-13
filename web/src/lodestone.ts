import { askBot, isRecord, namedErrors, postJson } from './api.ts';

// The FFXIV page's Lodestone section (decision 0030): the admins' to change,
// shown read-only to the server's moderators while the admins' toggle allows.
// Every answer is the whole section, as the bot's stream sends it.

export const CATEGORIES = ['topics', 'notices', 'maintenance', 'updates', 'status', 'developers'] as const;
export type Category = (typeof CATEGORIES)[number];

/** What the bot lacks in a channel to post the news there: the posts are embeds. */
export type BotPermission = 'ViewChannel' | 'SendMessages' | 'EmbedLinks';

/**
 * Why the bot paused a category:
 * - `channel-gone`: deleted, or no longer one it can send to.
 * - `missing-access`: Discord said it can't see the channel.
 * - `missing-permissions`: Discord refused for a permission missing there.
 */
export type PauseReason = 'channel-gone' | 'missing-access' | 'missing-permissions';

/** A category's channel, as this viewer sees it: not named if they can't view it. `botMissing` is null when the bot can't tell. */
export type NewsChannel =
	| { state: 'missing' }
	| { state: 'hidden' }
	| { state: 'set'; id: string; name: string; botMissing: BotPermission[] | null };

export interface NewsSubscription {
	channel: NewsChannel;
	/** `name` null for a role deleted since. */
	mentionRole: { id: string; name: string | null } | null;
	/** Whether the bot's pings reach the role in the channel. */
	botCanPing: boolean;
	paused: PauseReason | null;
}

export interface NewsChannelChoice {
	id: string;
	name: string;
	botMissing: BotPermission[] | null;
}

/** `GET /api/servers/<id>/ffxiv/lodestone`: the section, for this viewer. */
export interface LodestoneSection {
	/** An admin: the controls are theirs. A moderator sees the rest read-only. */
	canEdit: boolean;
	locale: string;
	locales: string[];
	moderatorsSee: boolean;
	categories: { category: Category; subscription: NewsSubscription | null }[];
	/** The text and announcement channels the admin can send in; empty read-only. */
	channels: NewsChannelChoice[];
	/** The server's roles but @everyone, highest first; empty read-only. */
	roles: { id: string; name: string; mentionable: boolean }[];
}

/**
 * Why a save or test post didn't work, besides the requests' own (api.ts):
 * - `unusable-channel`: one the admin can no longer post in, or gone.
 * - `unknown-role`: a role the server no longer has.
 * - `role-not-pingable`: a role no one may mention, without Mention Everyone in the channel.
 * - `not-subscribed`: the category was turned off meanwhile.
 * - `no-news-yet`: the bot hasn't read the region since it started, or the category is empty.
 * - `refused`: Discord refused the test post.
 */
export type LodestoneProblem =
	| 'signed-out'
	| 'not-found'
	| 'too-many-requests'
	| 'unreachable'
	| 'failed'
	| 'unusable-channel'
	| 'unknown-role'
	| 'role-not-pingable'
	| 'not-subscribed'
	| 'no-news-yet'
	| 'refused';

export type LodestoneAnswer = { ok: true; section: LodestoneSection } | { ok: false; problem: LodestoneProblem };

export function lodestoneUrl(guildId: string): string {
	return `/api/servers/${guildId}/ffxiv/lodestone`;
}

/** The section, for this viewer: a 404 for a moderator the admins haven't let see it. */
export function loadLodestone(guildId: string, fetchFn: typeof fetch = fetch): Promise<LodestoneAnswer> {
	return ask(fetchFn, lodestoneUrl(guildId), { cache: 'no-store' });
}

/** One category on, with its channel and the role to ping, or off (`channelId` null). */
export function saveCategory(
	guildId: string,
	change: { category: Category; channelId: string | null; mentionRoleId: string | null },
	fetchFn: typeof fetch = fetch,
): Promise<LodestoneAnswer> {
	return ask(fetchFn, `${lodestoneUrl(guildId)}/categories`, postJson(change));
}

/** The region and the moderators' toggle, whole. */
export function saveGeneral(
	guildId: string,
	change: { locale: string; moderatorsSee: boolean },
	fetchFn: typeof fetch = fetch,
): Promise<LodestoneAnswer> {
	return ask(fetchFn, `${lodestoneUrl(guildId)}/settings`, postJson(change));
}

/** The category's newest post, sent to its channel pinging no one. */
export function sendTestPost(
	guildId: string,
	category: Category,
	fetchFn: typeof fetch = fetch,
): Promise<LodestoneAnswer> {
	return ask(fetchFn, `${lodestoneUrl(guildId)}/test`, postJson({ category }));
}

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<LodestoneAnswer> {
	const answer = await askBot(
		fetchFn,
		url,
		init,
		isLodestoneSection,
		namedErrors([
			'unusable-channel',
			'unknown-role',
			'role-not-pingable',
			'not-subscribed',
			'no-news-yet',
			'refused',
		] as const),
	);
	return answer.ok ? { ok: true, section: answer.value } : answer;
}

const PERMISSIONS: readonly unknown[] = ['ViewChannel', 'SendMessages', 'EmbedLinks'];
const isMissing = (value: unknown) =>
	value === null || (Array.isArray(value) && value.every((name) => PERMISSIONS.includes(name)));

const isChoice = (value: unknown): value is NewsChannelChoice =>
	isRecord(value) &&
	typeof value['id'] === 'string' &&
	typeof value['name'] === 'string' &&
	isMissing(value['botMissing']);

function isChannel(value: unknown): value is NewsChannel {
	if (!isRecord(value)) return false;
	return value['state'] === 'missing' || value['state'] === 'hidden' || (value['state'] === 'set' && isChoice(value));
}

const PAUSES: readonly unknown[] = ['channel-gone', 'missing-access', 'missing-permissions'];

function isSubscription(value: unknown): value is NewsSubscription | null {
	if (value === null) return true;
	if (!isRecord(value)) return false;
	const role = value['mentionRole'];
	return (
		isChannel(value['channel']) &&
		(role === null ||
			(isRecord(role) &&
				typeof role['id'] === 'string' &&
				(role['name'] === null || typeof role['name'] === 'string'))) &&
		typeof value['botCanPing'] === 'boolean' &&
		(value['paused'] === null || PAUSES.includes(value['paused']))
	);
}

export function isLodestoneSection(body: unknown): body is LodestoneSection {
	return (
		isRecord(body) &&
		typeof body['canEdit'] === 'boolean' &&
		typeof body['locale'] === 'string' &&
		Array.isArray(body['locales']) &&
		body['locales'].every((locale: unknown) => typeof locale === 'string') &&
		typeof body['moderatorsSee'] === 'boolean' &&
		Array.isArray(body['categories']) &&
		body['categories'].every(
			(entry: unknown) =>
				isRecord(entry) &&
				(CATEGORIES as readonly unknown[]).includes(entry['category']) &&
				isSubscription(entry['subscription']),
		) &&
		Array.isArray(body['channels']) &&
		body['channels'].every(isChoice) &&
		Array.isArray(body['roles']) &&
		body['roles'].every(
			(role: unknown) =>
				isRecord(role) &&
				typeof role['id'] === 'string' &&
				typeof role['name'] === 'string' &&
				typeof role['mentionable'] === 'boolean',
		)
	);
}
