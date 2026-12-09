import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
	MAX_CATEGORY_LENGTH,
	MAX_COLLECTIONS_PER_GUILD,
	MAX_COLLECTION_NAME_LENGTH,
	MAX_ITEMS_PER_COLLECTION,
	MAX_ITEM_NAME_LENGTH,
	MAX_USERNAME_ROLES,
	addItem,
	applyEntryChanges,
	applyModeratorEntryChanges,
	cleanName,
	collectionTopic,
	createCollection,
	deleteCollection,
	deleteGuildCollections,
	deleteItem,
	deleteItems,
	getObtainedCounts,
	getCategories,
	getCollection,
	getCollectionByName,
	getCollectionEntries,
	getCollections,
	getGuildItems,
	getItem,
	getItemCount,
	getItems,
	getItemsByName,
	getMemberCount,
	getMembers,
	getMembersMissing,
	getObtainedItemIds,
	getUsernameSettings,
	importItems,
	isCollectionMember,
	joinCollection,
	leaveCollection,
	takeOutMember,
	markMissing,
	markObtained,
	nameKey,
	removeUsernameRole,
	renameCollection,
	setUsernameSettings,
	updateItem,
	type Collection,
	type GuildItem,
} from '../../src/collections/storage.ts';
import { __resetForTests, db } from '../../src/core/database.ts';
import { onChange } from '../../src/core/liveUpdates.ts';

beforeEach(() => {
	__resetForTests();
});

