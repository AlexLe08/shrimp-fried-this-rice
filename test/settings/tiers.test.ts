import { describe, it, expect, beforeEach } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { __resetForTests, db } from '../../src/core/database.ts';
import { setAdminRoles, setManageServerIsAdmin } from '../../src/settings/storage.ts';
import { tiersOf, type TierMember } from '../../src/settings/tiers.ts';

const guild = { id: 'g1', ownerId: 'owner' };

function member(
	id: string,
	options: { roles?: string[]; permissions?: bigint[]; timedOut?: boolean } = {},
): TierMember {
	const { roles = [], permissions = [], timedOut = false } = options;
	return {
		id,
		roles: { cache: new Set(roles) },
		permissions: { has: (permission: bigint) => permissions.includes(permission) },
		isCommunicationDisabled: () => timedOut,
	};
}

beforeEach(() => {
	__resetForTests();
	setAdminRoles('g1', ['r-admin']);
	// Moderator roles are set from D2a-3's settings page, so by hand until then.
	db.prepare(`INSERT INTO server_roles (guild_id, role_id, tier) VALUES ('g1', 'r-mod', 'moderator')`).run();
});

describe('tiersOf (decision 0025)', () => {
	it.each([
		['the owner', member('owner'), { admin: true, moderator: true, changeAdmins: true }],
		[
			'an Administrator',
			member('a', { permissions: [PermissionFlagsBits.Administrator] }),
			{ admin: true, moderator: true, changeAdmins: true },
		],
		['an admin role', member('b', { roles: ['r-admin'] }), { admin: true, moderator: true, changeAdmins: false }],
		['a moderator role', member('c', { roles: ['r-mod'] }), { admin: false, moderator: true, changeAdmins: false }],
		[
			'Manage Server, not counted',
			member('d', { permissions: [PermissionFlagsBits.ManageGuild] }),
			{ admin: false, moderator: false, changeAdmins: false },
		],
		['another role', member('e', { roles: ['r-other'] }), { admin: false, moderator: false, changeAdmins: false }],
		[
			'an admin role, in timeout',
			member('f', { roles: ['r-admin'], timedOut: true }),
			{ admin: false, moderator: false, changeAdmins: false },
		],
	])('gives %s its tiers', (_who, who, tiers) => {
		expect(tiersOf(guild, who)).toEqual(tiers);
	});

	it('makes Manage Server an admin, not one who changes the admins, once the server counts it', () => {
		setManageServerIsAdmin('g1', true);

		expect(tiersOf(guild, member('d', { permissions: [PermissionFlagsBits.ManageGuild] }))).toEqual({
			admin: true,
			moderator: true,
			changeAdmins: false,
		});
	});

	it("reads only the member's own server's roles", () => {
		expect(tiersOf({ id: 'g2', ownerId: 'owner' }, member('b', { roles: ['r-admin'] })).admin).toBe(false);
	});
});
