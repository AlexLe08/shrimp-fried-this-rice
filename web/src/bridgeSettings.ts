import { askBot, isRecord, postJson, type BotAnswer, type RequestProblem } from './api.ts';

/** The kinds of post besides chat a bridge can turn off, in the order offered (src/minecraft/bridge/settings.ts). */
export const POST_KINDS = ['status', 'joins', 'leaves', 'deaths', 'named-deaths', 'advancements', 'say', 'me'] as const;
export type PostKind = (typeof POST_KINDS)[number];

/** What the bot does with chat posted while it can't reach the game (decision 0017). */
export interface DownMark {
	reactions: boolean;
	notice: boolean;
	noticeGapMinutes: number;
	emoji: string;
}

export interface BridgeSettingsValues {
	serverName: string;
	prefix: string;
	colour: string;
	/** '' leaves it to the helper's config. */
	defaultPicture: string;
	hiddenPosts: PostKind[];
	down: DownMark;
}

export type MarkPermission = 'ReadMessageHistory' | 'AddReactions';

/** `GET /api/servers/<id>/minecraft/bridges/<bridgeId>` (decision 0038, P7), an admin's to see. */
export interface BridgeSettings {
	id: string;
	settings: BridgeSettingsValues;
	/** The bounds on the time between two "can't reach the game" posts. */
	gapMinutes: { min: number; max: number };
	/** What the bot lacks in the chat channel to react while chat can't reach the game (decision 0015). */
	missingToMark: MarkPermission[];
	/** Discord refused the saved emoji as unknown, so ⛔ stands in (decision 0017). */
	markEmojiUnknown: boolean;
}

/** A field the bot refused, by the helper's own rules (src/minecraft/bridgeSettings.ts). */
export type SettingsField =
	'serverName' | 'prefix' | 'colour' | 'defaultPicture' | 'downNoticeGapMinutes' | 'downEmoji';

const SETTINGS_FIELDS: readonly SettingsField[] = [
	'serverName',
	'prefix',
	'colour',
	'defaultPicture',
	'downNoticeGapMinutes',
	'downEmoji',
];

/** What the form holds: the gap as typed, which the bot checks. */
export type SettingsForm = Omit<BridgeSettingsValues, 'down'> & {
	down: Omit<DownMark, 'noticeGapMinutes'> & { noticeGapMinutes: string };
};

export type SaveAnswer =
	| { ok: true; bridge: BridgeSettings }
	| { ok: false; refused: SettingsField[] }
	| { ok: false; problem: RequestProblem };

export function bridgeSettingsUrl(guildId: string, bridgeId: string): string {
	return `/api/servers/${guildId}/minecraft/bridges/${bridgeId}`;
}

const isPostKind = (value: unknown): value is PostKind => POST_KINDS.includes(value as PostKind);
const isMarkPermission = (value: unknown): value is MarkPermission =>
	value === 'ReadMessageHistory' || value === 'AddReactions';

function isDownMark(value: unknown): value is DownMark {
	return (
		isRecord(value) &&
		typeof value['reactions'] === 'boolean' &&
		typeof value['notice'] === 'boolean' &&
		typeof value['noticeGapMinutes'] === 'number' &&
		typeof value['emoji'] === 'string'
	);
}

function isValues(value: unknown): value is BridgeSettingsValues {
	if (!isRecord(value)) return false;
	const { serverName, prefix, colour, defaultPicture, hiddenPosts, down } = value;
	return (
		typeof serverName === 'string' &&
		typeof prefix === 'string' &&
		typeof colour === 'string' &&
		typeof defaultPicture === 'string' &&
		Array.isArray(hiddenPosts) &&
		hiddenPosts.every(isPostKind) &&
		isDownMark(down)
	);
}

function isBridgeSettings(value: unknown): value is BridgeSettings {
	if (!isRecord(value)) return false;
	const { id, settings, gapMinutes, missingToMark, markEmojiUnknown } = value;
	return (
		typeof id === 'string' &&
		isValues(settings) &&
		isRecord(gapMinutes) &&
		typeof gapMinutes['min'] === 'number' &&
		typeof gapMinutes['max'] === 'number' &&
		Array.isArray(missingToMark) &&
		missingToMark.every(isMarkPermission) &&
		typeof markEmojiUnknown === 'boolean'
	);
}