function collection(name = 'FF14 Mounts', guildId = 'g1'): Collection {
	const result = createCollection(guildId, name, 1_000);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function item(c: Collection, name: string, category = 'Trials'): GuildItem {
	const result = addItem(c.guild_id, c.id, { name, category });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function rowCount(table: string): number {
	return (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count;
}

describe('names', () => {
	it('trims and collapses spaces, and keys ignore case', () => {
		expect(cleanName('  Kirin   of  the\tSea ')).toBe('Kirin of the Sea');
		expect(nameKey(' KIRIN ')).toBe('kirin');
	});
});

describe('collections', () => {
	it('creates one with a clean name, found by id or by name in any case', () => {
		const c = collection('  FF14   Mounts ');
		expect(c).toMatchObject({ guild_id: 'g1', name: 'FF14 Mounts', name_key: 'ff14 mounts', created_at: 1_000 });
		expect(getCollection('g1', c.id)).toEqual(c);
		expect(getCollectionByName('g1', 'ff14 mounts')).toEqual(c);
	});

	it("keeps servers apart: another server's id or name finds nothing", () => {
		const c = collection();
		expect(getCollection('g2', c.id)).toBeUndefined();
		expect(getCollectionByName('g2', 'FF14 Mounts')).toBeUndefined();
		expect(createCollection('g2', 'FF14 Mounts', 1).ok).toBe(true);
	});

	it('refuses a name already used in the server, whatever its case', () => {
		collection();
		expect(createCollection('g1', 'ff14 MOUNTS', 1)).toEqual({ ok: false, error: 'duplicate' });
	});

	it(`stops at ${MAX_COLLECTIONS_PER_GUILD} per server`, () => {
		for (let i = 0; i < MAX_COLLECTIONS_PER_GUILD; i++) collection(`C${i}`);
		expect(createCollection('g1', 'One more', 1)).toEqual({ ok: false, error: 'limit' });
		expect(getCollections('g1')).toHaveLength(MAX_COLLECTIONS_PER_GUILD);
	});

	it('lists a server’s collections by name', () => {
		collection('Minions');
		collection('Mounts');
		collection('Orchestrion');
		collection('Elsewhere', 'g2');
		expect(getCollections('g1').map((c) => c.name)).toEqual(['Minions', 'Mounts', 'Orchestrion']);
	});

	it('renames, allowing a change of case but not the name of another', () => {
		const c = collection();
		collection('Minions');
		expect(renameCollection('g1', c.id, 'minions')).toEqual({ ok: false, error: 'duplicate' });
		const renamed = renameCollection('g1', c.id, 'ff14 mounts');
		expect(renamed.ok && renamed.value.name).toBe('ff14 mounts');
		expect(renameCollection('g2', c.id, 'Taken')).toEqual({ ok: false, error: 'not_found' });
		expect(getCollection('g1', c.id)?.name).toBe('ff14 mounts');
	});

	it('deletes its items, members and entries with it, and nothing of another collection', () => {
		const mounts = collection();
		const minions = collection('Minions');
		const kirin = item(mounts, 'Kirin');
		const wind = item(minions, 'Wind-up Tonberry');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		markObtained('g1', wind.id, 'u1', 'u1', 1);

		expect(deleteCollection('g2', mounts.id)).toBe(false);
		expect(deleteCollection('g1', mounts.id)).toBe(true);

		expect(getCollection('g1', mounts.id)).toBeUndefined();
		expect(getItems(mounts.id)).toEqual([]);
		expect(getMembers(mounts.id)).toEqual([]);
		expect(rowCount('collection_entries')).toBe(1);
		expect(getObtainedItemIds(minions.id, 'u1')).toEqual(new Set([wind.id]));
		expect(deleteCollection('g1', mounts.id)).toBe(false);
	});
});

describe('deleteGuildCollections', () => {
	it('deletes every collection in the server with its rows, and nothing of another server', () => {
		const mounts = collection();
		markObtained('g1', item(mounts, 'Kirin').id, 'u1', 'u1', 1);
		collection('Minions');
		const theirs = collection('Theirs', 'g2');
		markObtained('g2', item(theirs, 'Kirin').id, 'u1', 'u1', 1);

		deleteGuildCollections('g1');

		expect(getCollections('g1')).toEqual([]);
		expect(getCollections('g2')).toEqual([theirs]);
		expect(rowCount('collection_items')).toBe(1);
		expect(rowCount('collection_members')).toBe(1);
		expect(rowCount('collection_entries')).toBe(1);
	});
});

describe('invalid names', () => {
	it('refuses a name of spaces only or too long, and a category too long', () => {
		expect(createCollection('g1', '   ', 1)).toEqual({ ok: false, error: 'invalid' });
		expect(createCollection('g1', 'x'.repeat(MAX_COLLECTION_NAME_LENGTH + 1), 1)).toEqual({
			ok: false,
			error: 'invalid',
		});
		const c = collection();
		expect(renameCollection('g1', c.id, ' ')).toEqual({ ok: false, error: 'invalid' });
		expect(addItem('g1', c.id, { name: ' ', category: 'x' })).toEqual({ ok: false, error: 'invalid' });
		expect(addItem('g1', c.id, { name: 'x'.repeat(MAX_ITEM_NAME_LENGTH + 1), category: 'x' })).toEqual({
			ok: false,
			error: 'invalid',
		});
		expect(addItem('g1', c.id, { name: 'Kirin', category: 'x'.repeat(MAX_CATEGORY_LENGTH + 1) })).toEqual({
			ok: false,
			error: 'invalid',
		});
		const kirin = item(c, 'Kirin');
		expect(updateItem('g1', kirin.id, { name: '' })).toEqual({ ok: false, error: 'invalid' });
		expect(updateItem('g1', kirin.id, { category: 'x'.repeat(MAX_CATEGORY_LENGTH + 1) })).toEqual({
			ok: false,
			error: 'invalid',
		});
		expect(getItems(c.id).map((i) => [i.name, i.category])).toEqual([['Kirin', 'Trials']]);
	});

	it('accepts names at the limits', () => {
		const c = collection('x'.repeat(MAX_COLLECTION_NAME_LENGTH));
		expect(
			addItem('g1', c.id, { name: 'y'.repeat(MAX_ITEM_NAME_LENGTH), category: 'z'.repeat(MAX_CATEGORY_LENGTH) }).ok,
		).toBe(true);
	});
});

describe('items', () => {
	it('adds an item with its collection’s name, in the server only', () => {
		const c = collection();
		const kirin = item(c, '  Kirin ', 'Trials');
		expect(kirin).toMatchObject({
			name: 'Kirin',
			name_key: 'kirin',
			category: 'Trials',
			collection_name: 'FF14 Mounts',
		});
		expect(getItem('g1', kirin.id)).toEqual(kirin);
		expect(getItem('g2', kirin.id)).toBeUndefined();
		expect(addItem('g2', c.id, { name: 'Ixion', category: 'Hunts' })).toEqual({ ok: false, error: 'not_found' });
	});

	it('refuses a name already in the collection, but not one in another collection', () => {
		const mounts = collection();
		const other = collection('Other');
		item(mounts, 'Kirin');
		expect(addItem('g1', mounts.id, { name: 'KIRIN', category: 'x' })).toEqual({ ok: false, error: 'duplicate' });
		expect(addItem('g1', other.id, { name: 'Kirin', category: 'x' }).ok).toBe(true);
		expect(getItemsByName('g1', 'kirin').map((i) => i.collection_name)).toEqual(['FF14 Mounts', 'Other']);
	});

	it('puts an item with no category in Other, and joins a category however it was capitalised', () => {
		const c = collection();
		item(c, 'Kirin', 'Dawntrail Trials');
		expect(item(c, 'Ixion', '  ').category).toBe('Other');
		expect(item(c, 'Phoenix', 'dawntrail  TRIALS').category).toBe('Dawntrail Trials');
	});

	it('joins a category in another case beyond A to Z', () => {
		const c = collection();
		item(c, 'Kirin', 'Été');
		expect(item(c, 'Ixion', 'été').category).toBe('Été');
		expect(getCategories(c.id)).toEqual(['Été']);
	});

	it("lets an item's edit change its own category's case", () => {
		const c = collection();
		const kirin = item(c, 'Kirin', 'hunts');
		const edited = updateItem('g1', kirin.id, { category: 'Hunts' });
		expect(edited.ok && edited.value.category).toBe('Hunts');
	});

	it('orders categories by their first item, then items as added', () => {
		const c = collection();
		item(c, 'A1', 'Alpha');
		item(c, 'B1', 'Beta');
		item(c, 'A2', 'Alpha');
		item(c, 'C1', 'Gamma');
		item(c, 'B2', 'Beta');
		expect(getItems(c.id).map((i) => i.name)).toEqual(['A1', 'A2', 'B1', 'B2', 'C1']);
		expect(getCategories(c.id)).toEqual(['Alpha', 'Beta', 'Gamma']);
	});

	it('lists every item in the server by collection, then in order', () => {
		const mounts = collection('Mounts');
		const minions = collection('Minions');
		item(mounts, 'M1', 'X');
		item(minions, 'N1', 'Y');
		item(mounts, 'M2', 'Z');
		item(mounts, 'M3', 'X');
		item(collection('Elsewhere', 'g2'), 'E1');
		expect(getGuildItems('g1').map((i) => i.name)).toEqual(['N1', 'M1', 'M3', 'M2']);
	});

	it(`stops at ${MAX_ITEMS_PER_COLLECTION} per collection`, () => {
		const c = collection();
		importItems(
			'g1',
			c.id,
			Array.from({ length: MAX_ITEMS_PER_COLLECTION }, (_, i) => ({ name: `Item ${i}`, category: 'All' })),
		);
		expect(addItem('g1', c.id, { name: 'One more', category: 'All' })).toEqual({ ok: false, error: 'limit' });
		expect(getItemCount(c.id)).toBe(MAX_ITEMS_PER_COLLECTION);
	});

	it('renames an item or moves it, keeping its entries', () => {
		const c = collection();
		const kirin = item(c, 'Kirin', 'Trials');
		item(c, 'Ixion', 'Hunts');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);

		expect(updateItem('g1', kirin.id, { name: 'ixion' })).toEqual({ ok: false, error: 'duplicate' });
		const moved = updateItem('g1', kirin.id, { name: 'Kirin (Gold)', category: 'hunts' });
		expect(moved.ok && moved.value).toMatchObject({
			name: 'Kirin (Gold)',
			name_key: 'kirin (gold)',
			category: 'Hunts',
		});
		expect(updateItem('g1', kirin.id, { name: 'KIRIN (GOLD)' }).ok).toBe(true);
		expect(getObtainedItemIds(c.id, 'u1')).toEqual(new Set([kirin.id]));
		expect(updateItem('g2', kirin.id, { name: 'Stolen' })).toEqual({ ok: false, error: 'not_found' });
		// Named with its collection (the dashboard's edit, B8f), another collection's item isn't found.
		const other = collection('Other');
		expect(updateItem('g1', kirin.id, { name: 'Stolen' }, other.id)).toEqual({ ok: false, error: 'not_found' });
		expect(updateItem('g1', kirin.id, { name: 'Kirin (Gold)' }, kirin.collection_id).ok).toBe(true);
	});

	it('deletes an item with everyone’s entry for it, and nothing else', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		markObtained('g1', kirin.id, 'u2', 'u2', 1);
		markObtained('g1', ixion.id, 'u1', 'u1', 1);

		expect(deleteItem('g2', kirin.id)).toBe(false);
		expect(deleteItem('g1', kirin.id)).toBe(true);
		expect(getItems(c.id).map((i) => i.name)).toEqual(['Ixion']);
		expect(getCollectionEntries(c.id)).toEqual([expect.objectContaining({ item_id: ixion.id, user_id: 'u1' })]);
		expect(getMembers(c.id).map((m) => m.user_id)).toEqual(['u1', 'u2']);
		expect(deleteItem('g1', kirin.id)).toBe(false);
	});
});

describe('deleteItems', () => {
	it("deletes several of one collection's items with everyone's entries, telling its pages once", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		const fox = item(c, 'Fox');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		markObtained('g1', fox.id, 'u1', 'u1', 1);
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		expect(deleteItems('g1', c.id, [kirin.id, ixion.id])).toBe(2);
		stop();

		expect(getItems(c.id).map((i) => i.name)).toEqual(['Fox']);
		expect(getCollectionEntries(c.id).map((e) => e.item_id)).toEqual([fox.id]);
		expect(told).toBe(1);
	});

	it("skips another collection's items and those gone already, telling no one when nothing went", () => {
		const c = collection();
		const other = collection('Other');
		const kirin = item(c, 'Kirin');
		const theirs = item(other, 'Theirs');
		deleteItem('g1', kirin.id);
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		expect(deleteItems('g1', c.id, [kirin.id, theirs.id])).toBe(0);
		stop();

		expect(getItems(other.id).map((i) => i.name)).toEqual(['Theirs']);
		expect(told).toBe(0);
	});

	it("is undefined for a collection that isn't in the server", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');

		expect(deleteItems('g2', c.id, [kirin.id])).toBeUndefined();
		expect(getItems(c.id)).toHaveLength(1);
	});
});

