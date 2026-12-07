import { PermissionFlagsBits } from 'discord.js';
import { getServerSettings } from './storage.ts';

/** What the tiers read of a member; discord.js's GuildMember fits it. */
export interface TierMember {
	id: string;
	roles: { cache: { has(roleId: string): boolean } };
	permissions: { has(permission: bigint): boolean };
	isCommunicationDisabled(): boolean;
}

/** What a member may do in a server by the settings every feature reads (decision 0025). */
export interface Tiers {
	/** The owner, Administrator, Manage Server if the server counts it, or an admin role. */
	admin: boolean;
	/** An admin, or a moderator role. */
	moderator: boolean;
	/** The owner or Administrator: who may change the admin roles and the Manage Server switch. */
	changeAdmins: boolean;
}

/**
 * A member's tiers in a server. One in timeout has none, as Discord refuses
 * them commands, though discord.js's permissions ignore it; the owner and
 * Administrators can't be timed out. The member should be fetched fresh, as
 * the bot isn't told of role changes (dashboard/access.ts). discord.js's
 * `has` counts Administrator as every permission, so Manage Server is true for
 * them too, which changes nothing: they're admins anyway.
 */
export function tiersOf(guild: { id: string; ownerId: string }, member: TierMember): Tiers {
	if (member.isCommunicationDisabled()) return { admin: false, moderator: false, changeAdmins: false };
	const settings = getServerSettings(guild.id);
	const holds = (roleIds: string[]) => roleIds.some((roleId) => member.roles.cache.has(roleId));
	const changeAdmins = member.id === guild.ownerId || member.permissions.has(PermissionFlagsBits.Administrator);
	const admin =
		changeAdmins ||
		(settings.manageServerIsAdmin && member.permissions.has(PermissionFlagsBits.ManageGuild)) ||
		holds(settings.adminRoleIds);
	return { admin, moderator: admin || holds(settings.moderatorRoleIds), changeAdmins };
}
