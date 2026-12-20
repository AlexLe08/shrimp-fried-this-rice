import { describe, expect, it } from 'vitest';
import { __resetForTests, db } from '../../../src/core/database.ts';

const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM "${table}"`).pluck().get() as number;

describe('__resetForTests', () => {
	it('empties every table, one no list names included, keeping the tables', () => {
		db.exec(`INSERT INTO guild_settings (guild_id, master_enabled) VALUES ('g1', 1)`);
		// As a migration added after this test was written would: the reset finds it by itself.
		db.exec(
			`CREATE TABLE later_feature (id INTEGER PRIMARY KEY, note TEXT); INSERT INTO later_feature (note) VALUES ('x')`,
		);

		__resetForTests();

		expect(count('guild_settings')).toBe(0);
		expect(count('later_feature')).toBe(0);
	});
});
