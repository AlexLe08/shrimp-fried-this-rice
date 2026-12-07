import { describe, it, expect, beforeEach } from 'vitest';
import { __resetForTests, db } from '../../src/core/database.ts';
import {
	MAX_ROLES_PER_TIER,
	deleteGuildSettings,
	getServerSettings,
	removeServerRole,
	saveRoleSettings,
	setAdminRoles,
	setManageServerIsAdmin,
} from '../../src/settings/storage.ts';

beforeEach(() => {
	__resetForTests();
});

// Moderator roles are set from D2a-3's settings page, so by hand until then.
function addModeratorRole(guildId: string, roleId: string): void {
	db.prepare(`INSERT INTO server_roles (guild_id, role_id, tier) VALUES (?, ?, 'moderator')`).run(guildId, roleId);
}

describe('server settings', () => {
	it('has nothing set for a server never configured: Manage Server not an admin, no roles, no notices channel', () => {
		expect(getServerSettings('g1')).toEqual({
			manageServerIsAdmin: false,
			noticesChannelId: null,
			adminRoleIds: [],
			moderatorRoleIds: [],
		});
	});

	it('replaces the admin roles whole, once each, in the order given', () => {
		setAdminRoles('g1', ['r1', 'r2']);
		const saved = setAdminRoles('g1', ['r3', 'r1', 'r3']);

		expect(saved).toEqual({ ok: true, value: ['r3', 'r1'] });
		expect(getServerSettings('g1').adminRoleIds).toEqual(['r3', 'r1']);
	});

	it('refuses more admin roles than a tier holds, changing nothing', () => {
		setAdminRoles('g1', ['r1']);
		const roleIds = Array.from({ length: MAX_ROLES_PER_TIER + 1 }, (_, index) => `r${index}`);

		expect(setAdminRoles('g1', roleIds)).toEqual({ ok: false, error: 'too-many-roles' });
		expect(getServerSettings('g1').adminRoleIds).toEqual(['r1']);
	});

	it('moves a moderator role to the admins, a role being in one tier at most, and leaves the other moderators', () => {
		addModeratorRole('g1', 'r-mod');
		addModeratorRole('g1', 'r-helper');

		setAdminRoles('g1', ['r-mod']);

		expect(getServerSettings('g1')).toMatchObject({ adminRoleIds: ['r-mod'], moderatorRoleIds: ['r-helper'] });
	});

	it('replaces the switch and both tiers whole, in the order given, once each', () => {
		setAdminRoles('g1', ['r-old']);
		addModeratorRole('g1', 'r-gone');

		const saved = saveRoleSettings('g1', {
			manageServerIsAdmin: true,
			adminRoleIds: ['r2', 'r1', 'r2'],
			moderatorRoleIds: ['r4', 'r3'],
		});

		const value = { manageServerIsAdmin: true, adminRoleIds: ['r2', 'r1'], moderatorRoleIds: ['r4', 'r3'] };
		expect(saved).toEqual({ ok: true, value });
		expect(getServerSettings('g1')).toEqual({ ...value, noticesChannelId: null });
	});

	it.each([
		['a role in both tiers', { adminRoleIds: ['r1'], moderatorRoleIds: ['r1'] }, 'role-in-both'],
		[
			'more moderator roles than a tier holds',
			{ adminRoleIds: [], moderatorRoleIds: Array.from({ length: MAX_ROLES_PER_TIER + 1 }, (_, i) => `r${i}`) },
			'too-many-roles',
		],
	])('refuses %s, changing nothing', (_case, roles, error) => {
		setAdminRoles('g1', ['r-keep']);

		expect(saveRoleSettings('g1', { manageServerIsAdmin: true, ...roles })).toEqual({ ok: false, error });
		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: false, adminRoleIds: ['r-keep'] });
	});

	it('turns Manage Server counting as admin on and off, keeping the roles', () => {
		setAdminRoles('g1', ['r1']);

		setManageServerIsAdmin('g1', true);
		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: true, adminRoleIds: ['r1'] });

		setManageServerIsAdmin('g1', false);
		expect(getServerSettings('g1').manageServerIsAdmin).toBe(false);
	});

	it('keeps each server apart', () => {
		setAdminRoles('g1', ['r1']);
		setManageServerIsAdmin('g1', true);

		expect(getServerSettings('g2')).toMatchObject({ manageServerIsAdmin: false, adminRoleIds: [] });
	});

	it('takes a deleted role out of either tier', () => {
		setAdminRoles('g1', ['r1', 'r2']);
		addModeratorRole('g1', 'r3');

		removeServerRole('r1');
		removeServerRole('r3');

		expect(getServerSettings('g1')).toMatchObject({ adminRoleIds: ['r2'], moderatorRoleIds: [] });
	});

	it("deletes a server's settings and roles, and nothing of another server's", () => {
		setAdminRoles('g1', ['r1']);
		setManageServerIsAdmin('g1', true);
		setAdminRoles('g2', ['r2']);

		deleteGuildSettings('g1');

		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: false, adminRoleIds: [] });
		expect(getServerSettings('g2').adminRoleIds).toEqual(['r2']);
	});
});
