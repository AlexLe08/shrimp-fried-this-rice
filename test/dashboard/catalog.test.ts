import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { onChange } from '../../src/core/liveUpdates.ts';
import {
	MAX_COLLECTIONS_PER_GUILD,
	MAX_COLLECTION_NAME_LENGTH,
	addItem,
	collectionTopic,
	createCollection,
	getCollection,
	getCollections,
	getCollectionEntries,
	joinCollection,
	markObtained,
	type Collection,
} from '../../src/collections/storage.ts';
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
			items: [
				{ id: kirin.value.id, name: 'Kirin', category: 'Trials' },
				{ id: fox.value.id, name: 'Fox', category: 'Hunts' },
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
