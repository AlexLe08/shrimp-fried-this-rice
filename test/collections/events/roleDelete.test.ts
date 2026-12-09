import { describe, it, expect, beforeEach } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import roleDeleteEvent from '../../../src/collections/events/roleDelete.ts';
import { getUsernameSettings, setUsernameSettings } from '../../../src/collections/storage.ts';

beforeEach(() => {
	__resetForTests();
});

describe('roleDelete event (collections)', () => {
	it('takes a deleted role off who sees usernames, leaving the other roles and Manage Server', () => {
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r1', 'r2'] });

		roleDeleteEvent.execute({ id: 'r1', guild: { id: 'g1' } } as never);

		expect(getUsernameSettings('g1')).toEqual({ manageServer: true, roleIds: ['r2'] });
	});
});
