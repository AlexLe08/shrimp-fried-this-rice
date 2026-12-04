import { describe, it, expect } from 'vitest';
import { embedLength, type APIEmbed } from 'discord.js';
import { EMBED_LIMITS, buildCatalogEmbed, buildProgressEmbed } from '../../src/collections/embeds.ts';
import type { CollectionItem } from '../../src/collections/storage.ts';

function item(id: number, name: string, category = 'Trials'): CollectionItem {
	return { id, collection_id: 1, name, name_key: name.toLowerCase(), category, sort_order: id };
}

// `count` items spread over `categories` categories, in order.
function many(count: number, { categories = 1, nameLength = 10 } = {}): CollectionItem[] {
	const perCategory = Math.ceil(count / categories);
	return Array.from({ length: count }, (_, i) =>
		item(i + 1, `Item ${i + 1} `.padEnd(nameLength, 'x'), `Category ${Math.floor(i / perCategory) + 1}`),
	);
}

function expectWithinLimits(embed: APIEmbed) {
	expect(embedLength(embed)).toBeLessThanOrEqual(EMBED_LIMITS.total);
	expect(embed.title?.length ?? 0).toBeLessThanOrEqual(EMBED_LIMITS.title);
	expect(embed.description?.length ?? 0).toBeLessThanOrEqual(EMBED_LIMITS.description);
	const fields = embed.fields ?? [];
	expect(fields.length).toBeLessThanOrEqual(EMBED_LIMITS.fields);
	for (const field of fields) {
		expect(field.name.length).toBeGreaterThan(0);
		expect(field.name.length).toBeLessThanOrEqual(EMBED_LIMITS.fieldName);
		expect(field.value.length).toBeGreaterThan(0);
		expect(field.value.length).toBeLessThanOrEqual(EMBED_LIMITS.fieldValue);
	}
}

// Every item named or counted, across the fields: what the embed accounts for.
function shownLines(embed: APIEmbed): string[] {
	return (embed.fields ?? []).flatMap((field) => field.value.split('\n'));
}

const progress = (items: CollectionItem[], obtained: number[] = [], extra: { category?: string } = {}) =>
	buildProgressEmbed({
		collectionName: 'FF14 Mounts',
		memberName: 'Alex',
		joined: true,
		items,
		obtained: new Set(obtained),
		...extra,
	}).toJSON();

describe('buildProgressEmbed', () => {
	it('lists obtained and missing items by category, with counts', () => {
		const embed = progress([item(1, 'Kirin'), item(2, 'Ifrit'), item(3, 'Fat Chocobo', 'Shop')], [1, 3]);

		expect(embed.title).toBe('Alex · FF14 Mounts');
		expect(embed.description).toBe('**2 / 3** obtained');
		expect(embed.fields).toEqual([
			{ name: 'Trials · 1 / 2', value: '✅ Kirin\n❌ Ifrit' },
			{ name: 'Shop · 1 / 1', value: '✅ Fat Chocobo' },
		]);
		expect(embed.footer).toBeUndefined();
	});

	it('names the category in the title when one is chosen', () => {
		const embed = progress([item(1, 'Kirin')], [], { category: 'Trials' });
		expect(embed.title).toBe('Alex · FF14 Mounts · Trials');
	});

	it("says a member hasn't joined, everything then showing as missing", () => {
		const embed = buildProgressEmbed({
			collectionName: 'FF14 Mounts',
			memberName: 'Sam',
			joined: false,
			items: [item(1, 'Kirin')],
			obtained: new Set(),
		}).toJSON();
		expect(embed.description).toBe(
			"**0 / 1** obtained\nSam hasn't joined this collection, so everything shows as missing.",
		);
		expect(embed.fields).toEqual([{ name: 'Trials · 0 / 1', value: '❌ Kirin' }]);
	});

	it('says a collection has no items yet', () => {
		const embed = progress([]);
		expect(embed.description).toBe(
			'**0 / 0** obtained\nNo items yet: a moderator adds them with `/collectionadmin item add`.',
		);
		expect(embed.fields).toBeUndefined();
	});

	it('escapes markdown in names', () => {
		const embed = buildProgressEmbed({
			collectionName: '*Mounts*',
			memberName: '__alex__',
			joined: true,
			items: [item(1, 'Lord of *Verminion*', 'Gold_Saucer')],
			obtained: new Set(),
		}).toJSON();
		expect(embed.title).toBe('\\_\\_alex\\_\\_ · \\*Mounts\\*');
		expect(embed.fields).toEqual([{ name: 'Gold\\_Saucer · 0 / 1', value: '❌ Lord of \\*Verminion\\*' }]);
	});

	it('splits a category longer than one field across several', () => {
		const items = many(90, { nameLength: 30 });
		const embed = progress(items);

		expectWithinLimits(embed);
		expect(embed.fields!.map((field) => field.name)).toEqual([
			'Category 1 · 0 / 90',
			'Category 1 (2)',
			'Category 1 (3)',
		]);
		expect(shownLines(embed)).toHaveLength(90);
	});

	it('counts obtained items rather than naming them when everything does not fit', () => {
		const items = many(200, { categories: 4, nameLength: 30 });
		const obtained = items.filter((_, i) => i % 2 === 0).map((i) => i.id);
		const embed = progress(items, obtained);

		expectWithinLimits(embed);
		expect(embed.description).toContain('Obtained items are counted, not named, to fit: pick a `category`');
		expect(embed.fields![0]!.value.split('\n')[0]).toBe('✅ 25 obtained');
		const lines = shownLines(embed);
		expect(lines.filter((line) => line.startsWith('❌'))).toHaveLength(100);
		expect(embed.footer).toBeUndefined();
	});

	it('says All N obtained for a category with nothing missing', () => {
		const items = [item(999, 'Kirin', 'Done'), ...many(150, { nameLength: 40 })];
		const embed = progress(items, [999]);

		expectWithinLimits(embed);
		expect(shownLines(embed)).toContain('✅ All 1 obtained');
	});

	it("doesn't name the category option again when a category is already chosen", () => {
		const embed = progress(many(200, { nameLength: 30 }), [1], { category: 'Category 1' });
		expect(embed.description).toContain('Obtained items are counted, not named, to fit.');
		expect(embed.description).not.toContain('pick a `category`');
		expect(embed.footer?.text).toMatch(/^…and \d+ more not shown\.$/);
	});

	it('cuts 500 items with 80-character names short, saying how many were left out', () => {
		const items = many(500, { categories: 20, nameLength: 80 });
		const embed = progress(items, [1, 2, 3]);

		expectWithinLimits(embed);
		const counted = shownLines(embed).reduce((sum, line) => {
			const obtained = /^✅ (?:All )?(\d+) obtained$/.exec(line);
			return sum + (obtained ? Number(obtained[1]) : 1);
		}, 0);
		const leftOut = Number(/^…and (\d+) more not shown\./.exec(embed.footer!.text)![1]);
		expect(counted + leftOut).toBe(500);
		expect(embed.footer!.text).toContain('Pick one with the category option');
	});

	it('stays within 25 fields with many small categories', () => {
		const items = many(100, { categories: 100 });
		const embed = progress(items);

		expectWithinLimits(embed);
		expect(embed.fields).toHaveLength(25);
		expect(embed.footer!.text).toMatch(/^…and 75 more not shown\./);
	});

	it('stays within the limits with long names everywhere', () => {
		const long = 'W'.repeat(50);
		const items = Array.from({ length: 500 }, (_, i) => item(i + 1, `*${i}*`.padEnd(80, '_'), `${long}${i % 30}`));
		const embed = buildProgressEmbed({
			collectionName: '_'.repeat(50),
			memberName: '*'.repeat(32),
			joined: false,
			items,
			obtained: new Set(items.filter((_, i) => i % 3 === 0).map((i) => i.id)),
		}).toJSON();
		expectWithinLimits(embed);
	});
});

