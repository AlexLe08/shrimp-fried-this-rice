import { PermissionFlagsBits } from 'discord.js';
import { isNoLongerMember } from '../core/discord.ts';
import type { UsersClient } from '../core/usernames.ts';
import { tiersOf } from '../settings/tiers.ts';
import type { PostChannelCandidate } from '../core/postChannels.ts';
import { getUsernameSettings, type UsernameSettings } from '../collections/storage.ts';

/** What the dashboard uses of a member; discord.js's GuildMember fits it. */
export interface DashboardMember {
	id: string;
	/**
	 * `highest`: their highest role, which a role must be below for them to give
	 * it (Discord's hierarchy). Optional for fakes; discord.js always has it, and
	 * without it they manage no role (automationsApi.ts).
	 */
	roles: { cache: { has(roleId: string): boolean }; highest?: { id: string; position: number } };
	permissions: { has(permission: bigint): boolean };
	isCommunicationDisabled(): boolean;
	/** Their picture in this server, then their own, then Discord's default (cdn.discordapp.com). */
	displayAvatarURL(options: { size: number }): string;
}

/** What the dashboard uses of a server; discord.js's Guild fits it. */
export interface DashboardGuild {
	id: string;
	name: string;
	ownerId: string;
	members: {
		fetch(options: { user: string; force: boolean; cache: boolean }): Promise<DashboardMember>;
		/** Many members by ID over the gateway, for their names (core/memberNames.ts). */
		fetch(options: { user: string[]; time: number }): Promise<ReadonlyMap<string, CachedMember>>;
		/**
		 * Members the bot has met (their messages, their commands) or asked
		 * Discord to name (core/memberNames.ts, which adds every member it
		 * fetches), emptied on a restart. A member who leaves is dropped
		 * (the Server Members intent, decision 0027), but not one who left
		 * while the gateway was disconnected (a new session, not a resumed one), so it names a member here
		 * without saying whether they still are one.
		 */
		cache: { get(id: string): CachedMember | undefined };
		/**
		 * The bot itself; null before discord.js has it. Its highest role and
		 * server-wide permissions say which roles it can give
		 * (automationsApi.ts); optional for fakes, which then can give none.
		 */
		me?: {
			id?: string;
			roles?: { highest?: { id: string; position: number } };
			permissions?: { has(permission: bigint): boolean };
		} | null;
	};
	/** Kept current by the Guilds intent, so reading a channel's name, or the bot's permissions there, asks Discord nothing. */
	channels: {
		cache: {
			get(id: string): PostChannelCandidate | undefined;
			values(): Iterable<PostChannelCandidate>;
		};
	};
	/** Kept current by the Guilds intent too. */
	roles: { cache: { get(id: string): DashboardRole | undefined; values(): Iterable<DashboardRole> } };
}

/** What the dashboard shows of a member it names; discord.js's GuildMember fits it. */
export interface CachedMember {
	/** Their server nickname, then their display name. */
	displayName: string;
	user: { username: string };
}

/** What the dashboard uses of a role; discord.js's Role fits it. */
export interface DashboardRole {
	id: string;
	name: string;
	/** Held by an integration (a bot's own role, a booster role): it can't be given to members. */
	managed: boolean;
	position: number;
	/** "Allow anyone to @mention this role", for whether a ping reaches it (ffxiv/recruit/followUpSettings.ts). */
	mentionable: boolean;
	/** For whether its holders pass a command's default permission (settings/commandAccess.ts). */
	permissions: { bitfield: bigint };
}

/** What the dashboard uses of the client; discord.js's Client fits it. */
export interface DashboardClient {
	guilds: { cache: { get(id: string): DashboardGuild | undefined; values(): Iterable<DashboardGuild> } };
	/** Any account by ID, for an "Unknown member"'s username (core/usernames.ts); without it, none are asked. */
	users?: UsersClient['users'];
}

export interface ManagedServer {
	id: string;
	name: string;
}

/** What a member may do in a server, from one fetch of them. */
export interface ServerRights extends ManagedServer {
	/**
	 * The server's owner, Administrator, Manage Server if the server counts it,
	 * or an admin role, none in timeout: its settings, reminders and Minecraft
	 * bridges among them (decision 0025).
	 */
	admin: boolean;
	/** An admin, or a moderator role, not in timeout: features' actions on other members (decision 0025). */
	moderator: boolean;
	/** The owner or Administrator, not in timeout: who may change the admin roles (decision 0025). */
	changeAdmins: boolean;
	/** The server's owner, not in timeout: their own settings, such as who sees usernames (decision 0021). */
	owner: boolean;
	/**
	 * The server's owner, a role they chose, or Manage Server if they allow
	 * it, not in timeout: members' usernames on the collections page
	 * (decision 0021).
	 */
	seeUsernames: boolean;
	/** In timeout: no right above, and no changes Discord's commands would refuse them, such as ticking a collection. */
	inTimeout: boolean;
	/** Their picture there, for My Minecraft accounts' preview of `discord`; from the same fetch, so no extra call. */
	avatarUrl: string;
}

