import { ApplicationCommandPermissionType, PermissionFlagsBits } from 'discord.js';

export type CommandTier = 'admin' | 'moderator';

/**
 * The admin commands and the tier each is for (decision 0025). They keep
 * Discord's Manage Server default, which a server widens in Server Settings →
 * Integrations; the settings page shows which of the tier's roles can't use
 * them yet. `/collectionadmin`'s catalog is the admins' by the bot's own check
 * (D2a-4a), but Discord's gate is per command, so it's listed by its wider tier.
 */
export const ADMIN_COMMANDS: readonly { name: string; tier: CommandTier }[] = [
	{ name: 'reminder', tier: 'admin' },
	{ name: 'recruit', tier: 'moderator' },
	{ name: 'collectionadmin', tier: 'moderator' },
];

/** One entry set in Integrations, as Discord sends it. */
export interface CommandPermission {
	/** A role's, a member's or a channel's id; the server's id for @everyone, the server's id minus one for All Channels. */
	id: string;
	type: number;
	permission: boolean;
}

export interface RegisteredCommand {
	id: string;
	name: string;
	/** What a member needs without an entry deciding for them; null for everyone. */
	defaultMemberPermissions: bigint | null;
}

/** A server's command permissions as Discord has them, read with the bot's token. */
export interface CommandOverrides {
	applicationId: string;
	/** The name the bot is listed under in Integrations. */
	botName: string;
	commands: RegisteredCommand[];
	/** By command id, and by the application's id for those set for the bot as a whole. */
	permissions: ReadonlyMap<string, readonly CommandPermission[]>;
}

export interface AccessRole {
	id: string;
	name: string;
	permissions: bigint;
}

/**
 * `denied`: an entry in Integrations says no. `not-allowed`: no entry lets it
 * in, and it lacks the command's default permission (Manage Server).
 */
export type BlockedReason = 'denied' | 'not-allowed';

export interface CommandAccess {
	name: string;
	tier: CommandTier;
	/** False if Discord doesn't have the command (not yet registered on this bot). */
	registered: boolean;
	/** The tier's roles whose holders can't use it by that role, in the order given. */
	blocked: { id: string; name: string; reason: BlockedReason }[];
	/** Integrations turns it off in some channels; judged for the server, not channel by channel. */
	limitedToChannels: boolean;
}

const isRoleEntry = (entry: CommandPermission) => entry.type === ApplicationCommandPermissionType.Role;
const isChannelEntry = (entry: CommandPermission) => entry.type === ApplicationCommandPermissionType.Channel;

/**
 * Whether a member holding this role (and @everyone) may use a command, by
 * Discord's flowchart for command permissions (discord-api-docs'
 * images/new-permissions-flowchart.svg; the docs' own text doesn't say how
 * the levels combine). Administrators always may. The command's own entries
 * decide outright: the role's, else @everyone's. Else the entries for the bot
 * as a whole: a no refuses, but a yes only goes on to the default permission,
 * so allowing a role for the whole bot doesn't get it past Manage Server.
 * Last, the default: null lets everyone in, 0 no one.
 */
export function roleMayUse(
	role: { id: string; permissions: bigint },
	everyonePermissions: bigint,
	guildId: string,
	command: { own: readonly CommandPermission[]; app: readonly CommandPermission[]; default: bigint | null },
): true | BlockedReason {
	const permissions = role.permissions | everyonePermissions;
	if ((permissions & PermissionFlagsBits.Administrator) !== 0n) return true;
	const entryFor = (entries: readonly CommandPermission[], id: string) =>
		entries.find((entry) => isRoleEntry(entry) && entry.id === id);
	const own = entryFor(command.own, role.id) ?? entryFor(command.own, guildId);
	if (own) return own.permission ? true : 'denied';
	const app = entryFor(command.app, role.id) ?? entryFor(command.app, guildId);
	if (app && !app.permission) return 'denied';
	if (command.default === null) return true;
	if (command.default === 0n) return 'not-allowed';
	return (permissions & command.default) === command.default ? true : 'not-allowed';
}