describe('getObtainedCounts', () => {
	it("counts who has each of a collection's items, leaving out those no one has", () => {
		const c = collection();
		const other = collection('Other');
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		const theirs = item(other, 'Theirs');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		markObtained('g1', kirin.id, 'u2', 'u2', 1);
		markObtained('g1', theirs.id, 'u1', 'u1', 1);

		expect(getObtainedCounts(c.id)).toEqual(new Map([[kirin.id, 2]]));
		expect(getObtainedCounts(c.id).get(ixion.id)).toBeUndefined();
	});
});

describe('importItems', () => {
	it('adds new items in order, counting repeats and those over the limit', () => {
		const c = collection();
		item(c, 'Kirin');
		const result = importItems('g1', c.id, [
			{ name: '  ', category: 'Trials' },
			{ name: 'kirin', category: 'Trials' },
			{ name: 'Ixion', category: 'Hunts' },
			{ name: 'IXION', category: 'Hunts' },
			{ name: 'Phoenix', category: '' },
		]);
		expect(result).toEqual({ added: 2, duplicates: 2, overLimit: 0, invalid: 1 });
		expect(getItems(c.id).map((i) => [i.name, i.category])).toEqual([
			['Kirin', 'Trials'],
			['Ixion', 'Hunts'],
			['Phoenix', 'Other'],
		]);
	});

	it('fills the collection and counts the rest as over the limit', () => {
		const c = collection();
		importItems(
			'g1',
			c.id,
			Array.from({ length: MAX_ITEMS_PER_COLLECTION - 1 }, (_, i) => ({ name: `Item ${i}`, category: 'All' })),
		);
		expect(
			importItems('g1', c.id, [
				{ name: 'Last', category: 'All' },
				{ name: 'Too many', category: 'All' },
				{ name: 'Item 0', category: 'All' },
			]),
		).toEqual({ added: 1, duplicates: 1, overLimit: 1, invalid: 0 });
	});

	it("imports nothing into another server's collection", () => {
		const c = collection();
		expect(importItems('g2', c.id, [{ name: 'Kirin', category: 'x' }])).toBeUndefined();
		expect(getItemCount(c.id)).toBe(0);
	});
});