export interface ServerAccess {
	/** The server, if the bot is in it and the user is an admin there. */
	serverUserManages(guildId: string, userId: string): Promise<ManagedServer | null>;
	/** Every server the bot is in where the user is an admin, by name. */
	serversUserManages(userId: string): Promise<ManagedServer[]>;
	/**
	 * The user's rights in a server, if the bot is in it and they're a member.
	 * `fresh` asks Discord even within the cache's 30 s, for a change
	 * (decision 0012), and keeps the new answer.
	 */
	rightsIn(guildId: string, userId: string, options?: { fresh?: boolean }): Promise<ServerRights | null>;
	/**
	 * Every server the bot is in where the user is an admin, by name,
	 * and those where they're only a member that `memberPagesIn` picks (one
	 * with a Minecraft server, for My Minecraft accounts).
	 */
	serversWithRights(userId: string, memberPagesIn?: (guildId: string) => boolean): Promise<ServerRights[]>;
}

// How long an answer is reused. Each one costs a Discord call through the
// request queue reminders and command replies share, so reloading a page
// mustn't make one every time; a permission lost takes this long to apply.
export const ACCESS_CACHE_MS = 30_000;

// Shown at 64 px; 128 covers high-DPI screens, as the helper's skin pictures do.
const AVATAR_PREVIEW_SIZE = 128;

// Besides the owner, who always does (decision 0021).
function seesUsernamesBy(settings: UsernameSettings, manageServer: boolean, member: DashboardMember): boolean {
	return (settings.manageServer && manageServer) || settings.roleIds.some((roleId) => member.roles.cache.has(roleId));
}

/**
 * A member's rights in a server: its tiers (settings/tiers.ts, decision 0025)
 * and the owner's own settings. A member in timeout is refused, as Discord
 * refuses them commands too, though discord.js's permissions ignore it.
 * Asked of Discord, not taken from the
 * cache: the bot hears of role changes (decision 0027), but not those made
 * while the gateway was disconnected (a new session, not a resumed one), so a cached member
 * could keep a permission they've lost. Anything else, an error included, is no: the guard answers the same
 * 404 for all of them, so a manager sees "Not found" during a Discord outage
 * rather than a page that would say the bot is in that server. The same
 * fetch carries the member's roles and permissions, so every right is from it.
 */
async function askDiscord(guild: DashboardGuild, userId: string): Promise<ServerRights | null> {
	try {
		const member = await guild.members.fetch({ user: userId, force: true, cache: false });
		const inTimeout = member.isCommunicationDisabled();
		// Still decision 0021's to count for usernames, whatever the server's admins are.
		const manageServer = member.permissions.has(PermissionFlagsBits.ManageGuild) && !inTimeout;
		const owner = member.id === guild.ownerId && !inTimeout;
		return {
			id: guild.id,
			name: guild.name,
			...tiersOf(guild, member),
			owner,
			seeUsernames: owner || (!inTimeout && seesUsernamesBy(getUsernameSettings(guild.id), manageServer, member)),
			inTimeout,
			avatarUrl: member.displayAvatarURL({ size: AVATAR_PREVIEW_SIZE }),
		};
	} catch (error) {
		if (!isNoLongerMember(error)) {
			console.error(`Dashboard: couldn't check ${userId}'s permissions in ${guild.id}:`, error);
		}
		return null;
	}
}

export function serverAccess(client: DashboardClient, now: () => number = Date.now): ServerAccess {
	// Promises, so a check already under way is shared rather than repeated.
	const answers = new Map<string, { expiresAt: number; answer: Promise<ServerRights | null> }>();

	function check(guild: DashboardGuild, userId: string, fresh = false): Promise<ServerRights | null> {
		const time = now();
		const key = `${guild.id}:${userId}`;
		const cached = answers.get(key);
		if (cached && cached.expiresAt > time && !fresh) return cached.answer;
		for (const [oldKey, old] of answers) if (old.expiresAt <= time) answers.delete(oldKey);
		const answer = askDiscord(guild, userId);
		answers.set(key, { expiresAt: time + ACCESS_CACHE_MS, answer });
		return answer;
	}

	async function rightsIn(
		guildId: string,
		userId: string,
		options?: { fresh?: boolean },
	): Promise<ServerRights | null> {
		// A server the bot isn't in answers at once, without asking Discord; the
		// timing shows only whether the bot is in a server with that id.
		const guild = client.guilds.cache.get(guildId);
		return guild ? check(guild, userId, options?.fresh) : null;
	}

	async function everyServer(userId: string, keep: (rights: ServerRights) => boolean): Promise<ServerRights[]> {
		const checks = [...client.guilds.cache.values()].map((guild) => check(guild, userId));
		const servers = (await Promise.all(checks)).filter(
			(rights): rights is ServerRights => rights !== null && keep(rights),
		);
		return servers.sort((a, b) => a.name.localeCompare(b.name));
	}

	const managed = ({ id, name }: ServerRights): ManagedServer => ({ id, name });

	return {
		async serverUserManages(guildId, userId) {
			const rights = await rightsIn(guildId, userId);
			return rights?.admin ? managed(rights) : null;
		},
		async serversUserManages(userId) {
			return (await everyServer(userId, (rights) => rights.admin)).map(managed);
		},
		rightsIn,
		serversWithRights(userId, memberPagesIn = () => false) {
			return everyServer(userId, (rights) => rights.admin || memberPagesIn(rights.id));
		},
	};
}
