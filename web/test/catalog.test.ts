import { describe, expect, it, vi } from 'vitest';
import {
	addItem,
	catalogProblemText,
	createCollection,
	deleteCollection,
	editItem,
	importSummary,
	itemProblemText,
	loadCatalog,
	removeItems,
} from '../src/catalog.ts';

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('the catalog client (B8e)', () => {
	it('reads a catalog, refusing one in another shape', async () => {
		const catalog = {
			collection: { id: 7, name: 'FF14 Mounts' },
			categories: ['Trials'],
			items: [{ id: 11, name: 'Kirin', category: 'Trials', obtained: 1 }],
			members: 2,
		};

		expect(await loadCatalog('123', 7, answering(200, catalog) as never)).toEqual({ ok: true, value: catalog });
		expect(await loadCatalog('123', 7, answering(200, { ...catalog, members: '2' }) as never)).toEqual({
			ok: false,
			problem: 'failed',
		});
	});

	it.each([
		[401, {}, 'signed-out'],
		[404, { error: 'not-found' }, 'not-found'],
		[429, {}, 'too-many-requests'],
		[403, { error: 'timed-out' }, 'timed-out'],
		[403, { error: 'not-admin' }, 'not-admin'],
		[400, { error: 'invalid' }, 'invalid'],
		[409, { error: 'duplicate' }, 'duplicate'],
		[409, { error: 'limit' }, 'limit'],
		[409, { error: 'something new' }, 'failed'],
		[500, {}, 'failed'],
	])('reads a %i %j as %s', async (status, body, problem) => {
		expect(await createCollection('123', 'Minions', answering(status, body) as never)).toEqual({ ok: false, problem });
	});

	it("reads Cloudflare's page or no answer as the bot unreachable", async () => {
		const html = vi.fn(() => Promise.resolve(new Response('<html>', { status: 502 })));
		const down = vi.fn(() => Promise.reject(new TypeError('fetch failed')));

		expect(await deleteCollection('123', 7, html as never)).toEqual({ ok: false, problem: 'unreachable' });
		expect(await deleteCollection('123', 7, down as never)).toEqual({ ok: false, problem: 'unreachable' });
	});

	it('names the refused name, trimmed', () => {
		expect(catalogProblemText('duplicate', ' Minions ')).toBe('This server already has a collection named “Minions”.');
	});
});

describe("the catalog client's items (B8f)", () => {
	it('sends each change to its route, as JSON', async () => {
		const added = answering(200, { id: 14, name: 'Bismarck', category: 'Trials' });
		const edited = answering(200, { id: 11, name: 'Kirin', category: 'Hunts' });
		const removed = answering(200, { removed: 2 });

		expect(await addItem('123', 7, { name: 'Bismarck', category: '' }, added as never)).toEqual({
			ok: true,
			value: { id: 14, name: 'Bismarck', category: 'Trials' },
		});
		expect(await editItem('123', 7, { item: 11, category: 'hunts' }, edited as never)).toMatchObject({ ok: true });
		expect(await removeItems('123', 7, [11, 12], removed as never)).toEqual({ ok: true, value: { removed: 2 } });
		const sent = (fetchFn: ReturnType<typeof answering>) => {
			const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
			return [url, JSON.parse(init.body as string)];
		};
		expect(sent(added)).toEqual(['/api/servers/123/collections/7/items', { name: 'Bismarck', category: '' }]);
		expect(sent(edited)).toEqual(['/api/servers/123/collections/7/items/edit', { item: 11, category: 'hunts' }]);
		expect(sent(removed)).toEqual(['/api/servers/123/collections/7/items/remove', { items: [11, 12] }]);
	});

	it("words an item's refusals as about an item, and the rest as the collection's", () => {
		expect(itemProblemText('duplicate', ' Kirin ')).toBe('This collection already has an item named “Kirin”.');
		expect(itemProblemText('limit')).toBe('This collection has 500 items, the most it can hold.');
		expect(itemProblemText('invalid')).toBe("An item's name needs 1 to 80 characters, and its category at most 50.");
		expect(itemProblemText('not-admin')).toBe(catalogProblemText('not-admin'));
	});
});

describe('importSummary (B8g)', () => {
	it('words an import as the command does, naming the first lines left out and counting the rest', () => {
		expect(importSummary({ added: 0, duplicates: 0, overLimit: 0, invalid: 0, invalidLines: [] })).toEqual([
			'The file has no items: put one per row, as name,category.',
		]);
		expect(
			importSummary({
				added: 1,
				duplicates: 0,
				overLimit: 3,
				invalid: 150,
				invalidLines: Array.from({ length: 100 }, (_, i) => i + 2),
			}),
		).toEqual([
			'Added 1 item.',
			'3 items left out: a collection holds at most 500.',
			'150 rows left out for an empty or too long name or category, or a third column (put a name with a comma in double quotes): lines 2, 3, 4, 5, 6 and 145 more.',
		]);
	});
});
