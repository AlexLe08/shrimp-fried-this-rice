import { describe, it, expect, beforeEach } from 'vitest';
import {
	categoryChoices,
	collectionChoices,
	itemChoices,
	resolveCollection,
	resolveItem,
} from '../../src/collections/lookup.ts';
import { addItem, createCollection, type Collection, type GuildItem } from '../../src/collections/storage.ts';
import { __resetForTests } from '../../src/core/database.ts';

beforeEach(() => {
	__resetForTests();
});

function collection(name: string, guildId = 'g1'): Collection {
	const result = createCollection(guildId, name, 1);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function item(c: Collection, name: string, category = 'Trials'): GuildItem {
	const result = addItem(c.guild_id, c.id, { name, category });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

describe('resolveCollection', () => {
	it('with none given, takes the only collection, and otherwise says why it can’t', () => {
		expect(resolveCollection('g1', null)).toEqual({ ok: false, error: 'none' });
		const mounts = collection('Mounts');
		expect(resolveCollection('g1', null)).toEqual({ ok: true, collection: mounts });
		expect(resolveCollection('g1', '  ')).toEqual({ ok: true, collection: mounts });
		collection('Minions');
		expect(resolveCollection('g1', null)).toEqual({ ok: false, error: 'pick' });
	});

	it('finds one by the id autocomplete sends, or by a typed name', () => {
		const mounts = collection('Mounts');
		expect(resolveCollection('g1', String(mounts.id))).toEqual({ ok: true, collection: mounts });
		expect(resolveCollection('g1', 'MOUNTS')).toEqual({ ok: true, collection: mounts });
		expect(resolveCollection('g1', 'Minions')).toEqual({ ok: false, error: 'not_found' });
	});

	it("doesn't reach another server's collection by its id", () => {
		const theirs = collection('Theirs', 'g2');
		expect(resolveCollection('g1', String(theirs.id))).toEqual({ ok: false, error: 'not_found' });
	});

	it('takes a name made of digits as a name when no collection has that id', () => {
		const named = collection('2024');
		expect(resolveCollection('g1', '2024')).toEqual({ ok: true, collection: named });
	});
});

describe('resolveItem', () => {
	it('finds one by id or by a name unique in the server', () => {
		const kirin = item(collection('Mounts'), 'Kirin');
		expect(resolveItem('g1', String(kirin.id))).toEqual({ ok: true, item: kirin });
		expect(resolveItem('g1', ' kirin ')).toEqual({ ok: true, item: kirin });
		expect(resolveItem('g1', 'Ixion')).toEqual({ ok: false, error: 'not_found' });
	});

	it('asks to pick when several collections hold that name', () => {
		const a = item(collection('Mounts'), 'Kirin');
		const b = item(collection('Minions'), 'Kirin');
		expect(resolveItem('g1', 'Kirin')).toEqual({ ok: false, error: 'ambiguous', items: [b, a] });
	});

	it("doesn't reach another server's item by its id", () => {
		const theirs = item(collection('Theirs', 'g2'), 'Kirin');
		expect(resolveItem('g1', String(theirs.id))).toEqual({ ok: false, error: 'not_found' });
	});
});

describe('choices', () => {
	it('offers collections matching what was typed, by id', () => {
		const mounts = collection('Mounts');
		collection('Minions');
		expect(collectionChoices('g1', 'mo')).toEqual([{ name: 'Mounts', value: String(mounts.id) }]);
	});

	it('names an item’s collection only when the server has several', () => {
		const mounts = collection('Mounts');
		const kirin = item(mounts, 'Kirin');
		expect(itemChoices('g1', 'ki')).toEqual([{ name: 'Kirin', value: String(kirin.id) }]);
		collection('Minions');
		expect(itemChoices('g1', 'ki')).toEqual([{ name: 'Kirin (Mounts)', value: String(kirin.id) }]);
	});

	it('leaves out items the filter drops, and other servers’ items', () => {
		const mounts = collection('Mounts');
		const kirin = item(mounts, 'Kirin');
		const ixion = item(mounts, 'Ixion');
		item(collection('Theirs', 'g2'), 'Kirin II');
		expect(itemChoices('g1', '', (i) => i.id !== kirin.id)).toEqual([{ name: 'Ixion', value: String(ixion.id) }]);
	});

	it('keeps a long label within Discord’s 100 characters', () => {
		const long = collection('C'.repeat(50));
		collection('Other');
		item(long, 'I'.repeat(80));
		const [choice] = itemChoices('g1', '');
		expect(choice?.name).toHaveLength(100);
		expect(choice?.name.endsWith('…')).toBe(true);
	});

	it('offers a collection’s categories by name', () => {
		const mounts = collection('Mounts');
		item(mounts, 'Kirin', 'Dawntrail Trials');
		item(mounts, 'Ixion', 'Hunts');
		item(collection('Minions'), 'Wind-up', 'Dungeons');
		expect(categoryChoices('g1', String(mounts.id), 'tr')).toEqual([
			{ name: 'Dawntrail Trials', value: 'Dawntrail Trials' },
		]);
		expect(categoryChoices('g1', 'mounts', '').map((c) => c.name)).toEqual(['Dawntrail Trials', 'Hunts']);
		expect(categoryChoices('g1', null, '')).toEqual([]);
	});

	it("offers the only collection's categories with none given, and none of another server's", () => {
		const theirs = collection('Theirs', 'g2');
		item(theirs, 'Secret', 'Their category');
		expect(categoryChoices('g1', String(theirs.id), '')).toEqual([]);
		item(collection('Mounts'), 'Kirin', 'Trials');
		expect(categoryChoices('g1', null, '')).toEqual([{ name: 'Trials', value: 'Trials' }]);
	});
});
