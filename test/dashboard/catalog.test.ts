import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { onChange } from '../../src/core/liveUpdates.ts';
import {
	MAX_CATEGORY_LENGTH,
	MAX_COLLECTIONS_PER_GUILD,
	MAX_COLLECTION_NAME_LENGTH,
	MAX_ITEMS_PER_COLLECTION,
	addItem,
	collectionTopic,
	createCollection,
	getCollection,
	getCollections,
	getCollectionEntries,
	getItems,
	joinCollection,
	markObtained,
	type Collection,
} from '../../src/collections/storage.ts';
import { MAX_IMPORT_BYTES } from '../../src/collections/catalog.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { setRoles } from '../settings/roles.ts';

// The catalog's actions for a server's admins on the dashboard (B8e):
// creating, reading, renaming and deleting a collection.

const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;

beforeEach(() => {
	__resetForTests();
	// Requests here come without CF-Connecting-IP, which the app warns of once.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function signedIn(userId: string): { Cookie: string } {
	return { Cookie: `__Host-session=${startSession({ id: userId, username: 'Alex' }, NOW).token}` };
}

function collection(name = 'FF14 Mounts', guildId = 'g1'): Collection {
	const created = createCollection(guildId, name, NOW);
	if (!created.ok) throw new Error(created.error);
	return created.value;
}

/** id-admin-1111 is an admin by role, id-mod-2222 a moderator by role, id-plain-3333 a member with no right. */
function setUp(members: Record<string, boolean | 'timed out'> = {}) {
	const memberList: Record<string, boolean | 'timed out'> = {
		'id-admin-1111': false,
		'id-mod-2222': false,
		'id-plain-3333': false,
		...members,
	};
	const guild = fakeGuild(
		'g1',
		'Shrimp Hall',
		memberList,
		{},
		{ ownerId: 'id-owner-elsewhere', roles: { 'id-admin-1111': ['r-admin'], 'id-mod-2222': ['r-mod'] } },
	);
	setRoles('g1', { admin: ['r-admin'] });
	setRoles('g1', { moderator: ['r-mod'] });
	const app = createApp({
		auth,
		client: fakeClient([guild, fakeGuild('g2', 'Other', { 'id-admin-1111': true })]),
		now: () => NOW,
	});
	return { app, memberList };
}

function post(path: string, userId: string, body?: unknown, headers: Record<string, string> = {}) {
	return [
		path,
		{
			method: 'POST',
			headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json', ...headers },
			...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
		},
	] as const;
}

const names = (guildId = 'g1') => getCollections(guildId).map((c) => c.name);

describe('the collections list for an admin', () => {
	it('says an admin may edit the catalog, and a moderator not', async () => {
		const { app } = setUp();
		const list = async (userId: string) =>
			(await (await app.request('/api/servers/g1/collections', { headers: signedIn(userId) })).json()) as {
				canAdmin: boolean;
			};

		expect((await list('id-admin-1111')).canAdmin).toBe(true);
		expect((await list('id-mod-2222')).canAdmin).toBe(false);
	});

	it("offers an admin the collections page before there's one, and a plain member not", async () => {
		const { app } = setUp();
		const pages = async (userId: string) =>
			(
				(await (await app.request('/api/servers/g1', { headers: signedIn(userId) })).json()) as {
					pages: { collections: boolean };
				}
			).pages.collections;

		expect(await pages('id-admin-1111')).toBe(true);
		expect(await pages('id-plain-3333')).toBe(false);
	});
});

describe('POST /api/servers/:guildId/collections', () => {
	it('creates a collection, answering with its id and name as stored', async () => {
		const { app } = setUp();

		const response = await app.request(...post('/api/servers/g1/collections', 'id-admin-1111', { name: '  Minions ' }));

		expect(response.status).toBe(200);
		const created = (await response.json()) as { id: number; name: string };
		expect(created.name).toBe('Minions');
		expect(getCollection('g1', created.id)?.name).toBe('Minions');
	});

	it('refuses a name already taken, whatever its case, as a 409', async () => {
		const { app } = setUp();
		collection('Minions');

		const response = await app.request(...post('/api/servers/g1/collections', 'id-admin-1111', { name: 'minions' }));

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'duplicate' });
		expect(names()).toEqual(['Minions']);
	});

	it("refuses one past the server's limit as a 409", async () => {
		const { app } = setUp();
		for (let i = 0; i < MAX_COLLECTIONS_PER_GUILD; i++) collection(`Collection ${i}`);

		const response = await app.request(...post('/api/servers/g1/collections', 'id-admin-1111', { name: 'One more' }));

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'limit' });
		expect(names()).not.toContain('One more');
	});

	it.each([
		['an empty name', { name: '   ' }],
		['too long a name', { name: 'x'.repeat(MAX_COLLECTION_NAME_LENGTH + 1) }],
		['no name', {}],
		['a name that is not text', { name: 5 }],
		['no object', 'null'],
	])('refuses %s as a 400, creating nothing', async (_, body) => {
		const { app } = setUp();

		const response = await app.request(...post('/api/servers/g1/collections', 'id-admin-1111', body));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'invalid' });
		expect(names()).toEqual([]);
	});

	it('takes only JSON', async () => {
		const { app } = setUp();

		const response = await app.request(
			...post('/api/servers/g1/collections', 'id-admin-1111', 'name=Minions', {
				'content-type': 'application/x-www-form-urlencoded',
			}),
		);

		expect(response.status).toBe(415);
		expect(names()).toEqual([]);
	});

	it('answers a moderator as a stranger, creating nothing', async () => {
		const { app } = setUp();

		const response = await app.request(...post('/api/servers/g1/collections', 'id-mod-2222', { name: 'Minions' }));

		expect(response.status).toBe(404);
		expect(names()).toEqual([]);
	});

	// Decision 0012: the guard's answer is kept 30 s; a write asks Discord again.
	it('refuses an admin whose role was taken since the answer the guard kept, and says why', async () => {
		const { app } = setUp();
		await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
		setRoles('g1', { admin: [] });

		const response = await app.request(...post('/api/servers/g1/collections', 'id-admin-1111', { name: 'Minions' }));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'not-admin' });
		expect(names()).toEqual([]);
	});

	it('refuses an admin put in timeout since the answer the guard kept', async () => {
		const { app, memberList } = setUp();
		await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
		memberList['id-admin-1111'] = 'timed out';

		const response = await app.request(...post('/api/servers/g1/collections', 'id-admin-1111', { name: 'Minions' }));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'timed-out' });
		expect(names()).toEqual([]);
	});
});