export async function loadBridgeSettings(
	guildId: string,
	bridgeId: string,
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<BridgeSettings>> {
	return askBot(fetchFn, bridgeSettingsUrl(guildId, bridgeId), { cache: 'no-store' }, isBridgeSettings);
}

/** Saves the whole form; the bot answers the bridge's settings afresh, or every field it refused. */
export async function saveBridgeSettings(
	guildId: string,
	bridgeId: string,
	form: SettingsForm,
	fetchFn: typeof fetch = fetch,
): Promise<SaveAnswer> {
	const answer = await askBot(
		fetchFn,
		`${bridgeSettingsUrl(guildId, bridgeId)}/settings`,
		postJson({
			serverName: form.serverName,
			prefix: form.prefix,
			colour: form.colour,
			defaultPicture: form.defaultPicture,
			hiddenPosts: form.hiddenPosts,
			down: form.down,
		}),
		isBridgeSettings,
		(status, body) => {
			const { error, refused } = body;
			if (status !== 400 || error !== 'refused' || !Array.isArray(refused)) return undefined;
			const fields = refused.filter((field): field is SettingsField => SETTINGS_FIELDS.includes(field));
			return fields.length > 0 ? { refused: fields } : undefined;
		},
	);
	if (answer.ok) return { ok: true, bridge: answer.value };
	return typeof answer.problem === 'object' ? { ok: false, ...answer.problem } : { ok: false, problem: answer.problem };
}

/** The form as the saved settings fill it. */
export function formOf(settings: BridgeSettingsValues): SettingsForm {
	return { ...settings, down: { ...settings.down, noticeGapMinutes: String(settings.down.noticeGapMinutes) } };
}

export const POST_LABELS: Record<PostKind, string> = {
	status: "The server starting and stopping (off, nothing says that chat from Discord waits while it's down)",
	joins: 'Players joining',
	leaves: 'Players leaving',
	deaths: "Players' deaths",
	'named-deaths': 'Deaths of mobs with a name (pets, name-tagged mobs)',
	advancements: 'Advancements, challenges and goals',
	say: 'Announcements made with /say',
	me: 'Actions with /me',
};

export const PICTURE_CHOICES: readonly (readonly [string, string])[] = [
	['', "As the helper's config says (a generated picture if it says nothing)"],
	['generated', 'A generated picture, the same one for a player each time'],
	['skin', "The player's skin's face (a generated picture on an offline-mode server)"],
	['none', "None: the webhook's own picture"],
];

/** Why a field was refused, as the bot's own page said it. */
export function refusedText(field: SettingsField, gapMinutes: BridgeSettings['gapMinutes']): string {
	switch (field) {
		case 'serverName':
			return 'The name must be 1 to 80 characters, without "clyde" or "discord" (Discord refuses those in a webhook\'s name).';
		case 'prefix':
			return 'The prefix must be 1 to 24 characters: letters A to Z, digits, spaces and [ ] ( ) { } - . : | * # ! ~, starting with one of those symbols, and not [Not Secure].';
		case 'colour':
			return 'The colour must be a hex colour, like #5865F2, or one of Minecraft’s colour names, like gold or dark_aqua (with an underscore).';
		case 'defaultPicture':
			return 'Pick a picture from the list.';
		case 'downNoticeGapMinutes':
			return `The time between two "server is down" posts must be a whole number of minutes, from ${gapMinutes.min} to ${gapMinutes.max} (a day).`;
		case 'downEmoji':
			return "The reaction must be one standard emoji, like ⛔ or 🚫 (not a server's own emoji).";
	}
}

const MARK_PERMISSION_NAMES: Record<MarkPermission, string> = {
	ReadMessageHistory: 'Read Message History',
	AddReactions: 'Add Reactions',
};

/** What to grant the bot so it can react `emoji`, as the bot's own page said it. */
export function missingText(missing: MarkPermission[], emoji: string): string {
	const names = missing.map((name) => MARK_PERMISSION_NAMES[name]).join(' and ');
	return `The bot needs ${names} in its chat channel to react ${emoji} to messages posted there while they can't reach the game (the server is down, its helper can't put them in, or its helper isn't connected). Allow ${missing.length === 1 ? 'it' : 'them'} for the bot in the channel's permissions. If the bot was already refused there, the ${emoji} comes back within 10 minutes.`;
}

export function problemText(problem: RequestProblem): string {
	switch (problem) {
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
