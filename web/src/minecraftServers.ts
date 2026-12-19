import { askBot, isRecord, type BotAnswer } from './api.ts';
import { plural } from './reminders.ts';

/**
 * A Minecraft server's state as its helper last reported it (decision 0015).
 * `up` is null while the helper can't tell yet; `chat` is whether messages
 * from Discord reach the game (decision 0018), null when the helper can't
 * tell or is older than that.
 */
export interface ServerState {
	up: boolean | null;
	players: string[];
	chat: boolean | null;
}

/** `name` is null for a channel the bot can't see. */
export interface Channel {
	id: string;
	name: string | null;
}

export interface Bridge {
	id: string;
	serverName: string;
	chat: Channel;
	alerts: Channel;
	/** The relay was announced in the chat channel, so its chat goes into the game (decision 0006). */
	announced: boolean;
	/** Null while no helper is connected, or one hasn't reported yet. */
	state: ServerState | null;
}

/** `GET /api/servers/<id>/minecraft` (decision 0038, P5), an admin's to see. */
export interface MinecraftServers {
	bridges: Bridge[];
	/** Per server. */
	max: number;
	/** The server's admin roles it still has, besides its owner and Administrators. */
	adminRoles: { id: string; name: string }[];
}

// As the bot makes them (src/minecraft/bridge/seal.ts): each goes into a link's
// path, so nothing else, a `../` included, can point it elsewhere on the site.
export const BRIDGE_ID = /^[A-Za-z0-9_-]{22}$/;

const isNameOrNull = (value: unknown) => typeof value === 'string' || value === null;

function isChannel(value: unknown): value is Channel {
	return isRecord(value) && typeof value['id'] === 'string' && isNameOrNull(value['name']);
}

function isState(value: unknown): value is ServerState {
	if (!isRecord(value)) return false;
	const { up, players, chat } = value;
	return (
		(typeof up === 'boolean' || up === null) &&
		Array.isArray(players) &&
		players.every((player) => typeof player === 'string') &&
		(typeof chat === 'boolean' || chat === null)
	);
}

function isBridge(value: unknown): value is Bridge {
	return (
		isRecord(value) &&
		typeof value['id'] === 'string' &&
		BRIDGE_ID.test(value['id']) &&
		typeof value['serverName'] === 'string' &&
		isChannel(value['chat']) &&
		isChannel(value['alerts']) &&
		typeof value['announced'] === 'boolean' &&
		(value['state'] === null || isState(value['state']))
	);
}

function isMinecraftServers(body: unknown): body is MinecraftServers {
	if (!isRecord(body)) return false;
	const { bridges, max, adminRoles } = body;
	return (
		typeof max === 'number' &&
		Array.isArray(bridges) &&
		bridges.every(isBridge) &&
		Array.isArray(adminRoles) &&
		adminRoles.every((role) => isRecord(role) && typeof role['id'] === 'string' && typeof role['name'] === 'string')
	);
}

export function loadMinecraftServers(
	guildId: string,
	fetchFn: typeof fetch = fetch,
): Promise<BotAnswer<MinecraftServers>> {
	return askBot(fetchFn, `/api/servers/${guildId}/minecraft`, { cache: 'no-store' }, isMinecraftServers);
}

export function channelText(channel: Channel): string {
	return channel.name === null ? `a channel the bot can't see (ID ${channel.id})` : `#${channel.name}`;
}

// No time beside it: the helper reports on each change, a join included, so
// when the last report came isn't when the server went up or down.
export function stateText(state: ServerState | null): string {
	if (state === null) {
		return "Its state is unknown: its helper isn't connected, has only just connected, or is an older version that doesn't report it (update it to see it here).";
	}
	if (state.up === null) return "Its helper is connected but hasn't seen the server start or stop yet.";
	if (!state.up) return 'The server is down.';
	const on =
		state.players.length === 0
			? 'The server is up, with nobody on.'
			: `The server is up, with ${plural(state.players.length, 'player')} on: ${state.players.join(', ')}.`;
	// Its owner has the details, in the alerts channel (decision 0018).
	return state.chat === false
		? `${on} Messages from Discord aren't reaching the game: its alerts channel says why.`
		: on;
}

// A role deleted while the bot was down stays in the settings until the next
// save (settings/events/roleDelete.ts), grants nothing meanwhile, and the bot
// leaves it out of its answer.
export function managersText(adminRoles: { name: string }[]): string {
	const who =
		adminRoles.length === 0 ? '' : `, and members with ${adminRoles.map((role) => `@${role.name}`).join(', ')}`;
	return `The server's admins manage them: its owner, Administrators${who}.`;
}