describe('buildCatalogEmbed', () => {
	it("lists a collection's items by category", () => {
		const embed = buildCatalogEmbed({
			collectionName: 'FF14 Mounts',
			items: [item(1, 'Kirin'), item(2, 'Ifrit'), item(3, 'Fat Chocobo', 'Shop')],
		}).toJSON();

		expect(embed.title).toBe('FF14 Mounts');
		expect(embed.description).toBe('3 items in 2 categories');
		expect(embed.fields).toEqual([
			{ name: 'Trials · 2', value: 'Kirin\nIfrit' },
			{ name: 'Shop · 1', value: 'Fat Chocobo' },
		]);
	});

	it('shows headings, lists and masked links in names as typed', () => {
		const embed = buildCatalogEmbed({
			collectionName: '# Mounts',
			items: [
				item(1, '# Raid', '- Shop'),
				item(2, '- Foo', '- Shop'),
				item(3, '1. Foo', '- Shop'),
				item(4, '[x](https://e.com)', '- Shop'),
			],
		}).toJSON();

		expect(embed.title).toBe('\\# Mounts');
		expect(embed.fields).toEqual([
			{ name: '\\- Shop · 4', value: '\\# Raid\n\\- Foo\n1\\. Foo\n\\[x](https://e.com)' },
		]);
	});

	it('counts one item in one category', () => {
		const embed = buildCatalogEmbed({ collectionName: 'Mounts', items: [item(1, 'Kirin')] }).toJSON();
		expect(embed.description).toBe('1 item in 1 category');
	});

	it('shows one category with its count', () => {
		const embed = buildCatalogEmbed({
			collectionName: 'FF14 Mounts',
			items: [item(1, 'Kirin'), item(2, 'Ifrit')],
			category: 'Trials',
		}).toJSON();
		expect(embed.title).toBe('FF14 Mounts · Trials');
		expect(embed.description).toBe('2 items');
	});

	it('says a collection has no items yet', () => {
		const embed = buildCatalogEmbed({ collectionName: 'FF14 Mounts', items: [] }).toJSON();
		expect(embed.description).toBe('No items yet: a moderator adds them with `/collectionadmin item add`.');
	});

	it('cuts 500 items with 80-character names short, pointing to the category option', () => {
		const embed = buildCatalogEmbed({
			collectionName: 'FF14 Mounts',
			items: many(500, { categories: 40, nameLength: 80 }),
		}).toJSON();

		expectWithinLimits(embed);
		const leftOut = Number(/^…and (\d+) more not shown\./.exec(embed.footer!.text)![1]);
		expect(shownLines(embed).length + leftOut).toBe(500);
		expect(embed.footer!.text).toContain('Pick one with the category option');
	});

	it('cuts one long category without pointing to the option already used', () => {
		const embed = buildCatalogEmbed({
			collectionName: 'FF14 Mounts',
			items: many(500, { nameLength: 80 }),
			category: 'Category 1',
		}).toJSON();

		expectWithinLimits(embed);
		expect(embed.footer!.text).toMatch(/^…and \d+ more not shown\.$/);
	});

	it('fits a moderate list in full', () => {
		const embed = buildCatalogEmbed({ collectionName: 'FF14 Mounts', items: many(200, { categories: 10 }) }).toJSON();
		expectWithinLimits(embed);
		expect(shownLines(embed)).toHaveLength(200);
		expect(embed.footer).toBeUndefined();
	});
});
