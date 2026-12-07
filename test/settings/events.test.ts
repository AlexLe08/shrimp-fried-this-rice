import { describe, it, expect, beforeEach } from 'vitest';
import { setRoles } from './roles.ts';
import { __resetForTests } from '../../src/core/database.ts';
import guildDeleteEvent from '../../src/settings/events/guildDelete.ts';
import roleDeleteEvent from '../../src/settings/events/roleDelete.ts';
import { getServerSettings, setManageServerIsAdmin } from '../../src/settings/storage.ts';

beforeEach(() => {
	__resetForTests();
});

describe('roleDelete event (settings)', () => {
	it('takes a deleted role off the admin roles, leaving the others', () => {
		setRoles('g1', { admin: ['r1', 'r2'] });

		roleDeleteEvent.execute({ id: 'r1', guild: { id: 'g1' } } as never);

		expect(getServerSettings('g1').adminRoleIds).toEqual(['r2']);
	});
});

describe('guildDelete event (settings)', () => {
	it("deletes the server's settings when the bot leaves it, and nothing of another server's", () => {
		setRoles('g1', { admin: ['r1'] });
		setManageServerIsAdmin('g1', true);
		setRoles('g2', { admin: ['r2'] });

		guildDeleteEvent.execute({ id: 'g1' } as never);

		expect(getServerSettings('g1')).toMatchObject({ manageServerIsAdmin: false, adminRoleIds: [] });
		expect(getServerSettings('g2').adminRoleIds).toEqual(['r2']);
	});
});
