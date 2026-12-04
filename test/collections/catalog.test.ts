import { describe, it, expect, beforeEach } from 'vitest';
import { __resetForTests } from '../../src/core/database.ts';
import { importCatalog, readCatalog } from '../../src/collections/catalog.ts';
import {
	createCollection,
	getItems,
	MAX_CATEGORY_LENGTH,
	MAX_ITEM_NAME_LENGTH,
	MAX_ITEMS_PER_COLLECTION,
	importItems,
} from '../../src/collections/storage.ts';

beforeEach(() => {
	__resetForTests();
});

function collection(guildId = 'g1') {
	const result = createCollection(guildId, 'FF14 Mounts', 1);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

describe('readCatalog', () => {
	it('reads name,category rows, the category optional', () => {
		expect(readCatalog('Kirin,Extreme Trials\nChocobo\nIxion,')).toEqual({
			items: [
				{ name: 'Kirin', category: 'Extreme Trials' },
				{ name: 'Chocobo', category: '' },
				{ name: 'Ixion', category: '' },
			],
			invalidLines: [],
		});
	});

	it('skips a header row in any case, with or without its category column', () => {
		expect(readCatalog('Name,Category\nKirin,Trials').items).toEqual([{ name: 'Kirin', category: 'Trials' }]);
		expect(readCatalog(' NAME \nKirin').items).toEqual([{ name: 'Kirin', category: '' }]);
		expect(readCatalog('\n\nname,category\nKirin').items).toEqual([{ name: 'Kirin', category: '' }]);
	});

	it('keeps a first row that only looks like a header in part', () => {
		expect(readCatalog('name,Trials').items).toEqual([{ name: 'name', category: 'Trials' }]);
	});

	it('takes only the first row as a header', () => {
		expect(readCatalog('name,category\nname,category').items).toEqual([{ name: 'name', category: 'category' }]);
	});

	it('skips rows of empty or blank cells, as spreadsheets save below the data', () => {
		expect(readCatalog('Kirin\n,\n , \n""').items).toEqual([{ name: 'Kirin', category: '' }]);
	});

	it('ignores empty extra columns', () => {
		expect(readCatalog('Kirin,Trials,,').items).toEqual([{ name: 'Kirin', category: 'Trials' }]);
	});

	it('names the lines of rows storage would refuse, or with a third column filled in', () => {
		const text = [
			'name,category',
			'Kirin,Trials',
			' ,Trials',
			'x'.repeat(MAX_ITEM_NAME_LENGTH + 1),
			`Ixion,${'c'.repeat(MAX_CATEGORY_LENGTH + 1)}`,
			'Kirin, the Holy,Trials',
			`${'y'.repeat(MAX_ITEM_NAME_LENGTH)},${'c'.repeat(MAX_CATEGORY_LENGTH)}`,
		].join('\n');
		const catalog = readCatalog(text);
		expect(catalog.items.map((item) => item.name)).toEqual(['Kirin', 'y'.repeat(MAX_ITEM_NAME_LENGTH)]);
		expect(catalog.invalidLines).toEqual([3, 4, 5, 6]);
	});

	it('accepts a name with a comma in quotes', () => {
		expect(readCatalog('"Kirin, the Holy",Trials').items).toEqual([{ name: 'Kirin, the Holy', category: 'Trials' }]);
	});
});

describe('importCatalog', () => {
	it('adds the items in order, under their categories, Other when empty', () => {
		const { id } = collection();
		const result = importCatalog('g1', id, 'name,category\nKirin,Trials\nChocobo,\nIxion,trials');
		expect(result).toEqual({ added: 3, duplicates: 0, overLimit: 0, invalid: 0, invalidLines: [] });
		expect(getItems(id).map((item) => [item.name, item.category])).toEqual([
			['Kirin', 'Trials'],
			['Ixion', 'Trials'],
			['Chocobo', 'Other'],
		]);
	});

	it('counts items already there or repeated, items over the limit, and invalid rows', () => {
		const { id } = collection();
		importItems(
			'g1',
			id,
			Array.from({ length: MAX_ITEMS_PER_COLLECTION - 2 }, (_, i) => ({ name: `Item ${i}`, category: '' })),
		);
		const result = importCatalog('g1', id, 'Item 0\nKirin\nkirin\nIxion\nChocobo\n,x');
		expect(result).toEqual({ added: 2, duplicates: 2, overLimit: 1, invalid: 1, invalidLines: [6] });
	});

	it("is undefined for a collection that isn't in the server", () => {
		const { id } = collection('g2');
		expect(importCatalog('g1', id, 'Kirin')).toBeUndefined();
		expect(getItems(id)).toEqual([]);
	});
});
