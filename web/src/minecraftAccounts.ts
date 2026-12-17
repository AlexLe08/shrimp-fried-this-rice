import { askBot, isRecord, namedErrors, postJson, type BotAnswer } from './api.ts';

/** The pictures a linked member may choose, in the order offered, as the bot takes them. */
export const LINK_PICTURES = ['discord', 'skin', 'generated', 'default'] as const;
export type LinkPicture = (typeof LINK_PICTURES)[number];

export interface AccountLink {
	bridgeId: string;
	serverName: string;
	name: string;
	linkedAt: number;
	picture: LinkPicture;
	/**
	 * What `default` gives this player: the bridge's picture for them, else its
	 * default (`none`, `skin`, `generated` or `generated:<n>`); null leaves it
	 * to the helper's config.
	 */
	serverPicture: string | null;
	/** Each choice's picture as the helper would post it; `server` is null when `default` gives none or the helper's config decides. */
	previews: { skin: string; generated: string; server: string | null };
}

/** `GET /api/servers/<id>/minecraft/accounts` (decision 0038, P4): any member's own. */
export interface Accounts {
	bridges: { id: string; serverName: string }[];
	links: AccountLink[];
	/** The member's picture in this server, the `discord` choice's preview. */
	discordPicture: string;
}

/** A link code just given: in the POST's answer alone, so the page holds it in memory. */
export interface LinkCode {
	code: string;
	player: string;
	serverName: string;
	minutes: number;
}

/** Why no code was given: a bridge not this server's, or a name Minecraft wouldn't allow. */
export type CodeRefusal = 'bridge' | 'name';
/** Why a picture wasn't saved: a choice not offered, or a link that isn't (or is no longer) theirs. */
export type PictureRefusal = 'picture' | 'link';

// Where each preview may load from, the page's policy's places
// (public/_headers) checked per field: a generated picture that pointed at
// mc-heads.net would load a skin before the member asked, so an answer with a
// preview from anywhere else is refused whole.
export const SKIN_PLACE = 'https://mc-heads.net/';
const DISCORD_PLACE = 'https://cdn.discordapp.com/';
const GENERATED_PLACE = '/pictures/generated/';
const from =
	(...places: string[]) =>
	(value: unknown): value is string =>
		typeof value === 'string' && places.some((place) => value.startsWith(place));
const isDiscordPicture = from(DISCORD_PLACE);
const isSkin = from(SKIN_PLACE);
const isGenerated = from(GENERATED_PLACE);
const isServerPreview = from(SKIN_PLACE, GENERATED_PLACE);

const isLinkPicture = (value: unknown): value is LinkPicture => LINK_PICTURES.some((picture) => picture === value);

function isLink(value: unknown): value is AccountLink {
	return (
		isRecord(value) &&
		typeof value['bridgeId'] === 'string' &&
		typeof value['serverName'] === 'string' &&
		typeof value['name'] === 'string' &&
		typeof value['linkedAt'] === 'number' &&
		isLinkPicture(value['picture']) &&
		(typeof value['serverPicture'] === 'string' || value['serverPicture'] === null) &&
		isRecord(value['previews']) &&
		isSkin(value['previews']['skin']) &&
		isGenerated(value['previews']['generated']) &&
		(isServerPreview(value['previews']['server']) || value['previews']['server'] === null)
	);
}

function isAccounts(body: unknown): body is Accounts {
	if (!isRecord(body) || !Array.isArray(body['bridges']) || !Array.isArray(body['links'])) return false;
	if (!isDiscordPicture(body['discordPicture'])) return false;
	return (
		body['bridges'].every(
			(bridge) => isRecord(bridge) && typeof bridge['id'] === 'string' && typeof bridge['serverName'] === 'string',
		) && body['links'].every(isLink)
	);
}

function isLinkCode(body: unknown): body is LinkCode {
	return (
		isRecord(body) &&
		typeof body['code'] === 'string' &&
		typeof body['player'] === 'string' &&
		typeof body['serverName'] === 'string' &&
		typeof body['minutes'] === 'number'
	);
}

const accountsUrl = (guildId: string) => `/api/servers/${guildId}/minecraft/accounts`;

export function loadAccounts(guildId: string, fetchFn: typeof fetch = fetch): Promise<BotAnswer<Accounts>> {
	return askBot(fetchFn, accountsUrl(guildId), { cache: 'no-store' }, isAccounts);
}

export function getLinkCode(
	guildId: string,
	request: { bridge: string; name: string },
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<LinkCode, CodeRefusal>> {
	return askBot(
		fetchFn,
		`${accountsUrl(guildId)}/code`,
		postJson(request),
		isLinkCode,
		namedErrors(['bridge', 'name']),
	);
}

/** Answers the page afresh, the link gone if it was theirs. */
export function unlink(
	guildId: string,
	link: { bridge: string; name: string },
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<Accounts>> {
	return askBot(fetchFn, `${accountsUrl(guildId)}/unlink`, postJson(link), isAccounts);
}

export function choosePicture(
	guildId: string,
	choice: { bridge: string; name: string; picture: LinkPicture },
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<Accounts, PictureRefusal>> {
	return askBot(
		fetchFn,
		`${accountsUrl(guildId)}/picture`,
		postJson(choice),
		isAccounts,
		namedErrors(['picture', 'link']),
	);
}