describe('members and entries', () => {
	it('joins once, keeping the first join time', () => {
		const c = collection();
		expect(joinCollection('g1', c.id, 'u1', 5)).toBe(true);
		expect(joinCollection('g1', c.id, 'u1', 9)).toBe(false);
		expect(isCollectionMember(c.id, 'u1')).toBe(true);
		expect(getMembers(c.id)).toEqual([{ collection_id: c.id, user_id: 'u1', joined_at: 5 }]);
	});

	it("counts a collection's members, and not another's", () => {
		const c = collection();
		const other = collection('Minions');
		joinCollection('g1', c.id, 'u1', 1);
		joinCollection('g1', c.id, 'u2', 2);
		joinCollection('g1', other.id, 'u3', 3);

		expect(getMemberCount(c.id)).toBe(2);
		expect(getMemberCount(other.id)).toBe(1);
	});

	it('marks an item obtained once, joining the member, and records who changed it', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		expect(markObtained('g1', kirin.id, 'u1', 'mod1', 7)).toBe(true);
		expect(markObtained('g1', kirin.id, 'u1', 'u1', 8)).toBe(false);
		expect(isCollectionMember(c.id, 'u1')).toBe(true);
		expect(getCollectionEntries(c.id)).toEqual([
			{ item_id: kirin.id, user_id: 'u1', obtained_at: 7, updated_by: 'mod1' },
		]);
	});

	it('marks an item missing, still joining a member who never had it', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		expect(markMissing('g1', kirin.id, 'u2', 3)).toBe(false);
		expect(isCollectionMember(c.id, 'u2')).toBe(true);
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		expect(markMissing('g1', kirin.id, 'u1', 4)).toBe(true);
		expect(getObtainedItemIds(c.id, 'u1')).toEqual(new Set());
	});

	it('lists the members missing an item, longest-standing first', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		joinCollection('g1', c.id, 'late', 30);
		joinCollection('g1', c.id, 'early', 10);
		markObtained('g1', kirin.id, 'has', 'has', 20);
		joinCollection('g1', collection('Other').id, 'elsewhere', 1);
		expect(getMembersMissing(kirin)).toEqual(['early', 'late']);
	});

	it('gives the items a member has in one collection only', () => {
		const mounts = collection();
		const minions = collection('Minions');
		const kirin = item(mounts, 'Kirin');
		item(mounts, 'Ixion');
		const wind = item(minions, 'Wind-up');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		markObtained('g1', wind.id, 'u1', 'u1', 1);
		expect(getObtainedItemIds(mounts.id, 'u1')).toEqual(new Set([kirin.id]));
	});

	it("writes nothing for an item or collection that's gone or in another server", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		deleteItem('g1', kirin.id);
		expect(markObtained('g1', kirin.id, 'u1', 'u1', 1)).toBeUndefined();
		expect(markMissing('g1', kirin.id, 'u1', 1)).toBeUndefined();
		expect(markObtained('g2', ixion.id, 'u1', 'u1', 1)).toBeUndefined();
		expect(joinCollection('g2', c.id, 'u1', 1)).toBeUndefined();
		expect(leaveCollection('g2', c.id, 'u1')).toBeUndefined();
		expect(rowCount('collection_members')).toBe(0);

		deleteCollection('g1', c.id);
		expect(markObtained('g1', ixion.id, 'u1', 'u1', 1)).toBeUndefined();
		expect(joinCollection('g1', c.id, 'u1', 1)).toBeUndefined();
		expect(rowCount('collection_members')).toBe(0);
		expect(rowCount('collection_entries')).toBe(0);
	});

	it('leaving takes the member and their entries out of that collection only', () => {
		const mounts = collection();
		const minions = collection('Minions');
		const kirin = item(mounts, 'Kirin');
		const wind = item(minions, 'Wind-up');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		markObtained('g1', kirin.id, 'u2', 'u2', 1);
		markObtained('g1', wind.id, 'u1', 'u1', 1);

		expect(leaveCollection('g1', mounts.id, 'u1')).toBe(true);
		expect(isCollectionMember(mounts.id, 'u1')).toBe(false);
		expect(getCollectionEntries(mounts.id).map((e) => e.user_id)).toEqual(['u2']);
		expect(getObtainedItemIds(minions.id, 'u1')).toEqual(new Set([wind.id]));
		expect(leaveCollection('g1', mounts.id, 'u1')).toBe(false);
	});
});