/**
 * Whether a channel entry turns the command off anywhere, in the flowchart's
 * order for a channel: the command's entry for it, the command's All
 * Channels (the server's id minus one), then the bot's for it, the bot's All
 * Channels. So once the command has an All Channels entry, the bot's channel
 * entries are never reached.
 */
function limitedToChannels(
	guildId: string,
	own: readonly CommandPermission[],
	app: readonly CommandPermission[],
): boolean {
	// Discord's ids are digits; anything else has no All Channels entry to find.
	const allChannels = /^\d+$/.test(guildId) ? String(BigInt(guildId) - 1n) : null;
	const ownChannels = own.filter(isChannelEntry);
	if (ownChannels.some((entry) => !entry.permission)) return true;
	if (ownChannels.some((entry) => entry.id === allChannels)) return false;
	const setByCommand = new Set(ownChannels.map((entry) => entry.id));
	return app.some((entry) => isChannelEntry(entry) && !setByCommand.has(entry.id) && !entry.permission);
}

/**
 * For each admin command, which of its tier's roles can't use it in Discord:
 * the admin roles for an admin command, the admin and moderator roles for a
 * moderators' one (decision 0025). Judged per role at the server level; a
 * member with several roles may still get in by another.
 */
export function commandAccessIn(
	guildId: string,
	overrides: CommandOverrides,
	everyonePermissions: bigint,
	roles: { admin: AccessRole[]; moderator: AccessRole[] },
): CommandAccess[] {
	const app = overrides.permissions.get(overrides.applicationId) ?? [];
	return ADMIN_COMMANDS.map(({ name, tier }) => {
		const command = overrides.commands.find((registered) => registered.name === name);
		if (!command) return { name, tier, registered: false, blocked: [], limitedToChannels: false };
		const own = overrides.permissions.get(command.id) ?? [];
		const tierRoles = tier === 'admin' ? roles.admin : [...roles.admin, ...roles.moderator];
		const blocked = tierRoles.flatMap((role) => {
			const verdict = roleMayUse(role, everyonePermissions, guildId, {
				own,
				app,
				default: command.defaultMemberPermissions,
			});
			return verdict === true ? [] : [{ id: role.id, name: role.name, reason: verdict }];
		});
		return { name, tier, registered: true, blocked, limitedToChannels: limitedToChannels(guildId, own, app) };
	});
}

/** What the reader uses of the client; discord.js's Client fits it. */
export interface CommandAccessClient {
	user: { username: string } | null;
	application: {
		id: string;
		commands: {
			fetch(): Promise<
				ReadonlyMap<string, { id: string; name: string; defaultMemberPermissions: { bitfield: bigint } | null }>
			>;
			permissions: {
				fetch(options: { guild: string }): Promise<ReadonlyMap<string, readonly CommandPermission[]>>;
			};
		};
	} | null;
}

export type CommandOverridesReader = (guildId: string) => Promise<CommandOverrides | null>;

/**
 * Reads a server's command permissions with the bot's own token, which
 * Discord answers though it refuses the bot any change (decision 0025's
 * probes). Two REST calls, the bot's global commands and the server's
 * entries, asked only when an admin opens the settings page; a read took up
 * to 2.6 s on the dev bot. Null, logged, if either fails or the client isn't
 * ready: the page then gives the step in Integrations alone.
 */
export function commandOverridesReader(client: CommandAccessClient): CommandOverridesReader {
	return async (guildId) => {
		const { application, user } = client;
		if (!application || !user) return null;
		try {
			const [commands, permissions] = await Promise.all([
				application.commands.fetch(),
				application.commands.permissions.fetch({ guild: guildId }),
			]);
			return {
				applicationId: application.id,
				botName: user.username,
				commands: [...commands.values()].map(({ id, name, defaultMemberPermissions }) => ({
					id,
					name,
					defaultMemberPermissions: defaultMemberPermissions?.bitfield ?? null,
				})),
				permissions,
			};
		} catch (error) {
			console.error(`Dashboard: couldn't read the command permissions in ${guildId}:`, error);
			return null;
		}
	};
}
