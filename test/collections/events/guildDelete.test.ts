import { describe, it, expect, beforeEach } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import guildDeleteEvent from '../../../src/collections/events/guildDelete.ts';
import { addItem, createCollection, getCollections, markObtained } from '../../../src/collections/storage.ts';

beforeEach(() => {
	__resetForTests();
});

function collectionWithEntry(guildId: string) {
	const collection = createCollection(guildId, 'FF14 Mounts', 1);
	if (!collection.ok) throw new Error(collection.error);
	const item = addItem(guildId, collection.value.id, { name: 'Kirin', category: '' });
	if (!item.ok) throw new Error(item.error);
	markObtained(guildId, item.value.id, 'u1', 'u1', 1);
	return collection.value;
}

describe('guildDelete event (collections)', () => {
	it("deletes the server's collections when the bot leaves it, and no other server's", () => {
		collectionWithEntry('g1');
		const other = collectionWithEntry('g2');

		guildDeleteEvent.execute({ id: 'g1' } as never);

		expect(getCollections('g1')).toEqual([]);
		expect(getCollections('g2').map((c) => c.id)).toEqual([other.id]);
	});
});
