import { describe, expect, it, vi } from 'vitest';
import {
	decodeTicks,
	isViewerPage,
	joinCollection,
	loadCollections,
	memberLabel,
	sendTicks,
} from '../src/collections.ts';

/** Bytes as the bot sends them (encodeTicks in src/dashboard/collectionsApi.ts, whose test pins the format). */
const base64 = (...bytes: number[]) => btoa(String.fromCharCode(...bytes));

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('decodeTicks', () => {
	it('reads bit i % 8 of byte i / 8 as item i', () => {
		expect(decodeTicks(base64(0b11), 3)).toEqual([true, true, false]);
		expect(decodeTicks(base64(0b1000_0000, 0b1), 10)).toEqual([
			false,
			false,
			false,
			false,
			false,
			false,
			false,
			true,
			true,
			false,
		]);
	});

	it('reads a short or broken bitset as nothing ticked rather than failing', () => {
		expect(decodeTicks('', 2)).toEqual([false, false]);
		expect(decodeTicks('not base64!', 2)).toEqual([false, false]);
	});
});

describe('memberLabel', () => {
	it("is the member's name, else Unknown member by their place", () => {
		expect(memberLabel({ name: 'Bea', obtained: '' }, 0)).toBe('Bea');
		expect(memberLabel({ name: null, obtained: '' }, 2)).toBe('Unknown member 3');
	});
});

describe('loadCollections', () => {
	it("loads the server's collections", async () => {
		const collections = [{ id: 7, name: 'FF14 Mounts', items: 2, members: 1 }];
		const fetchFn = answering(200, { collections });

		expect(await loadCollections('123', fetchFn as never)).toEqual({
			ok: true,
			value: { collections, canAdmin: false },
		});
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123/collections', { cache: 'no-store' });
	});

	it('says whether the viewer may edit the catalog, and not from anything but true (B8e)', async () => {
		const admin = await loadCollections('123', answering(200, { collections: [], canAdmin: true }) as never);
		const odd = await loadCollections('123', answering(200, { collections: [], canAdmin: 'yes' }) as never);

		expect(admin).toEqual({ ok: true, value: { collections: [], canAdmin: true } });
		expect(odd).toEqual({ ok: true, value: { collections: [], canAdmin: false } });
	});

	it.each([
		[401, {}, 'signed-out'],
		[404, {}, 'not-found'],
		[429, {}, 'too-many-requests'],
		[500, {}, 'failed'],
		[200, { nope: true }, 'failed'],
	] as const)('says why for %i %j', async (status, body, problem) => {
		expect(await loadCollections('123', answering(status, body) as never)).toEqual({ ok: false, problem });
	});

	it("is unreachable for an answer that isn't the bot's JSON, or none", async () => {
		const html = vi.fn(() => Promise.resolve(new Response('<html>', { status: 502 })));
		expect(await loadCollections('123', html as never)).toEqual({ ok: false, problem: 'unreachable' });
		const down = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
		expect(await loadCollections('123', down as never)).toEqual({ ok: false, problem: 'unreachable' });
	});
});

describe('joinCollection', () => {
	it('posts to the join route and says whether the member was new', async () => {
		const fetchFn = answering(200, { joined: true });

		expect(await joinCollection('123', 7, fetchFn as never)).toEqual({ ok: true, value: { joined: true } });
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123/collections/7/join', { method: 'POST' });
	});

	it('says when the member is in timeout', async () => {
		expect(await joinCollection('123', 7, answering(403, { error: 'timed-out' }) as never)).toEqual({
			ok: false,
			problem: 'timed-out',
		});
	});
});

describe('sendTicks', () => {
	it('says when the member is no longer in the collection', async () => {
		const fetchFn = answering(403, { error: 'not-joined' });
		expect(await sendTicks('123', 7, { obtained: [1], missing: [] }, fetchFn as never)).toEqual({
			ok: false,
			problem: 'not-joined',
		});
	});

	it('posts the batch as JSON, kept alive so it outlasts a page being closed', async () => {
		const fetchFn = answering(200, { changed: 2, skipped: 0 });

		const answer = await sendTicks('123', 7, { obtained: [1], missing: [2] }, fetchFn as never);

		expect(answer).toEqual({ ok: true, value: { changed: 2, skipped: 0 } });
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123/collections/7/entries', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"obtained":[1],"missing":[2]}',
			keepalive: true,
		});
	});

	it('says when the member is in timeout, and a 403 for any other reason fails', async () => {
		expect(
			await sendTicks('123', 7, { obtained: [1], missing: [] }, answering(403, { error: 'timed-out' }) as never),
		).toEqual({ ok: false, problem: 'timed-out' });
		expect(
			await sendTicks('123', 7, { obtained: [1], missing: [] }, answering(403, { error: 'origin' }) as never),
		).toEqual({
			ok: false,
			problem: 'failed',
		});
	});
});

describe('isViewerPage', () => {
	const page = {
		you: null,
		canModerate: false,
		page: {
			collection: { id: 7, name: 'Mounts' },
			categories: ['Raids'],
			items: [{ id: 1, name: 'Ixion', category: 'Raids' }],
			members: [{ name: 'Alex', obtained: 'AQ==' }],
		},
	};

	it("takes a collection's data as the bot sends it", () => {
		expect(isViewerPage(page)).toBe(true);
		expect(isViewerPage({ ...page, you: 0, canAdmin: true, joinedAt: [5] })).toBe(true);
	});

	it.each([
		['not an object', 'page'],
		['no page', { ...page, page: undefined }],
		['you that is not a place', { ...page, you: '0' }],
		['no canModerate', { ...page, canModerate: undefined }],
		['items that are not a list', { ...page, page: { ...page.page, items: {} } }],
		['a member without their ticks', { ...page, page: { ...page.page, members: [{ name: 'Alex' }] } }],
	])('refuses %s', (_, body) => {
		expect(isViewerPage(body)).toBe(false);
	});
});
