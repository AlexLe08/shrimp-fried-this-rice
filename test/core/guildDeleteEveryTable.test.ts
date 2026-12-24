import { Events } from 'discord.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { __resetForTests, db } from '../../src/core/database.ts';
import { findAreaModules } from '../../src/core/loadCommands.ts';
import type { Event } from '../../src/core/types/event.ts';

interface Column {
	name: string;
	type: string;
	notnull: number;
	dflt_value: unknown;
	pk: number;
}

const tablesWithGuild = () =>
	(
		db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as {
			name: string;
		}[]
	)
		.map(({ name }) => name)
		.filter((table) => columnsOf(table).some((column) => column.name === 'guild_id'));

const columnsOf = (table: string) => db.prepare(`PRAGMA table_info(${table})`).all() as Column[];

// One row per table for the server, every required column given a value of
// its type (or what a CHECK allows: JSON, or the first value listed), so a table added later needs
// nothing here to be covered.
function fill(guildId: string) {
	for (const table of tablesWithGuild()) {
		const { sql } = db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(table) as { sql: string };
		const allowed = (column: string) =>
			sql.includes(`json_valid(${column})`) ? '{}' : new RegExp(`\\b${column} IN \\('([^']*)'`).exec(sql)?.[1];
		const columns = columnsOf(table).filter(
			(column) =>
				column.name === 'guild_id' ||
				(column.notnull && column.dflt_value === null && !(column.pk && column.type === 'INTEGER')),
		);
		const values = columns.map((column) =>
			column.name === 'guild_id'
				? guildId
				: (allowed(column.name) ?? (column.type === 'INTEGER' ? 1 : `${guildId}-${column.name}`)),
		);
		db.prepare(
			`INSERT INTO ${table} (${columns.map((c) => c.name).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
		).run(...values);
	}
}

const rowsOf = (guildId: string) =>
	Object.fromEntries(
		tablesWithGuild().map((table) => [
			table,
			(db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE guild_id = ?`).get(guildId) as { count: number }).count,
		]),
	);

beforeEach(() => {
	__resetForTests();
});

describe('leaving a server', () => {
	// Every area's GuildDelete handler together, as the bot loads them: a
	// table holding a server's rows that none of them deletes would keep
	// them for good once the bot has left (from the refactor review, task 1.3).
	// Only tables with a guild_id: those keyed by a parent's id instead
	// (collection_items, collection_members, collection_entries,
	// minecraft_links, minecraft_bridge_pictures) are left to their area's tests.
	it("deletes the server's rows from every table that has a guild_id, and no other server's", async () => {
		fill('g1');
		fill('g2');
		const handlers: Event<Events.GuildDelete>[] = [];
		for (const url of findAreaModules('events')) {
			const event = (await import(url)).default as Event<keyof import('discord.js').ClientEvents>;
			if (event.name === Events.GuildDelete) handlers.push(event as Event<Events.GuildDelete>);
		}

		for (const handler of handlers) await handler.execute({ id: 'g1' } as never);

		const left = rowsOf('g1');
		expect(Object.keys(left).length).toBeGreaterThan(10);
		expect(Object.entries(left).filter(([, count]) => count > 0)).toEqual([]);
		expect(Object.entries(rowsOf('g2')).filter(([, count]) => count !== 1)).toEqual([]);
	});
});
