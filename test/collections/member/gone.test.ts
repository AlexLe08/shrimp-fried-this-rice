import { describe, it, expect, beforeEach, vi } from 'vitest';
import collectionCommand from '../../../src/collections/commands/collection.ts';
import { addItem, createCollection } from '../../../src/collections/storage.ts';
import { __resetForTests } from '../../../src/core/database.ts';
import { createMockInteraction, replyContent } from '../../mockInteraction.ts';

// A moderator's delete landing between the lookup and the change: storage
// then answers undefined. The two run in one tick, so it can only be staged
// by mocking storage's writes, which is why this has its own file.
vi.mock('../../../src/collections/storage.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../../src/collections/storage.ts')>()),
	markObtained: () => undefined,
	markMissing: () => undefined,
	joinCollection: () => undefined,
}));

beforeEach(() => {
	__resetForTests();
	const mounts = createCollection('g1', 'FF14 Mounts', 0);
	if (!mounts.ok) throw new Error(mounts.error);
	addItem('g1', mounts.value.id, { name: 'Kirin', category: '' });
});

async function run(subcommand: string, strings: Record<string, string> = {}) {
	const interaction = createMockInteraction({ guild: { id: 'g1' }, options: { subcommand, strings } });
	await collectionCommand.execute(interaction as never);
	return replyContent(interaction);
}

describe('/collection when what it changes was deleted meanwhile', () => {
	it.each(['add', 'remove'])('%s says the item is gone', async (subcommand) => {
		expect(await run(subcommand, { item: 'Kirin' })).toBe(
			'**Kirin** is no longer in **FF14 Mounts**: a moderator removed it.',
		);
	});

	it('join says the collection is gone', async () => {
		expect(await run('join')).toBe('**FF14 Mounts** is no longer in this server: a moderator deleted it.');
	});
});