describe('takeOutMember', () => {
	it('takes the member out with their entries in that collection only, counting the entries', () => {
		const mounts = collection();
		const minions = collection('Minions');
		const kirin = item(mounts, 'Kirin');
		const ixion = item(mounts, 'Ixion');
		const wind = item(minions, 'Wind-up');
		joinCollection('g1', mounts.id, 'u1', 5);
		markObtained('g1', kirin.id, 'u1', 'u1', 6);
		markObtained('g1', ixion.id, 'u1', 'mod1', 6);
		markObtained('g1', kirin.id, 'u2', 'u2', 6);
		markObtained('g1', wind.id, 'u1', 'u1', 6);

		expect(takeOutMember('g1', mounts.id, 'u1', 5)).toBe(2);
		expect(isCollectionMember(mounts.id, 'u1')).toBe(false);
		expect(getCollectionEntries(mounts.id).map((e) => e.user_id)).toEqual(['u2']);
		expect(getObtainedItemIds(minions.id, 'u1')).toEqual(new Set([wind.id]));
	});

	it('takes out a member with no entries, counting none', () => {
		const c = collection();
		joinCollection('g1', c.id, 'u1', 5);

		expect(takeOutMember('g1', c.id, 'u1', 5)).toBe(0);
		expect(isCollectionMember(c.id, 'u1')).toBe(false);
	});

	// The page named them by when they joined; one who left and joined again is someone else's column.
	it('changes nothing for a member not in it, or in it since another time', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		markObtained('g1', kirin.id, 'u1', 'u1', 7);

		expect(takeOutMember('g1', c.id, 'u1', 5)).toBe('not-member');
		expect(takeOutMember('g1', c.id, 'u2', 5)).toBe('not-member');
		expect(isCollectionMember(c.id, 'u1')).toBe(true);
		expect(getCollectionEntries(c.id)).toHaveLength(1);
	});

	it("changes nothing for a collection that's gone or in another server", () => {
		const c = collection();
		joinCollection('g1', c.id, 'u1', 5);

		expect(takeOutMember('g2', c.id, 'u1', 5)).toBeUndefined();
		expect(isCollectionMember(c.id, 'u1')).toBe(true);
		deleteCollection('g1', c.id);
		expect(takeOutMember('g1', c.id, 'u1', 5)).toBeUndefined();
	});
});

