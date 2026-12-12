import { vi } from 'vitest';
import { ChannelType, PermissionFlagsBits, RESTJSONErrorCodes } from 'discord.js';
import type { DashboardClient, DashboardGuild } from '../../src/dashboard/access.ts';

/** Who owns a fake server, and each member's roles (by id). */
export interface FakeGuildPeople {
	ownerId?: string;
	roles?: Record<string, string[]>;
	/** The server's roles in its cache, by id: a name, or a name, whether an integration manages it, and its permissions (none if not given). */
	serverRoles?: Record<
		string,
		string | { name: string; managed?: boolean; permissions?: bigint; position?: number; mentionable?: boolean }
	>;
	/** Members in the bot's cache, by id: their display name and username. */
	cached?: Record<string, { displayName: string; username: string }>;
	/** Members' names as Discord answers a request by ID, where they differ from `cached`; else `Member <id>`. */
	names?: Record<string, { displayName: string; username: string }>;
	/** The bot's permissions in its cached channels, by channel id; without it, the bot's permissions can't be told. */
	botCan?: Record<string, bigint[]>;
	/** Members' permissions in cached channels, by user id then channel id; the owner and Administrators have every one, as in discord.js. */
	memberCan?: Record<string, Record<string, bigint[]>>;
	/** The bot's highest role's position and its server-wide permissions, for which roles it can give; without it, none. */
	bot?: { highest: number; permissions: bigint[] };
	/** Members' highest role's position, by user id, for which roles they may give; 0 if not given. */
	highest?: Record<string, number>;
	/** Cached channels' types where not a text channel, by channel id. */
	channelTypes?: Record<string, ChannelType>;
	/** What Discord answers a message sent in a cached channel with, by channel id, where it refuses it. */
	sendFails?: Record<string, Error>;
}

/**
 * A server the bot is in. `members` maps a user id to whether they're an
 * Administrator there (an admin of the dashboard's, decision 0025),
 * 'manage server' for one with Manage Server alone (an admin only if the
 * server counts it), 'timed out' for an Administrator in timeout, or an
 * error Discord answers with; anyone else isn't a member (discord.js
 * rejects with Unknown Member, as Discord answers). `channels` maps a
 * channel id to its name, for those in the bot's cache. `people` sets its
 * owner (else nobody here) and members' roles, for the admin and moderator
 * roles.
 */
export function fakeGuild(
	id: string,
	name: string,
	members: Record<string, boolean | 'manage server' | 'timed out' | Error> = {},
	channels: Record<string, string> = {},
	people: FakeGuildPeople = {},
) {
	const nameOf = (user: string) => {
		const { displayName, username } = people.names?.[user] ??
			people.cached?.[user] ?? { displayName: `Member ${user}`, username: `member-${user}` };
		return { displayName, user: { username } };
	};
	// Many by ID, as Request Guild Members answers: those not in the server are left out.
	const fetchMany = (users: string[]) =>
		new Map(users.filter((user) => members[user] !== undefined).map((user) => [user, nameOf(user)]));
	const fetchOne = async ({ user }: { user: string; force: boolean; cache: boolean }) => {
		const entry = members[user];
		if (entry === undefined)
			throw Object.assign(new Error('Unknown Member'), { code: RESTJSONErrorCodes.UnknownMember });
		if (entry instanceof Error) throw entry;
		return {
			id: user,
			roles: {
				cache: { has: (roleId: string) => people.roles?.[user]?.includes(roleId) ?? false },
				highest: { id: `highest-of-${user}`, position: people.highest?.[user] ?? 0 },
			},
			// discord.js's `has` counts Administrator as every permission.
			permissions: {
				has: (permission: bigint) =>
					entry === 'manage server' ? permission === PermissionFlagsBits.ManageGuild : entry !== false,
			},
			isCommunicationDisabled: () => entry === 'timed out',
			displayAvatarURL: ({ size }: { size: number }) =>
				`https://cdn.discordapp.com/avatars/${user}/a.webp?size=${size}`,
		};
	};
	// One mock for both of discord.js's forms, so tests count every call to Discord.
	const fetch = vi.fn((options: { user: string | string[]; force?: boolean; cache?: boolean; time?: number }) =>
		Array.isArray(options.user)
			? Promise.resolve(fetchMany(options.user))
			: fetchOne({ user: options.user, force: options.force ?? false, cache: options.cache ?? true }),
	) as ReturnType<typeof vi.fn> & DashboardGuild['members']['fetch'];
	const me = {
		id: 'bot',
		...(people.bot && {
			roles: { highest: { id: 'bot-role', position: people.bot.highest } },
			permissions: { has: (bit: bigint) => people.bot!.permissions.includes(bit) },
		}),
	};
	const channelCache = new Map(
		Object.entries(channels).map(([channelId, channelName]) => {
			const botAllowed = people.botCan?.[channelId] ?? [];
			const permissionsFor = (member: object) => {
				if (member === me) return { has: (bit: bigint) => botAllowed.includes(bit) };
				const userId = (member as { id?: string }).id;
				if (!people.memberCan || userId === undefined) return null;
				const allowed = people.memberCan[userId]?.[channelId] ?? [];
				const everything = members[userId] === true || userId === people.ownerId;
				return { has: (bit: bigint) => everything || allowed.includes(bit) };
			};
			const refusal = people.sendFails?.[channelId];
			const channel = {
				id: channelId,
				name: channelName,
				type: people.channelTypes?.[channelId] ?? ChannelType.GuildText,
				send: vi.fn<(options: { content: string; allowedMentions: { users: string[] } }) => Promise<object>>(
					async () => {
						if (refusal) throw refusal;
						return {};
					},
				),
			};
			return [channelId, people.botCan || people.memberCan ? { ...channel, permissionsFor } : channel];
		}),
	);
	// Listed in the order given, highest first, as Discord's positions go.
	const roleEntries = Object.entries(people.serverRoles ?? {});
	const roleCache = new Map(
		roleEntries.map(([roleId, role], index) => {
			const {
				name: roleName,
				managed = false,
				permissions = 0n,
				position = roleEntries.length - index,
				mentionable = false,
			} = typeof role === 'string' ? { name: role } : role;
			return [
				roleId,
				{
					id: roleId,
					name: roleName,
					managed,
					position,
					mentionable,
					permissions: { bitfield: permissions },
				},
			];
		}),
	);
	const memberCache = new Map(
		Object.entries(people.cached ?? {}).map(([userId, { displayName, username }]) => [
			userId,
			{ displayName, user: { username } },
		]),
	);
	return {
		id,
		name,
		ownerId: people.ownerId ?? 'owner-elsewhere',
		members: { fetch, cache: memberCache, ...((people.botCan || people.bot) && { me }) },
		channels: { cache: channelCache },
		roles: { cache: roleCache },
	} satisfies DashboardGuild;
}

export function fakeClient(guilds: DashboardGuild[]): DashboardClient {
	return { guilds: { cache: new Map(guilds.map((guild) => [guild.id, guild])) } };
}