describe('GET /api/servers/:guildId/collections/:collectionId/catalog', () => {
	it("gives the items in order, their categories and how many members, without anyone's entries", async () => {
		const { app } = setUp();
		const c = collection();
		const kirin = addItem('g1', c.id, { name: 'Kirin', category: 'Trials' });
		const fox = addItem('g1', c.id, { name: 'Fox', category: 'Hunts' });
		if (!kirin.ok || !fox.ok) throw new Error('items');
		joinCollection('g1', c.id, 'id-plain-3333', NOW);
		markObtained('g1', kirin.value.id, 'id-plain-3333', 'id-plain-3333', NOW);

		const response = await app.request(`/api/servers/g1/collections/${c.id}/catalog`, {
			headers: signedIn('id-admin-1111'),
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			collection: { id: c.id, name: 'FF14 Mounts' },
			categories: ['Trials', 'Hunts'],
			// How many have each, for Remove's confirmation (B8f).
			items: [
				{ id: kirin.value.id, name: 'Kirin', category: 'Trials', obtained: 1 },
				{ id: fox.value.id, name: 'Fox', category: 'Hunts', obtained: 0 },
			],
			members: 1,
		});
	});

	it("answers 404 for a collection that isn't there, or is another server's", async () => {
		const { app } = setUp();
		const theirs = collection('Theirs', 'g2');

		for (const id of [theirs.id, 999]) {
			const response = await app.request(`/api/servers/g1/collections/${id}/catalog`, {
				headers: signedIn('id-admin-1111'),
			});
			expect(response.status).toBe(404);
		}
	});
});

