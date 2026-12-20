import { describe, expect, it } from 'vitest';
import { schemaProblems, type Schema } from '../../../src/core/database.ts';

type Column = [name: string, notNull: boolean, hasDefault: boolean];

function schema(tables: Record<string, Column[]>): Schema {
	return new Map(
		Object.entries(tables).map(([table, columns]) => [
			table,
			new Map(columns.map(([name, notNull, hasDefault]) => [name, { notNull, hasDefault }])),
		]),
	);
}

const EXPECTED = schema({
	guild_settings: [
		['guild_id', false, true],
		['master_enabled', true, true],
	],
	news_events: [
		['id', false, true],
		['corrected', true, true],
	],
});

describe('schemaProblems', () => {
	it('finds nothing when every table and column is there', () => {
		expect(schemaProblems(EXPECTED, EXPECTED)).toEqual([]);
	});

	it('names a missing table and a missing column', () => {
		const actual = schema({ news_events: [['id', false, true]] });

		expect(schemaProblems(actual, EXPECTED)).toEqual([
			'table guild_settings is missing',
			'news_events.corrected is missing',
		]);
	});

	it('names an extra column every insert would have to fill', () => {
		const actual = schema({
			guild_settings: [
				['guild_id', false, true],
				['master_enabled', true, true],
				['old_flag', true, false],
			],
			news_events: [
				['id', false, true],
				['corrected', true, true],
			],
		});

		expect(schemaProblems(actual, EXPECTED)).toEqual([
			"guild_settings.old_flag isn't the code's and needs a value in every insert",
		]);
	});

	it('lets extra tables and extra columns that fill themselves be', () => {
		const actual = schema({
			guild_settings: [
				['guild_id', false, true],
				['master_enabled', true, true],
				['old_note', false, false],
				['old_count', true, true],
			],
			news_events: [
				['id', false, true],
				['corrected', true, true],
			],
			old_feature: [['id', false, true]],
		});

		expect(schemaProblems(actual, EXPECTED)).toEqual([]);
	});
});