describe('applyEntryChanges', () => {
	it("applies a batch of the member's ticks, with updated_by the member", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		markObtained('g1', ixion.id, 'u1', 'mod1', 1);

		expect(applyEntryChanges('g1', c.id, 'u1', [kirin.id], [ixion.id], 7)).toEqual({ changed: 2, skipped: 0 });
		expect(getCollectionEntries(c.id)).toEqual([
			{ item_id: kirin.id, user_id: 'u1', obtained_at: 7, updated_by: 'u1' },
		]);
		expect(getMembers(c.id)).toEqual([{ collection_id: c.id, user_id: 'u1', joined_at: 1 }]);
	});

	// B6f (the owner's call, 2026-12-06): the page's Join button joins, not a first tick.
	it("refuses a batch from a member who hasn't joined, writing nothing and joining no one", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');

		expect(applyEntryChanges('g1', c.id, 'u2', [kirin.id], [], 9)).toBe('not-joined');

		expect(rowCount('collection_members')).toBe(0);
		expect(rowCount('collection_entries')).toBe(0);
	});

	it('counts only what changed, not items already as asked', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);

		expect(applyEntryChanges('g1', c.id, 'u1', [kirin.id], [ixion.id], 2)).toEqual({ changed: 0, skipped: 0 });
		expect(getCollectionEntries(c.id)[0]?.obtained_at).toBe(1);
	});

	// A page loaded before a command changed another item sends only what it
	// ticked: the command's change stays.
	it('leaves items the batch does not name, so a stale page undoes nothing made meanwhile', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		markObtained('g1', ixion.id, 'u1', 'u1', 5);

		applyEntryChanges('g1', c.id, 'u1', [kirin.id], [], 6);

		expect(getObtainedItemIds(c.id, 'u1')).toEqual(new Set([kirin.id, ixion.id]));
	});

	it('skips and counts items deleted since, or in another collection or server, writing nothing for them', () => {
		const mounts = collection();
		const minions = collection('Minions');
		const elsewhere = collection('Mounts', 'g2');
		const kirin = item(mounts, 'Kirin');
		const gone = item(mounts, 'Ixion');
		const wind = item(minions, 'Wind-up');
		const theirs = item(elsewhere, 'Kirin');
		deleteItem('g1', gone.id);
		joinCollection('g1', mounts.id, 'u1', 1);

		expect(applyEntryChanges('g1', mounts.id, 'u1', [kirin.id, gone.id, wind.id], [theirs.id, 9999], 3)).toEqual({
			changed: 1,
			skipped: 4,
		});
		expect(getCollectionEntries(mounts.id).map((e) => e.item_id)).toEqual([kirin.id]);
		expect(getCollectionEntries(minions.id)).toEqual([]);
		expect(getCollectionEntries(elsewhere.id)).toEqual([]);
	});

	it('refuses a member who left the collection, as /collection leave or a moderator took them out', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		leaveCollection('g1', c.id, 'u1');

		expect(applyEntryChanges('g1', c.id, 'u1', [kirin.id], [], 2)).toBe('not-joined');
		expect(rowCount('collection_entries')).toBe(0);
	});

	it("writes nothing for a collection that's gone or in another server", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');

		expect(applyEntryChanges('g2', c.id, 'u1', [kirin.id], [], 1)).toBeUndefined();
		deleteCollection('g1', c.id);
		expect(applyEntryChanges('g1', c.id, 'u1', [kirin.id], [], 1)).toBeUndefined();
		expect(rowCount('collection_members')).toBe(0);
		expect(rowCount('collection_entries')).toBe(0);
	});
});

