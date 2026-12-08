import { describe, expect, it, vi } from 'vitest';
import { catalogProblemText, createCollection, deleteCollection, loadCatalog } from '../src/catalog.ts';

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('the catalog client (B8e)', () => {
	it('reads a catalog, refusing one in another shape', async () => {
		const catalog = {
			collection: { id: 7, name: 'FF14 Mounts' },
			categories: ['Trials'],
			items: [{ id: 11, name: 'Kirin', category: 'Trials' }],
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