describe('POST /api/servers/:guildId/collections/:collectionId/rename', () => {
	it('renames it, telling open pages', async () => {
		const { app } = setUp();
		const c = collection();
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		const response = await app.request(
			...post(`/api/servers/g1/collections/${c.id}/rename`, 'id-admin-1111', { name: 'Mounts' }),
		);
		stop();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ name: 'Mounts' });
		expect(getCollection('g1', c.id)?.name).toBe('Mounts');
		expect(told).toBe(1);
	});

	it("refuses another collection's name as a 409", async () => {
		const { app } = setUp();
		const c = collection();
		collection('Minions');

		const response = await app.request(
			...post(`/api/servers/g1/collections/${c.id}/rename`, 'id-admin-1111', { name: 'MINIONS' }),
		);

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'duplicate' });
		expect(getCollection('g1', c.id)?.name).toBe('FF14 Mounts');
	});

	it('refuses an empty name as a 400', async () => {
		const { app } = setUp();
		const c = collection();

		const response = await app.request(
			...post(`/api/servers/g1/collections/${c.id}/rename`, 'id-admin-1111', { name: '' }),
		);

		expect(response.status).toBe(400);
		expect(getCollection('g1', c.id)?.name).toBe('FF14 Mounts');
	});

	it("answers 404 for one deleted meanwhile, or another server's", async () => {
		const { app } = setUp();
		const theirs = collection('Theirs', 'g2');

		for (const id of [theirs.id, 999]) {
			const response = await app.request(
				...post(`/api/servers/g1/collections/${id}/rename`, 'id-admin-1111', { name: 'Mine' }),
			);
			expect(response.status).toBe(404);
		}
		expect(names('g2')).toEqual(['Theirs']);
	});

	it('takes only JSON', async () => {
		const { app } = setUp();
		const c = collection();

		const response = await app.request(
			...post(`/api/servers/g1/collections/${c.id}/rename`, 'id-admin-1111', 'name=Mounts', {
				'content-type': 'application/x-www-form-urlencoded',
			}),
		);

		expect(response.status).toBe(415);
		expect(getCollection('g1', c.id)?.name).toBe('FF14 Mounts');
	});

	it('refuses an admin put in timeout since the answer the guard kept', async () => {
		const { app, memberList } = setUp();
		const c = collection();
		await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
		memberList['id-admin-1111'] = 'timed out';

		const response = await app.request(
			...post(`/api/servers/g1/collections/${c.id}/rename`, 'id-admin-1111', { name: 'Mounts' }),
		);

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'timed-out' });
		expect(getCollection('g1', c.id)?.name).toBe('FF14 Mounts');
	});

	it('refuses an admin whose role was taken since the answer the guard kept', async () => {
		const { app } = setUp();
		const c = collection();
		await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
		setRoles('g1', { admin: [] });

		const response = await app.request(
			...post(`/api/servers/g1/collections/${c.id}/rename`, 'id-admin-1111', { name: 'Mounts' }),
		);

		expect(response.status).toBe(403);
		expect(getCollection('g1', c.id)?.name).toBe('FF14 Mounts');
	});
});