// Decision 0024: a moderator's Save on the dashboard.
describe('applyModeratorEntryChanges', () => {
	it('records the moderator on items marked obtained, and gives the ids it changed', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		const fox = item(c, 'Fox');
		const gone = item(c, 'Lynx');
		deleteItem('g1', gone.id);
		markObtained('g1', ixion.id, 'u1', 'u1', 1);
		markObtained('g1', fox.id, 'u1', 'u1', 1);

		expect(applyModeratorEntryChanges('g1', c.id, 'u1', 'mod1', [kirin.id, fox.id, gone.id], [ixion.id], 7)).toEqual({
			obtained: [kirin.id],
			missing: [ixion.id],
			skipped: 1,
		});
		expect(getCollectionEntries(c.id)).toEqual([
			{ item_id: kirin.id, user_id: 'u1', obtained_at: 7, updated_by: 'mod1' },
			{ item_id: fox.id, user_id: 'u1', obtained_at: 1, updated_by: 'u1' },
		]);
	});

	// The dashboard edits only members who joined; joining stays the member's act.
	it("refuses someone who isn't in the collection, writing nothing and joining no one", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');

		expect(applyModeratorEntryChanges('g1', c.id, 'u2', 'mod1', [kirin.id], [], 9)).toBe('not-joined');
		expect(rowCount('collection_members')).toBe(0);
		expect(rowCount('collection_entries')).toBe(0);
	});

	it('writes nothing for a collection in another server', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		joinCollection('g1', c.id, 'u1', 1);

		expect(applyModeratorEntryChanges('g2', c.id, 'u1', 'mod1', [kirin.id], [], 2)).toBeUndefined();
		expect(rowCount('collection_entries')).toBe(0);
	});
});

describe("telling a collection's open pages", () => {
	const stops: (() => void)[] = [];
	afterEach(() => {
		for (const stop of stops.splice(0)) stop();
	});
	// How many times each collection's pages were told while `write` ran.
	function toldDuring(ids: number[], write: () => unknown): number[] {
		const counts = ids.map(() => 0);
		ids.forEach((id, index) => stops.push(onChange(collectionTopic(id), () => counts[index]!++)));
		write();
		return counts;
	}

	it('tells after each write that changes what the page shows', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const writes: [string, () => unknown][] = [
			['rename', () => renameCollection('g1', c.id, 'Mounts')],
			['add an item', () => addItem('g1', c.id, { name: 'Fox', category: 'Hunts' })],
			['import', () => importItems('g1', c.id, [{ name: 'Ixion', category: 'Trials' }])],
			['edit an item', () => updateItem('g1', kirin.id, { name: 'Kirin (Shinryu)' })],
			['join', () => joinCollection('g1', c.id, 'u1', 1)],
			['take out', () => takeOutMember('g1', c.id, 'u1', 1)],
			['tick', () => markObtained('g1', kirin.id, 'u1', 'u1', 1)],
			['untick', () => markMissing('g1', kirin.id, 'u1', 1)],
			['tick from the page', () => applyEntryChanges('g1', c.id, 'u1', [kirin.id], [], 1)],
			['leave', () => leaveCollection('g1', c.id, 'u1')],
			['delete an item', () => deleteItem('g1', kirin.id)],
			['delete the collection', () => deleteCollection('g1', c.id)],
		];
		for (const [name, write] of writes) expect([name, toldDuring([c.id], write)]).toEqual([name, [1]]);
	});

	it('tells every collection in the server when the bot leaves it, and no other', () => {
		const mounts = collection();
		const minions = collection('Minions');
		const theirs = collection('Theirs', 'g2');

		expect(toldDuring([mounts.id, minions.id, theirs.id], () => deleteGuildCollections('g1'))).toEqual([1, 1, 0]);
	});

	it("tells a member's first tick, which joins them, though it changes no entry", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');

		expect(toldDuring([c.id], () => markMissing('g1', kirin.id, 'u1', 1))).toEqual([1]);
	});

	it("doesn't tell a write that changed nothing, or found nothing to change", () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const fox = item(c, 'Fox');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		const writes: [string, () => unknown][] = [
			['tick again', () => markObtained('g1', kirin.id, 'u1', 'u1', 2)],
			['untick what they lack', () => markMissing('g1', fox.id, 'u1', 2)],
			['a batch changing nothing', () => applyEntryChanges('g1', c.id, 'u1', [kirin.id], [], 2)],
			['a batch of foreign ids', () => applyEntryChanges('g1', c.id, 'u2', [999], [], 2)],
			['join again', () => joinCollection('g1', c.id, 'u1', 2)],
			['leave when not in it', () => leaveCollection('g1', c.id, 'u2')],
			['take out one in it since another time', () => takeOutMember('g1', c.id, 'u1', 99)],
			['import only duplicates', () => importItems('g1', c.id, [{ name: 'Kirin', category: 'Trials' }])],
			['a duplicate item', () => addItem('g1', c.id, { name: 'kirin', category: 'Trials' })],
			['from another server', () => renameCollection('g2', c.id, 'Mine')],
			['an item from another server', () => deleteItem('g2', kirin.id)],
			[
				'an edit to the same name and category',
				() => updateItem('g1', kirin.id, { name: 'Kirin', category: 'trials' }),
			],
		];
		for (const [name, write] of writes) expect([name, toldDuring([c.id], write)]).toEqual([name, [0]]);
	});

	it('tells only after the write is in the database', () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		let seen: number[] = [];
		stops.push(onChange(collectionTopic(c.id), () => (seen = [...getObtainedItemIds(c.id, 'u1')])));

		markObtained('g1', kirin.id, 'u1', 'u1', 1);

		expect(seen).toEqual([kirin.id]);
	});
});

