import { db } from '../core/database.ts';

// Row shapes, written by hand: query results are cast to these unchecked,
// so a column change updates its interface in the same commit.
export interface ServerSettingsRow {
	guild_id: string;
	manage_server_is_admin: number;
	notices_channel_id: string | null;
}

export type Tier = 'admin' | 'moderator';

export interface ServerRoleRow {
	guild_id: string;
	role_id: string;
	tier: Tier;
}

// Checked against a member's roles on every rights answer, as the username
// roles are (collections/storage.ts); ten a tier covers a server's staff roles.
export const MAX_ROLES_PER_TIER = 10;

/** A server's settings that every feature reads (decision 0025). */
export interface ServerSettings {
	/** Members with Manage Server are admins; off until the owner or an Administrator turns it on. */
	manageServerIsAdmin: boolean;
	/** Where the bot tells members of a change to their data from the dashboard; null until an admin sets it. */
	noticesChannelId: string | null;
	/** In the order they were first saved, in either tier: a moderator role made an admin keeps its place. */
	adminRoleIds: string[];
	moderatorRoleIds: string[];
}

export function getServerSettings(guildId: string): ServerSettings {
	const settings = db.prepare('SELECT * FROM server_settings WHERE guild_id = ?').get(guildId) as
		ServerSettingsRow | undefined;
	const roles = db
		.prepare('SELECT * FROM server_roles WHERE guild_id = ? ORDER BY rowid')
		.all(guildId) as ServerRoleRow[];
	const ofTier = (tier: Tier) => roles.filter((role) => role.tier === tier).map((role) => role.role_id);
	return {
		manageServerIsAdmin: settings?.manage_server_is_admin === 1,
		noticesChannelId: settings?.notices_channel_id ?? null,
		adminRoleIds: ofTier('admin'),
		moderatorRoleIds: ofTier('moderator'),
	};
}

/**
 * Replaces the server's admin roles whole. A role that was a moderator role
 * becomes an admin role, as a role is in one tier at most; only the owner and
 * Administrators may call this (decision 0025), which the route checks.
 */
export function setAdminRoles(
	guildId: string,
	roleIds: readonly string[],
): { ok: true; value: string[] } | { ok: false; error: 'too-many-roles' } {
	const unique = [...new Set(roleIds)];
	if (unique.length > MAX_ROLES_PER_TIER) return { ok: false, error: 'too-many-roles' };
	db.transaction(() => {
		db.prepare(`DELETE FROM server_roles WHERE guild_id = ? AND tier = 'admin'`).run(guildId);
		const insert = db.prepare(
			`INSERT INTO server_roles (guild_id, role_id, tier) VALUES (?, ?, 'admin')
			 ON CONFLICT (guild_id, role_id) DO UPDATE SET tier = 'admin'`,
		);
		for (const roleId of unique) insert.run(guildId, roleId);
	})();
	return { ok: true, value: unique };
}

/** Whether Manage Server makes a member an admin; only the owner and Administrators may change it (decision 0025). */
export function setManageServerIsAdmin(guildId: string, on: boolean): void {
	db.prepare(
		`INSERT INTO server_settings (guild_id, manage_server_is_admin) VALUES (?, ?)
		 ON CONFLICT (guild_id) DO UPDATE SET manage_server_is_admin = excluded.manage_server_is_admin`,
	).run(guildId, on ? 1 : 0);
}

/** Who the admins and moderators are, as the settings page sends it whole. */
export interface RoleSettings {
	manageServerIsAdmin: boolean;
	adminRoleIds: string[];
	moderatorRoleIds: string[];
}

/**
 * Replaces the switch and both tiers' roles whole, in the order given (so the
 * page's order survives a save, unlike `setAdminRoles`). Whether the person
 * saving may change the admins is the route's to check (decision 0025).
 */
export function saveRoleSettings(
	guildId: string,
	settings: RoleSettings,
): { ok: true; value: RoleSettings } | { ok: false; error: 'too-many-roles' | 'role-in-both' } {
	const adminRoleIds = [...new Set(settings.adminRoleIds)];
	const moderatorRoleIds = [...new Set(settings.moderatorRoleIds)];
	if (adminRoleIds.length > MAX_ROLES_PER_TIER || moderatorRoleIds.length > MAX_ROLES_PER_TIER) {
		return { ok: false, error: 'too-many-roles' };
	}
	const admins = new Set(adminRoleIds);
	if (moderatorRoleIds.some((roleId) => admins.has(roleId))) return { ok: false, error: 'role-in-both' };
	db.transaction(() => {
		setManageServerIsAdmin(guildId, settings.manageServerIsAdmin);
		db.prepare('DELETE FROM server_roles WHERE guild_id = ?').run(guildId);
		const insert = db.prepare('INSERT INTO server_roles (guild_id, role_id, tier) VALUES (?, ?, ?)');
		for (const roleId of adminRoleIds) insert.run(guildId, roleId, 'admin');
		for (const roleId of moderatorRoleIds) insert.run(guildId, roleId, 'moderator');
	})();
	return { ok: true, value: { manageServerIsAdmin: settings.manageServerIsAdmin, adminRoleIds, moderatorRoleIds } };
}

/** A role Discord reports deleted: no member can hold it, and the settings page shouldn't offer it. */
export function removeServerRole(roleId: string): void {
	db.prepare('DELETE FROM server_roles WHERE role_id = ?').run(roleId);
}

/** Everything here for a server the bot has left. */
export const deleteGuildSettings = db.transaction((guildId: string): void => {
	db.prepare('DELETE FROM server_roles WHERE guild_id = ?').run(guildId);
	db.prepare('DELETE FROM server_settings WHERE guild_id = ?').run(guildId);
});