describe('POST /api/servers/:guildId/collections/:collectionId/delete', () => {
	it("deletes it with its items, members and entries, telling open pages; again, says it's gone", async () => {
		const { app } = setUp();
		const c = collection();
		const kirin = addItem('g1', c.id, { name: 'Kirin', category: 'Trials' });
		if (!kirin.ok) throw new Error(kirin.error);
		joinCollection('g1', c.id, 'id-plain-3333', NOW);
		markObtained('g1', kirin.value.id, 'id-plain-3333', 'id-plain-3333', NOW);
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		const first = await app.request(...post(`/api/servers/g1/collections/${c.id}/delete`, 'id-admin-1111'));
		const again = await app.request(...post(`/api/servers/g1/collections/${c.id}/delete`, 'id-admin-1111'));
		stop();

		expect(first.status).toBe(200);
		expect(await first.json()).toEqual({ deleted: true });
		expect(again.status).toBe(200);
		expect(await again.json()).toEqual({ deleted: false });
		expect(getCollection('g1', c.id)).toBeUndefined();
		expect(getCollectionEntries(c.id)).toEqual([]);
		expect(told).toBe(1);
	});

	it("leaves another server's alone", async () => {
		const { app } = setUp();
		const theirs = collection('Theirs', 'g2');

		const response = await app.request(...post(`/api/servers/g1/collections/${theirs.id}/delete`, 'id-admin-1111'));

		expect(await response.json()).toEqual({ deleted: false });
		expect(names('g2')).toEqual(['Theirs']);
	});

	it('answers a moderator as a stranger, deleting nothing', async () => {
		const { app } = setUp();
		const c = collection();

		const response = await app.request(...post(`/api/servers/g1/collections/${c.id}/delete`, 'id-mod-2222'));

		expect(response.status).toBe(404);
		expect(names()).toEqual(['FF14 Mounts']);
	});

	it('refuses an admin whose role was taken since the answer the guard kept', async () => {
		const { app } = setUp();
		const c = collection();
		await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
		setRoles('g1', { admin: [] });

		const response = await app.request(...post(`/api/servers/g1/collections/${c.id}/delete`, 'id-admin-1111'));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'not-admin' });
		expect(names()).toEqual(['FF14 Mounts']);
	});
});

