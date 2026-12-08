import { describe, it, expect, beforeEach } from 'vitest';
import { __resetForTests } from '../../src/core/database.ts';
import {
	MAX_ROLES_PER_TIER,
	deleteGuildSettings,
	getServerSettings,
	removeServerRole,
	saveRoleSettings,
	setManageServerIsAdmin,
	setNoticesChannel,
} from '../../src/settings/storage.ts';
import { setRoles } from './roles.ts';

beforeEach(() => {
	__resetForTests();
});

describe('server settings', () => {
	it('has nothing set for a server never configured: Manage Server not an admin, no roles, no notices channel', () => {
		expect(getServerSettings('g1')).toEqual({
			manageServerIsAdmin: false,
			noticesChannelId: null,
			adminRoleIds: [],
			moderatorRoleIds: [],
		});
	});

	it('replaces the switch and both tiers whole, in the order given, once each', () => {
		setRoles('g1', { admin: ['r-old'] });
		setRoles('g1', { moderator: ['r-gone'] });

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
			'more admin roles than a tier holds',
			{ adminRoleIds: Array.from({ length: MAX_ROLES_PER_TIER + 1 }, (_, i) => `r${i}`), moderatorRoleIds: [] },
			'too-many-roles',
		],
		[
			'more moderator roles than a tier holds',
			{ adminRoleIds: [], moderatorRoleIds: Array.from({ length: MAX_ROLES_PER_TIER + 1 }, (_, i) => `r${i}`) },
			'too-many-roles',
		],
	])('refuses %s, changing nothing', (_case, roles, error) => {
		setRoles('g1', { admin: ['r-keep'] });

		expect(saveRoleSettings('g1', { manageServerIsAdmin: true, ...roles })).toEqual({ ok: false, error });
		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: false, adminRoleIds: ['r-keep'] });
	});

	it('turns Manage Server counting as admin on and off, keeping the roles', () => {
		setRoles('g1', { admin: ['r1'] });

		setManageServerIsAdmin('g1', true);
		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: true, adminRoleIds: ['r1'] });

		setManageServerIsAdmin('g1', false);
		expect(getServerSettings('g1').manageServerIsAdmin).toBe(false);
	});

	it('sets and clears the notices channel, keeping the switch, and the switch keeps the channel', () => {
		setManageServerIsAdmin('g1', true);

		setNoticesChannel('g1', 'c1');
		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: true, noticesChannelId: 'c1' });

		setManageServerIsAdmin('g1', false);
		expect(getServerSettings('g1').noticesChannelId).toBe('c1');

		setNoticesChannel('g1', null);
		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: false, noticesChannelId: null });
	});

	it('sets the notices channel of a server never configured, with Manage Server not an admin', () => {
		setNoticesChannel('g1', 'c1');

		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: false, noticesChannelId: 'c1' });
	});

	it('keeps each server apart', () => {
		setRoles('g1', { admin: ['r1'] });
		setManageServerIsAdmin('g1', true);

		expect(getServerSettings('g2')).toMatchObject({ manageServerIsAdmin: false, adminRoleIds: [] });
	});

	it('takes a deleted role out of either tier', () => {
		setRoles('g1', { admin: ['r1', 'r2'] });
		setRoles('g1', { moderator: ['r3'] });

		removeServerRole('r1');
		removeServerRole('r3');

		expect(getServerSettings('g1')).toMatchObject({ adminRoleIds: ['r2'], moderatorRoleIds: [] });
	});

	it("deletes a server's settings and roles, and nothing of another server's", () => {
		setRoles('g1', { admin: ['r1'] });
		setManageServerIsAdmin('g1', true);
		setRoles('g2', { admin: ['r2'] });

		deleteGuildSettings('g1');

		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: false, adminRoleIds: [] });
		expect(getServerSettings('g2').adminRoleIds).toEqual(['r2']);
	});
});
