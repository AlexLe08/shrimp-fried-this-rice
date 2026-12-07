import { describe, expect, it } from 'vitest';
import { MAX_PINS, everyoneShown, gridColumns, loadPins, pinsKey, rankMembers, savePins } from '../src/columns.ts';

function memoryStorage(): Storage {
	const values = new Map<string, string>();
	return {
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => void values.set(key, value),
		removeItem: (key) => void values.delete(key),
		clear: () => values.clear(),
		key: () => null,
		get length() {
			return values.size;
		},
	};
}

const names = (count: number) => Array.from({ length: count }, (_, i) => `m${i}`);

describe('rankMembers', () => {
	it('puts the most complete first, the longest-standing first among equals', () => {
		expect(rankMembers([3, 5, 3, 0])).toEqual([1, 0, 2, 3]);
	});
});

describe('gridColumns', () => {
	it(`is everyone but the viewer, longest-standing first, at ${MAX_PINS} members or fewer, whatever is pinned`, () => {
		expect(everyoneShown(MAX_PINS)).toBe(true);
		expect(gridColumns(['Alex', 'Bea', 'Cy'], 1, ['Cy'])).toEqual([0, 2]);
		expect(gridColumns(names(MAX_PINS), null, [])).toHaveLength(MAX_PINS);
	});

	it(`is only the pins past ${MAX_PINS} members, in their order, by name, leaving out the viewer and names gone`, () => {
		const labels = names(MAX_PINS + 1);
		expect(everyoneShown(labels.length)).toBe(false);

		expect(gridColumns(labels, 0, [])).toEqual([]);
		expect(gridColumns(labels, 0, ['m3', 'gone', 'm0', 'm1'])).toEqual([3, 1]);
	});

	it('gives two members of one name a column each only when pinned twice', () => {
		const labels = [...names(MAX_PINS), 'Bea', 'Bea'];
		expect(gridColumns(labels, null, ['Bea'])).toEqual([MAX_PINS]);
		expect(gridColumns(labels, null, ['Bea', 'Bea'])).toEqual([MAX_PINS, MAX_PINS + 1]);
	});

	it(`stops at ${MAX_PINS} pins`, () => {
		const labels = names(30);
		expect(gridColumns(labels, null, labels)).toHaveLength(MAX_PINS);
	});
});

describe('pins in the browser', () => {
	it('keeps them per server and collection', () => {
		const storage = memoryStorage();
		savePins(pinsKey('1', 7), ['Bea'], storage);

		expect(loadPins(pinsKey('1', 7), storage)).toEqual(['Bea']);
		expect(loadPins(pinsKey('1', 8), storage)).toEqual([]);
	});

	it("is none for what isn't a list of names, or storage that throws", () => {
		const storage = memoryStorage();
		storage.setItem('k', '{"not":"a list"}');
		expect(loadPins('k', storage)).toEqual([]);
		storage.setItem('k', 'not json');
		expect(loadPins('k', storage)).toEqual([]);

		const broken = {
			getItem: () => {
				throw new Error('denied');
			},
			setItem: () => {
				throw new Error('full');
			},
		} as unknown as Storage;
		expect(loadPins('k', broken)).toEqual([]);
		expect(() => savePins('k', ['Bea'], broken)).not.toThrow();
	});
});
