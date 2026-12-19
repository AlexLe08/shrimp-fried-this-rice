import { askBot, isRecord, postJson, type BotAnswer, type RequestProblem } from './api.ts';
import { bridgeSettingsUrl } from './bridgeSettings.ts';

/**
 * The member a player is linked to, as Discord named them: `left` once it said
 * they aren't in the server, with their username once it's known (asked by ID,
 * a few a minute); null while it hasn't named them yet (it names a hundred at
 * a time, and few a minute, so soon after the bot restarts).
 */
export type LinkMember = { displayName: string; username: string } | { left: true; username: string | null } | null;

export interface PlayerLink {
	name: string;
	member: LinkMember;
	linkedAt: number;
}

export interface PlayerPicture {
	name: string;
	/** As the helper names it: 'generated', 'generated:<n>', 'skin' or 'none'. */
	picture: string;
}

/** `GET /api/servers/<id>/minecraft/bridges/<bridgeId>/players` (decision 0038, P8), an admin's to see. */
export interface BridgePlayers {
	id: string;
	serverName: string;
	pictures: PlayerPicture[];
	maxPictures: number;
	/** How many generated pictures the helper has, numbered from 0. */
	generatedPictures: number;
	links: PlayerLink[];
}

/** Why a player's picture wasn't saved: a field the helper would refuse, or the server has the most. */
export type PictureRefusal = 'name' | 'picture' | 'limit';
const PICTURE_REFUSALS: readonly PictureRefusal[] = ['name', 'picture', 'limit'];

export type PictureAnswer =
	| { ok: true; players: BridgePlayers }
	| { ok: false; refused: PictureRefusal[] }
	| { ok: false; problem: RequestProblem };

const playersUrl = (guildId: string, bridgeId: string) => `${bridgeSettingsUrl(guildId, bridgeId)}/players`;

function isMember(value: unknown): value is LinkMember {
	if (value === null) return true;
	if (!isRecord(value)) return false;
	if (value['left'] === true) return value['username'] === null || typeof value['username'] === 'string';
	return typeof value['displayName'] === 'string' && typeof value['username'] === 'string';
}

function isPlayers(value: unknown): value is BridgePlayers {
	if (!isRecord(value)) return false;
	const { id, serverName, pictures, maxPictures, generatedPictures, links } = value;
	return (
		typeof id === 'string' &&
		typeof serverName === 'string' &&
		typeof maxPictures === 'number' &&
		typeof generatedPictures === 'number' &&
		Array.isArray(pictures) &&
		pictures.every(
			(picture) => isRecord(picture) && typeof picture['name'] === 'string' && typeof picture['picture'] === 'string',
		) &&
		Array.isArray(links) &&
		links.every(
			(link) =>
				isRecord(link) &&
				typeof link['name'] === 'string' &&
				typeof link['linkedAt'] === 'number' &&
				isMember(link['member']),
		)
	);
}

export function loadPlayers(
	guildId: string,
	bridgeId: string,
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<BridgePlayers>> {
	return askBot(fetchFn, playersUrl(guildId, bridgeId), { cache: 'no-store' }, isPlayers);
}

/** Sets a player's picture, or removes it with an empty one; the bot answers the players afresh, or every field it refused. */
export async function setPicture(
	guildId: string,
	bridgeId: string,
	change: PlayerPicture,
	fetchFn: typeof fetch = fetch,
): Promise<PictureAnswer> {
	const answer = await askBot(
		fetchFn,
		`${bridgeSettingsUrl(guildId, bridgeId)}/pictures`,
		postJson(change),
		isPlayers,
		(status, body) => {
			const { error, refused } = body;
			if (status !== 400 || error !== 'refused' || !Array.isArray(refused)) return undefined;
			const fields = refused.filter((field): field is PictureRefusal => PICTURE_REFUSALS.includes(field));
			return fields.length > 0 ? { refused: fields } : undefined;
		},
	);
	if (answer.ok) return { ok: true, players: answer.value };
	return typeof answer.problem === 'object' ? { ok: false, ...answer.problem } : { ok: false, problem: answer.problem };
}

/** Removes any member's link to a player, by the player's name; the bot answers the players afresh. */
export function removeLink(
	guildId: string,
	bridgeId: string,
	name: string,
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<BridgePlayers>> {
	return askBot(fetchFn, `${bridgeSettingsUrl(guildId, bridgeId)}/links/remove`, postJson({ name }), isPlayers);
}

/** The pictures a player may be given, in the order offered, the generated ones by number as the helper names them. */
export function pictureChoices(generatedPictures: number): (readonly [string, string])[] {
	return [
		['generated', 'A generated picture, picked by their name'],
		...Array.from({ length: generatedPictures }, (_, i) => [`generated:${i}`, `Generated picture ${i + 1}`] as const),
		['skin', "Their skin's face (a generated picture on an offline-mode server)"],
		['none', "None: the webhook's own picture"],
	];
}

/** Why a player's picture was refused, as the bot's own page said it. */
export function pictureRefusedText(refusal: PictureRefusal, maxPictures: number): string {
	switch (refusal) {
		case 'name':
			return 'A player’s name is 1 to 16 letters A to Z, digits or underscores, as in Minecraft.';
		case 'picture':
			return 'Pick a picture from the list.';
		case 'limit':
			return `A Minecraft server can have pictures for at most ${maxPictures} players. Remove one to add another.`;
	}
}

/** Who a link's member is, for the table. */
export function memberText(member: LinkMember): string {
	if (member === null) return 'Not named by Discord yet: reload in a minute';
	if ('left' in member) {
		return member.username === null
			? 'Has left the Discord server'
			: `@${member.username}, who has left the Discord server`;
	}
	return `${member.displayName} (@${member.username})`;
}