// The catalog's items (B8f): adding, editing and removing several at once.
describe("a collection's items", () => {
	function withItems() {
		const set = setUp();
		const c = collection();
		const add = (name: string, category: string) => {
			const result = addItem('g1', c.id, { name, category });
			if (!result.ok) throw new Error(result.error);
			return result.value;
		};
		const kirin = add('Kirin', 'Trials');
		const ixion = add('Ixion', 'Trials');
		const fox = add('Fox', 'Hunts');
		joinCollection('g1', c.id, 'id-plain-3333', NOW);
		markObtained('g1', kirin.id, 'id-plain-3333', 'id-plain-3333', NOW);
		return { ...set, c, kirin, ixion, fox };
	}
	const itemNames = (c: Collection) => getItems(c.id).map((item) => `${item.name} (${item.category})`);

	describe('POST …/items', () => {
		it('adds one at the end of its category, matched whatever its case, or Other, telling open pages', async () => {
			const { app, c } = withItems();
			let told = 0;
			const stop = onChange(collectionTopic(c.id), () => told++);

			const first = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items`, 'id-admin-1111', {
					name: ' Bismarck ',
					category: 'trials',
				}),
			);
			const second = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items`, 'id-admin-1111', { name: 'Tiger', category: '' }),
			);
			stop();

			expect(first.status).toBe(200);
			expect(await first.json()).toEqual({ id: expect.any(Number), name: 'Bismarck', category: 'Trials' });
			expect(await second.json()).toEqual({ id: expect.any(Number), name: 'Tiger', category: 'Other' });
			expect(itemNames(c)).toEqual([
				'Kirin (Trials)',
				'Ixion (Trials)',
				'Bismarck (Trials)',
				'Fox (Hunts)',
				'Tiger (Other)',
			]);
			expect(told).toBe(2);
		});

		it('refuses a name already there as a 409, and one past the limit', async () => {
			const { app, c } = withItems();

			const duplicate = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items`, 'id-admin-1111', { name: 'KIRIN', category: '' }),
			);
			for (let i = getItems(c.id).length; i < MAX_ITEMS_PER_COLLECTION; i++)
				addItem('g1', c.id, { name: `Item ${i}`, category: '' });
			const full = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items`, 'id-admin-1111', { name: 'One more', category: '' }),
			);

			expect(duplicate.status).toBe(409);
			expect(await duplicate.json()).toEqual({ error: 'duplicate' });
			expect(full.status).toBe(409);
			expect(await full.json()).toEqual({ error: 'limit' });
		});

		it.each([
			['an empty name', { name: ' ', category: '' }],
			['too long a category', { name: 'Tiger', category: 'x'.repeat(MAX_CATEGORY_LENGTH + 1) }],
			['no category', { name: 'Tiger' }],
		])('refuses %s as a 400, adding nothing', async (_, body) => {
			const { app, c } = withItems();

			const response = await app.request(...post(`/api/servers/g1/collections/${c.id}/items`, 'id-admin-1111', body));

			expect(response.status).toBe(400);
			expect(getItems(c.id)).toHaveLength(3);
		});

		it("answers 404 for another server's collection", async () => {
			const { app } = withItems();
			const theirs = collection('Theirs', 'g2');

			const response = await app.request(
				...post(`/api/servers/g1/collections/${theirs.id}/items`, 'id-admin-1111', { name: 'Tiger', category: '' }),
			);

			expect(response.status).toBe(404);
			expect(getItems(theirs.id)).toEqual([]);
		});

		it('refuses an admin whose role was taken since the answer the guard kept', async () => {
			const { app, c } = withItems();
			await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
			setRoles('g1', { admin: [] });

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items`, 'id-admin-1111', { name: 'Tiger', category: '' }),
			);

			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({ error: 'not-admin' });
			expect(getItems(c.id)).toHaveLength(3);
		});
	});

	describe('POST …/items/edit', () => {
		it("renames an item and moves it, keeping everyone's entries", async () => {
			const { app, c, kirin } = withItems();

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/edit`, 'id-admin-1111', {
					item: kirin.id,
					name: 'Kirin (Trial)',
					category: 'hunts',
				}),
			);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ id: kirin.id, name: 'Kirin (Trial)', category: 'Hunts' });
			expect(getCollectionEntries(c.id).map((entry) => entry.item_id)).toEqual([kirin.id]);
		});

		it("refuses another item's name as a 409", async () => {
			const { app, c, kirin } = withItems();

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/edit`, 'id-admin-1111', { item: kirin.id, name: 'ixion' }),
			);

			expect(response.status).toBe(409);
			expect(await response.json()).toEqual({ error: 'duplicate' });
		});

		it.each([
			['no change', (item: number) => ({ item })],
			['no item', () => ({ name: 'Tiger' })],
			['an item that is not an id', () => ({ item: 'Kirin', name: 'Tiger' })],
			['an empty name', (item: number) => ({ item, name: '' })],
		])('refuses %s as a 400', async (_, body) => {
			const { app, c, kirin } = withItems();

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/edit`, 'id-admin-1111', body(kirin.id)),
			);

			expect(response.status).toBe(400);
			expect(itemNames(c)[0]).toBe('Kirin (Trials)');
		});

		it("answers 404 for an item of another collection, even the server's own", async () => {
			const { app, c } = withItems();
			const other = collection('Minions');
			const theirs = addItem('g1', other.id, { name: 'Wind-up Cait', category: '' });
			if (!theirs.ok) throw new Error(theirs.error);

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/edit`, 'id-admin-1111', {
					item: theirs.value.id,
					name: 'Mine',
				}),
			);

			expect(response.status).toBe(404);
			expect(getItems(other.id).map((item) => item.name)).toEqual(['Wind-up Cait']);
		});
	});

	describe('POST …/items/remove', () => {
		it("removes several in one go with everyone's entries, counting only those still there", async () => {
			const { app, c, kirin, ixion } = withItems();
			let told = 0;
			const stop = onChange(collectionTopic(c.id), () => told++);

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/remove`, 'id-admin-1111', {
					items: [kirin.id, ixion.id, 999],
				}),
			);
			stop();

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ removed: 2 });
			expect(itemNames(c)).toEqual(['Fox (Hunts)']);
			expect(getCollectionEntries(c.id)).toEqual([]);
			expect(told).toBe(1);
		});

		it("leaves another collection's items alone", async () => {
			const { app, c } = withItems();
			const other = collection('Minions');
			const theirs = addItem('g1', other.id, { name: 'Wind-up Cait', category: '' });
			if (!theirs.ok) throw new Error(theirs.error);

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/remove`, 'id-admin-1111', { items: [theirs.value.id] }),
			);

			expect(await response.json()).toEqual({ removed: 0 });
			expect(getItems(other.id)).toHaveLength(1);
		});

		it.each([
			['no items', { items: [] }],
			['an item twice', { items: [1, 1] }],
			['an id that is not one', { items: ['Kirin'] }],
			[
				'more than a collection holds',
				{ items: Array.from({ length: MAX_ITEMS_PER_COLLECTION + 1 }, (_, i) => i + 1) },
			],
		])('refuses %s as a 400', async (_, body) => {
			const { app, c } = withItems();

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/remove`, 'id-admin-1111', body),
			);

			expect(response.status).toBe(400);
			expect(getItems(c.id)).toHaveLength(3);
		});

		it('answers a moderator as a stranger, removing nothing', async () => {
			const { app, c, kirin } = withItems();

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/remove`, 'id-mod-2222', { items: [kirin.id] }),
			);

			expect(response.status).toBe(404);
			expect(getItems(c.id)).toHaveLength(3);
		});

		it('refuses an admin put in timeout since the answer the guard kept', async () => {
			const { app, memberList, c, kirin } = withItems();
			await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
			memberList['id-admin-1111'] = 'timed out';

			const response = await app.request(
				...post(`/api/servers/g1/collections/${c.id}/items/remove`, 'id-admin-1111', { items: [kirin.id] }),
			);

			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({ error: 'timed-out' });
			expect(getItems(c.id)).toHaveLength(3);
		});
	});
});

// A CSV import and the export (B8g).
describe("a collection's CSV", () => {
	function postCsv(path: string, userId: string, body: string | Uint8Array, contentType = 'text/csv') {
		return [
			path,
			{
				method: 'POST',
				headers: { ...signedIn(userId), origin: auth.origin, 'content-type': contentType },
				body,
			},
		] as const;
	}

	describe('POST …/import', () => {
		it('adds the rows not there yet, naming the rows left out by line, and tells open pages once', async () => {
			const { app } = setUp();
			const c = collection();
			addItem('g1', c.id, { name: 'Kirin', category: 'Trials' });
			let told = 0;
			const stop = onChange(collectionTopic(c.id), () => told++);

			const response = await app.request(
				...postCsv(
					`/api/servers/g1/collections/${c.id}/import`,
					'id-admin-1111',
					'\uFEFFname,category\nKirin,Trials\nIxion,Trials\n,Hunts\nFox,Hunts,extra\nÉté,\n',
				),
			);
			stop();

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				added: 2,
				duplicates: 1,
				overLimit: 0,
				invalid: 2,
				invalidLines: [4, 5],
			});
			expect(getItems(c.id).map((item) => `${item.name} (${item.category})`)).toEqual([
				'Kirin (Trials)',
				'Ixion (Trials)',
				'Été (Other)',
			]);
			expect(told).toBe(1);
		});

		it('names only the first 100 rows left out, counting them all', async () => {
			const { app } = setUp();
			const c = collection();
			// 150 rows of a third column, left out, on lines 1 to 150.
			const csv = Array.from({ length: 150 }, (_, i) => `Item ${i},Trials,extra`).join('\n');

			const response = await app.request(
				...postCsv(`/api/servers/g1/collections/${c.id}/import`, 'id-admin-1111', csv),
			);

			const body = (await response.json()) as { invalid: number; invalidLines: number[] };
			expect(body.invalid).toBe(150);
			expect(body.invalidLines).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
		});

		it("refuses a file that isn't UTF-8, adding nothing", async () => {
			const { app } = setUp();
			const c = collection();

			// "Été" as Excel's plain CSV saves it on Windows, in Windows-1252.
			const response = await app.request(
				...postCsv(`/api/servers/g1/collections/${c.id}/import`, 'id-admin-1111', new Uint8Array([0xc9, 0x74, 0xe9])),
			);

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'not-utf8' });
			expect(getItems(c.id)).toEqual([]);
		});

		it('refuses a file over the import limit, and one not sent as CSV', async () => {
			const { app } = setUp();
			const c = collection();
			const path = `/api/servers/g1/collections/${c.id}/import`;

			const large = await app.request(...postCsv(path, 'id-admin-1111', 'x'.repeat(MAX_IMPORT_BYTES + 1)));
			const json = await app.request(...postCsv(path, 'id-admin-1111', '{"name":"Kirin"}', 'application/json'));

			expect(large.status).toBe(413);
			expect(await large.json()).toEqual({ error: 'too-large' });
			expect(json.status).toBe(415);
			expect(getItems(c.id)).toEqual([]);
		});

		it("answers 404 for another server's collection", async () => {
			const { app } = setUp();
			const theirs = collection('Theirs', 'g2');

			const response = await app.request(
				...postCsv(`/api/servers/g1/collections/${theirs.id}/import`, 'id-admin-1111', 'Kirin,Trials\n'),
			);

			expect(response.status).toBe(404);
			expect(getItems(theirs.id)).toEqual([]);
		});

		it('refuses an admin whose role was taken since the answer the guard kept', async () => {
			const { app } = setUp();
			const c = collection();
			await app.request('/api/servers/g1/collections', { headers: signedIn('id-admin-1111') });
			setRoles('g1', { admin: [] });

			const response = await app.request(
				...postCsv(`/api/servers/g1/collections/${c.id}/import`, 'id-admin-1111', 'Kirin,Trials\n'),
			);

			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({ error: 'not-admin' });
			expect(getItems(c.id)).toEqual([]);
		});
	});

	describe('GET …/export', () => {
		it("gives the spreadsheet without member IDs, naming those Discord can't as on the page", async () => {
			const { app } = setUp();
			const c = collection();
			const kirin = addItem('g1', c.id, { name: 'Kirin', category: 'Trials' });
			addItem('g1', c.id, { name: 'Ixion', category: 'Trials' });
			if (!kirin.ok) throw new Error(kirin.error);
			joinCollection('g1', c.id, 'id-plain-3333', 1);
			// No longer in the server: Discord leaves them out of its answer.
			joinCollection('g1', c.id, 'id-gone-9999', 2);
			markObtained('g1', kirin.value.id, 'id-gone-9999', 'id-gone-9999', 3);

			const response = await app.request(`/api/servers/g1/collections/${c.id}/export`, {
				headers: signedIn('id-admin-1111'),
			});

			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
			expect(response.headers.get('content-disposition')).toBe('attachment; filename="ff14-mounts.csv"');
			// For the page to say how many it couldn't name yet.
			expect(response.headers.get('unnamed-members')).toBe('1');
			// Decoded keeping the byte order mark, which Response.text() drops.
			const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
			expect(text).toBe('\uFEFFMember,Obtained,Kirin,Ixion\r\nMember id-plain-3333,0,,\r\nUnknown member 2,1,x,\r\n');
			expect(text).not.toContain('9999');
		});

		it("answers a moderator as a stranger, and 404 for another server's collection", async () => {
			const { app } = setUp();
			const c = collection();
			const theirs = collection('Theirs', 'g2');

			const moderator = await app.request(`/api/servers/g1/collections/${c.id}/export`, {
				headers: signedIn('id-mod-2222'),
			});
			const elsewhere = await app.request(`/api/servers/g1/collections/${theirs.id}/export`, {
				headers: signedIn('id-admin-1111'),
			});

			expect(moderator.status).toBe(404);
			expect(elsewhere.status).toBe(404);
		});
	});
});
