import { getServerSettings, saveRoleSettings } from '../../src/settings/storage.ts';

/**
 * Sets a server's roles as the settings page would save them, replacing only
 * the tiers given and keeping the rest, so a test sets what it's about.
 */
export function setRoles(
	guildId: string,
	roles: { admin?: string[]; moderator?: string[]; manageServerIsAdmin?: boolean },
): void {
	const current = getServerSettings(guildId);
	const saved = saveRoleSettings(guildId, {
		manageServerIsAdmin: roles.manageServerIsAdmin ?? current.manageServerIsAdmin,
		adminRoleIds: roles.admin ?? current.adminRoleIds,
		moderatorRoleIds: roles.moderator ?? current.moderatorRoleIds,
	});
	if (!saved.ok) throw new Error(saved.error);
}
