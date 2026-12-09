import { describe, it, expect, beforeEach } from 'vitest';
import { collectionCsv, exportCsv, exportFileName, readExport } from '../../src/collections/exportCsv.ts';
import { parseCsv } from '../../src/collections/csv.ts';
import {
	addItem,
	createCollection,
	joinCollection,
	markObtained,
	type Collection,
	type GuildItem,
} from '../../src/collections/storage.ts';
import { __resetForTests } from '../../src/core/database.ts';

beforeEach(() => {
	__resetForTests();
});

function collection(name = 'FF14 Mounts'): Collection {
	const result = createCollection('g1', name, 1);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function item(of: Collection, name: string, category = 'Trials'): GuildItem {
	const result = addItem('g1', of.id, { name, category });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

const names: Record<string, string> = { early: 'Early Bird', late: 'Late' };
const nameOf = (userId: string) => names[userId] ?? '';

describe('exportCsv', () => {
	it('leaves out the member ID column for the dashboard, naming members by their place where asked (B8g)', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		joinCollection('g1', c.id, 'early', 1);
		markObtained('g1', kirin.id, 'late', 'late', 5);

		expect(exportCsv(readExport(c), (userId, place) => names[userId] ?? `#${place + 1}`, { memberIds: false })).toBe(
			['Member,Obtained,Kirin', 'Early Bird,0,', 'Late,1,x', ''].join('\r\n'),
		);
	});
});

describe('collectionCsv', () => {
	it('has a row per member, longest-standing first, and a column per item in the collection’s order', () => {
		const c = collection();
		const kirin = item(c, 'Kirin', 'Trials');
		const ixion = item(c, 'Ixion', 'Hunts');
		const phoenix = item(c, 'Phoenix', 'Trials');
		joinCollection('g1', c.id, 'early', 1);
		markObtained('g1', ixion.id, 'late', 'late', 5);
		markObtained('g1', kirin.id, 'early', 'early', 6);
		markObtained('g1', phoenix.id, 'early', 'mod', 7);

		expect(collectionCsv(c, nameOf)).toBe(
			['Member,Member ID,Obtained,Kirin,Phoenix,Ixion', 'Early Bird,early,2,x,x,', 'Late,late,1,,,x', ''].join('\r\n'),
		);
	});

	it('is only the header for a collection with no members, and has no item columns without items', () => {
		const c = collection();
		expect(collectionCsv(c, nameOf)).toBe('Member,Member ID,Obtained\r\n');
		item(c, 'Kirin');
		expect(collectionCsv(c, nameOf)).toBe('Member,Member ID,Obtained,Kirin\r\n');
	});

	it('quotes commas, quotes and line breaks, so a CSV reader gets the names back', () => {
		const c = collection();
		const odd = item(c, 'Kirin, "the" Gold');
		markObtained('g1', odd.id, 'u1', 'u1', 1);
		const csv = collectionCsv(c, () => 'Line\nbreak');
		expect(csv).toContain('"Kirin, ""the"" Gold"');
		expect(parseCsv(csv).map((row) => row.cells)).toEqual([
			['Member', 'Member ID', 'Obtained', 'Kirin, "the" Gold'],
			['Line\nbreak', 'u1', '1', 'x'],
		]);
	});

	it('makes a cell that a spreadsheet would run as a formula plain text', () => {
		const c = collection();
		for (const name of ['=SUM(A1)', '+1', '-Foo', '@cmd', 'Safe']) item(c, name);
		joinCollection('g1', c.id, 'u1', 1);
		const [header, row] = parseCsv(collectionCsv(c, () => '=HYPERLINK("x")')).map((r) => r.cells);
		expect(header?.slice(3)).toEqual(["'=SUM(A1)", "'+1", "'-Foo", "'@cmd", 'Safe']);
		expect(row?.[0]).toBe('\'=HYPERLINK("x")');
		// A tab or CR can't start an item's name, which storage trims, but can a member's.
		const [, tabbed] = parseCsv(collectionCsv(c, () => '\tTabbed')).map((r) => r.cells);
		expect(tabbed?.[0]).toBe("'\tTabbed");
	});
});

describe('exportFileName', () => {
	it('makes a file name of the collection’s name', () => {
		expect(exportFileName('FF14 Mounts')).toBe('ff14-mounts.csv');
		expect(exportFileName('  Été / Minions!! ')).toBe('ete-minions.csv');
		expect(exportFileName('★★★')).toBe('collection.csv');
	});
});