describe('who sees usernames (decision 0021)', () => {
	it('is the owner alone until set: Manage Server off, no roles', () => {
		expect(getUsernameSettings('g1')).toEqual({ manageServer: false, roleIds: [] });
	});

	it('replaces the settings whole, roles in the order given, each once', () => {
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r1', 'r2'] });
		const saved = setUsernameSettings('g1', { manageServer: false, roleIds: ['r3', 'r1', 'r3'] });

		expect(saved).toEqual({ ok: true, value: { manageServer: false, roleIds: ['r3', 'r1'] } });
		expect(getUsernameSettings('g1')).toEqual({ manageServer: false, roleIds: ['r3', 'r1'] });
	});

	it('keeps each server to its own', () => {
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r1'] });

		expect(getUsernameSettings('g2')).toEqual({ manageServer: false, roleIds: [] });
	});

	it(`refuses more than ${MAX_USERNAME_ROLES} roles, keeping what was there`, () => {
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r1'] });
		const roleIds = Array.from({ length: MAX_USERNAME_ROLES + 1 }, (_, i) => `r${i}`);

		expect(setUsernameSettings('g1', { manageServer: false, roleIds })).toEqual({
			ok: false,
			error: 'too-many-roles',
		});
		expect(setUsernameSettings('g2', { manageServer: false, roleIds: roleIds.slice(1) }).ok).toBe(true);
		expect(getUsernameSettings('g1')).toEqual({ manageServer: true, roleIds: ['r1'] });
	});

	it('takes a deleted role off the list, leaving the rest', () => {
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r1', 'r2'] });

		removeUsernameRole('r1');

		expect(getUsernameSettings('g1')).toEqual({ manageServer: true, roleIds: ['r2'] });
	});

	it("deletes the server's settings with its collections when the bot leaves it, and no other server's", () => {
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r1'] });
		setUsernameSettings('g2', { manageServer: true, roleIds: ['r2'] });

		deleteGuildCollections('g1');

		expect(getUsernameSettings('g1')).toEqual({ manageServer: false, roleIds: [] });
		expect(getUsernameSettings('g2')).toEqual({ manageServer: true, roleIds: ['r2'] });
	});
});

describe('__resetForTests', () => {
	it('clears the collection tables', () => {
		const c = collection();
		markObtained('g1', item(c, 'Kirin').id, 'u1', 'u1', 1);
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r1'] });
		__resetForTests();
		for (const table of [
			'collections',
			'collection_items',
			'collection_members',
			'collection_entries',
			'collection_guild_settings',
			'collection_username_roles',
		]) {
			expect(rowCount(table)).toBe(0);
		}
	});
});
