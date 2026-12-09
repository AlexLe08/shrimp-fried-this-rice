import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppOptions } from '../../src/dashboard/app.ts';
import { LOOKUP_WAIT_MS, type MemberNames } from '../../src/core/memberNames.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import {
	encodeTicks,
	readCollectionName,
	readEntryChanges,
	readItemEdit,
	readItemIds,
	readMemberEntryChanges,
	readMemberRemoval,
	readNewItem,
	readUsernameSettings,
} from '../../src/dashboard/collectionsApi.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { USER_REQUESTS_PER_MINUTE } from '../../src/dashboard/rateLimit.ts';
import { __resetForTests } from '../../src/core/database.ts';
import {
	MAX_ITEMS_PER_COLLECTION,
	MAX_USERNAME_ROLES,
	addItem,
	collectionTopic,
	createCollection,
	deleteItem,
	getCollectionEntries,
	getMembers,
	getObtainedItemIds,
	getUsernameSettings,
	joinCollection,
	markObtained,
	setUsernameSettings,
	type Collection,
	type GuildItem,
} from '../../src/collections/storage.ts';
import { RESTJSONErrorCodes } from 'discord.js';
import { onChange } from '../../src/core/liveUpdates.ts';
import type { UsersClient } from '../../src/core/usernames.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';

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
	const result = createCollection(guildId, name, NOW);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function item(c: Collection, name: string, category = 'Trials'): GuildItem {
	const result = addItem(c.guild_id, c.id, { name, category });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

// The owner, a plain member who has ticked (known to the cache), one who
// hasn't joined, and one in the server the cache doesn't know (Discord names
// them). id-gone-3333 has ticked but left the server. Their ids and usernames
// are distinctive, so a test can look for them anywhere in a reply.
const members = (): Record<string, boolean | 'timed out'> => ({
	'id-owner-1111': false,
	'id-plain-2222': false,
	'id-new-4444': false,
	'id-uncached-5555': false,
});
function collectionsApp(
	memberList = members(),
	users?: UsersClient['users'],
	extra: Pick<AppOptions, 'memberNames'> = {},
) {
	const guild = fakeGuild(
		'g1',
		'Shrimp Hall',
		memberList,
		{},
		{
			ownerId: 'id-owner-1111',
			cached: {
				'id-owner-1111': { displayName: 'Alex', username: 'handle-owner' },
				'id-plain-2222': { displayName: 'Bea', username: 'handle-plain' },
			},
			names: { 'id-uncached-5555': { displayName: 'Cy', username: 'handle-uncached' } },
		},
	);
	return createApp({
		auth,
		client: { ...fakeClient([guild, fakeGuild('g2', 'Other', { 'id-plain-2222': false })]), ...(users && { users }) },
		now: () => NOW,
		...extra,
	});
}

/** Get User as Discord answers it: id-gone-3333 left the server but has an account; anyone else has none. */
function discordUsers() {
	return {
		fetch: vi.fn<UsersClient['users']['fetch']>(async (id) => {
			if (id === 'id-gone-3333') return { username: 'handle-gone' };
			throw Object.assign(new Error('Unknown User'), { code: RESTJSONErrorCodes.UnknownUser });
		}),
	};
}

/** What the data route sends: the viewer's place, and the page as everyone who sees the same thing sees it. */
interface SentPage {
	you: number | null;
	page: { items: { id: number }[]; members: { obtained: string }[] };
}

/**
 * The page as sent, each member's `obtained` bitset read back as item ids,
 * decoded here rather than with the app's own code, so a test states what a
 * member has as plainly as before the bitsets.
 */
function decoded({ page }: SentPage) {
	const idsIn = (obtained: string) => {
		const bytes = Buffer.from(obtained, 'base64');
		return page.items.filter((_, i) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1).map((item) => item.id);
	};
	return { ...page, members: page.members.map((member) => ({ ...member, obtained: idsIn(member.obtained) })) };
}

function post(userId: string, body: unknown, headers: Record<string, string> = {}) {
	return {
		method: 'POST',
		headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json', ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body),
	};
}

describe('GET /api/servers/:guildId/collections', () => {
	it("lists the server's collections with their item and member counts, and no other server's", async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		item(mounts, 'Ixion');
		joinCollection('g1', mounts.id, 'id-plain-2222', NOW);
		collection('Minions');
		collection('Theirs', 'g2');

		const response = await collectionsApp().request('/api/servers/g1/collections', {
			headers: signedIn('id-plain-2222'),
		});

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toMatch(/^application\/json/);
		expect(await response.json()).toEqual({
			collections: [
				{ id: mounts.id, name: 'FF14 Mounts', items: 2, members: 1 },
				{ id: expect.any(Number), name: 'Minions', items: 0, members: 0 },
			],
			canAdmin: false,
		});
	});
});

describe('GET /api/servers/:guildId/collections/:collectionId', () => {
	function setUp() {
		const c = collection();
		const kirin = item(c, 'Kirin', 'Trials');
		const fox = item(c, 'Fox', 'Hunts');
		const ixion = item(c, 'Ixion', 'Trials');
		joinCollection('g1', c.id, 'id-owner-1111', 1);
		markObtained('g1', ixion.id, 'id-plain-2222', 'id-plain-2222', 2);
		markObtained('g1', kirin.id, 'id-plain-2222', 'id-plain-2222', 2);
		markObtained('g1', fox.id, 'id-gone-3333', 'id-gone-3333', 3);
		return { c, kirin, fox, ixion };
	}

	it("gives a plain member the page's data, members by place, with no IDs or usernames", async () => {
		const { c, kirin, fox, ixion } = setUp();

		const response = await collectionsApp().request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-plain-2222'),
		});
		const text = await response.text();

		expect(response.status).toBe(200);
		expect(JSON.parse(text).you).toBe(1);
		expect(decoded(JSON.parse(text))).toEqual({
			collection: { id: c.id, name: 'FF14 Mounts' },
			categories: ['Trials', 'Hunts'],
			items: [
				{ id: kirin.id, name: 'Kirin', category: 'Trials' },
				{ id: ixion.id, name: 'Ixion', category: 'Trials' },
				{ id: fox.id, name: 'Fox', category: 'Hunts' },
			],
			members: [
				{ name: 'Alex', obtained: [] },
				{ name: 'Bea', obtained: [kirin.id, ixion.id] },
				{ name: null, obtained: [fox.id] },
			],
		});
		// Decision 0021: neither in what a plain member is sent, anywhere.
		expect(text).not.toMatch(/id-(owner|plain|gone|new|uncached)/);
		expect(text).not.toContain('handle-');
	});

	it('gives the owner usernames of the members the bot knows, still with no IDs', async () => {
		const { c } = setUp();

		const response = await collectionsApp().request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-owner-1111'),
		});
		const text = await response.text();
		const sent = JSON.parse(text) as SentPage;

		expect(decoded(sent).members).toEqual([
			{ name: 'Alex', username: 'handle-owner', obtained: [] },
			{ name: 'Bea', username: 'handle-plain', obtained: expect.any(Array) },
			{ name: null, obtained: expect.any(Array) },
		]);
		expect(sent.you).toBe(0);
		expect(text).not.toMatch(/id-(owner|plain|gone|new|uncached)/);
	});

	// After a restart the cache knows few members; Discord names the rest.
	it("names a member the bot's cache doesn't know from Discord, and only one who left is unknown", async () => {
		const { c, fox } = setUp();
		joinCollection('g1', c.id, 'id-uncached-5555', 4);

		const owner = await collectionsApp().request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-owner-1111'),
		});
		const text = await owner.text();

		expect(decoded(JSON.parse(text)).members).toEqual([
			{ name: 'Alex', username: 'handle-owner', obtained: [] },
			{ name: 'Bea', username: 'handle-plain', obtained: expect.any(Array) },
			{ name: null, obtained: [fox.id] },
			{ name: 'Cy', username: 'handle-uncached', obtained: [] },
		]);
		expect(text).not.toMatch(/id-(owner|plain|gone|new|uncached)/);
	});

	// Decision 0021: those who may see usernames see who left, too, asked of
	// Discord by ID (Get User), as the server no longer names them.
	it('gives the owner the username of a member who left, asked of Discord, and asks about no one it knows', async () => {
		const { c, fox } = setUp();
		const users = discordUsers();

		const response = await collectionsApp(members(), users).request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-owner-1111'),
		});
		const text = await response.text();

		expect(decoded(JSON.parse(text)).members[2]).toEqual({ name: null, username: 'handle-gone', obtained: [fox.id] });
		expect(users.fetch.mock.calls).toEqual([['id-gone-3333', { cache: false, force: false }]]);
		expect(text).not.toMatch(/id-(owner|plain|gone|new|uncached)/);
	});

	it('gives no username for a member whose account is gone, still unknown', async () => {
		const { c, fox } = setUp();
		const users = discordUsers();
		users.fetch.mockRejectedValue(Object.assign(new Error('Unknown User'), { code: RESTJSONErrorCodes.UnknownUser }));

		const response = await collectionsApp(members(), users).request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-owner-1111'),
		});

		const page = decoded((await response.json()) as SentPage);
		expect(page.members[2]).toEqual({ name: null, obtained: [fox.id] });
	});

	// One the name lookup hasn't reached (its budget, after a restart) is still
	// in the server, and named at a later read: asking would spend what leavers need.
	it('asks Discord about no member it simply has not named yet', async () => {
		const { c } = setUp();
		const users = discordUsers();
		const memberNames: MemberNames = { lookup: async () => () => undefined };

		await collectionsApp(members(), users, { memberNames }).request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-owner-1111'),
		});

		expect(users.fetch).not.toHaveBeenCalled();
	});

	// Under the dashboard's 2 s grace at shutdown, which a page's read must finish within.
	it('gives names and usernames one wait between them; a username late for one read is there at the next', async () => {
		vi.useFakeTimers();
		try {
			const { c, fox } = setUp();
			let answer: () => void = () => {};
			const users = {
				fetch: vi.fn<UsersClient['users']['fetch']>(
					() => new Promise((resolve) => (answer = () => resolve({ username: 'handle-gone' }))),
				),
			};
			const NAMES_TAKE_MS = LOOKUP_WAIT_MS - 100;
			const memberNames: MemberNames = {
				async lookup() {
					await new Promise((resolve) => setTimeout(resolve, NAMES_TAKE_MS));
					return (userId) => (userId === 'id-gone-3333' ? null : undefined);
				},
			};
			const app = collectionsApp(members(), users, { memberNames });
			const read = () => {
				const state = { done: false };
				const response = Promise.resolve(
					app.request(`/api/servers/g1/collections/${c.id}`, { headers: signedIn('id-owner-1111') }),
				).then(async (r) => {
					state.done = true;
					return decoded((await r.json()) as SentPage).members[2];
				});
				return { state, response };
			};

			const first = read();
			await vi.advanceTimersByTimeAsync(NAMES_TAKE_MS);
			expect(users.fetch).toHaveBeenCalledOnce();
			expect(first.state.done).toBe(false);
			await vi.advanceTimersByTimeAsync(100);
			expect(first.state.done).toBe(true);
			expect(await first.response).toEqual({ name: null, obtained: [fox.id] });

			answer();
			const second = read();
			await vi.advanceTimersByTimeAsync(NAMES_TAKE_MS);
			expect(await second.response).toEqual({ name: null, username: 'handle-gone', obtained: [fox.id] });
			expect(users.fetch).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
	});

	it('asks Discord nothing about a member who left for a plain member, and sends no username', async () => {
		const { c } = setUp();
		const users = discordUsers();

		const response = await collectionsApp(members(), users).request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-plain-2222'),
		});
		const text = await response.text();

		expect(users.fetch).not.toHaveBeenCalled();
		expect(text).not.toContain('handle-');
	});

	// Decision 0021: a username Discord gave the bot is still the owner's alone.
	it('gives a plain member the name Discord gave, without its username', async () => {
		const { c } = setUp();
		joinCollection('g1', c.id, 'id-uncached-5555', 4);

		const response = await collectionsApp().request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-plain-2222'),
		});
		const text = await response.text();

		expect(decoded(JSON.parse(text)).members[3]).toEqual({ name: 'Cy', obtained: [] });
		expect(text).not.toContain('handle-');
		expect(text).not.toMatch(/id-(owner|plain|gone|new|uncached)/);
	});

	it("says you is null for a member who hasn't joined", async () => {
		const { c } = setUp();

		const response = await collectionsApp().request(`/api/servers/g1/collections/${c.id}`, {
			headers: signedIn('id-new-4444'),
		});

		expect(((await response.json()) as { you: number | null }).you).toBeNull();
	});

	it.each([
		['in another server', () => String(collection('Theirs', 'g2').id)],
		['that never existed', () => '999'],
		['with an id that is not a number', () => 'abc'],
		['with an id too long to be one', () => '1'.repeat(20)],
	])('answers 404 in JSON for a collection %s', async (_, id) => {
		const response = await collectionsApp().request(`/api/servers/g1/collections/${id()}`, {
			headers: signedIn('id-plain-2222'),
		});

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
	});
});

describe('POST /api/servers/:guildId/collections/:collectionId/entries', () => {
	const entriesPath = (c: Collection) => `/api/servers/g1/collections/${c.id}/entries`;

	it("applies the member's batch, and says what changed and what was skipped", async () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		const gone = item(c, 'Fox');
		deleteItem('g1', gone.id);
		markObtained('g1', ixion.id, 'id-new-4444', 'id-new-4444', 1);

		const response = await collectionsApp().request(
			entriesPath(c),
			post('id-new-4444', { obtained: [kirin.id, gone.id], missing: [ixion.id] }),
		);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ changed: 2, skipped: 1 });
		expect(getCollectionEntries(c.id)).toEqual([
			{ item_id: kirin.id, user_id: 'id-new-4444', obtained_at: NOW, updated_by: 'id-new-4444' },
		]);
	});

	it('changes only the signed-in member, whatever else the batch could be taken for', async () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		markObtained('g1', kirin.id, 'id-plain-2222', 'id-plain-2222', 1);

		await collectionsApp().request(
			entriesPath(c),
			post('id-new-4444', { obtained: [], missing: [kirin.id], user: 'id-plain-2222' }),
		);

		expect(getObtainedItemIds(c.id, 'id-plain-2222')).toEqual(new Set([kirin.id]));
	});

	// The page loaded before a command ticked Ixion; its batch names only Kirin.
	it('leaves a change made meanwhile to an item the batch does not name', async () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const ixion = item(c, 'Ixion');
		markObtained('g1', ixion.id, 'id-plain-2222', 'id-plain-2222', 5);

		await collectionsApp().request(entriesPath(c), post('id-plain-2222', { obtained: [kirin.id], missing: [] }));

		expect(getObtainedItemIds(c.id, 'id-plain-2222')).toEqual(new Set([kirin.id, ixion.id]));
	});

	it("checks each item against this collection, skipping another collection's or server's", async () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const wind = item(collection('Minions'), 'Wind-up');
		const theirs = item(collection('Theirs', 'g2'), 'Kirin');
		joinCollection('g1', c.id, 'id-plain-2222', 1);

		const response = await collectionsApp().request(
			entriesPath(c),
			post('id-plain-2222', { obtained: [kirin.id, wind.id, theirs.id], missing: [] }),
		);

		expect(await response.json()).toEqual({ changed: 1, skipped: 2 });
		expect(getObtainedItemIds(c.id, 'id-plain-2222')).toEqual(new Set([kirin.id]));
		expect(getCollectionEntries(theirs.collection_id)).toEqual([]);
	});

	it('answers 404 for a collection in another server, writing nothing', async () => {
		const theirs = collection('Theirs', 'g2');
		const kirin = item(theirs, 'Kirin');
		const path = `/api/servers/g1/collections/${theirs.id}/entries`;

		const response = await collectionsApp().request(path, post('id-plain-2222', { obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(404);
		expect(getMembers(theirs.id)).toEqual([]);
	});

	it.each([
		['not JSON', '{"obtained":'],
		['not an object', '[1]'],
		['without both lists', { obtained: [1] }],
		['empty', { obtained: [], missing: [] }],
		['with an id that is not a positive integer', { obtained: [1.5], missing: [] }],
		['with a negative id', { obtained: [-1], missing: [] }],
		['with an id as a string', { obtained: ['1'], missing: [] }],
		['with an id twice', { obtained: [1, 1], missing: [] }],
		['with an id in both lists', { obtained: [1], missing: [1] }],
	])('answers 400 to a batch %s, writing nothing', async (_, body) => {
		const c = collection();
		item(c, 'Kirin');

		const response = await collectionsApp().request(entriesPath(c), post('id-plain-2222', body));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'invalid' });
		expect(getMembers(c.id)).toEqual([]);
	});

	it('answers 415 to a body that is not JSON by its content type', async () => {
		const c = collection();

		const response = await collectionsApp().request(
			entriesPath(c),
			post('id-plain-2222', '{"obtained":[1],"missing":[]}', { 'content-type': 'text/plain' }),
		);

		expect(response.status).toBe(415);
	});

	it('answers 413 to a body larger than any batch', async () => {
		const c = collection();
		const body = JSON.stringify({ obtained: [1], missing: [], padding: 'x'.repeat(20_000) });

		const response = await collectionsApp().request(entriesPath(c), post('id-plain-2222', body));

		expect(response.status).toBe(413);
		expect(await response.json()).toEqual({ error: 'too-large' });
	});

	// Decision 0012: the guard's answer is kept 30 s; a write asks Discord again.
	it('refuses a member who left since the answer the guard kept, writing nothing', async () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const memberList = members();
		const app = collectionsApp(memberList);
		await app.request('/api/servers/g1/collections', { headers: signedIn('id-plain-2222') });
		delete memberList['id-plain-2222'];

		const response = await app.request(entriesPath(c), post('id-plain-2222', { obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(404);
		expect(getCollectionEntries(c.id)).toEqual([]);
	});

	// B6f (the owner's call, 2026-12-06): the Join button joins, not a first tick.
	it("refuses a member who hasn't joined, and is told why, writing nothing and joining no one", async () => {
		const c = collection();
		const kirin = item(c, 'Kirin');

		const response = await collectionsApp().request(
			entriesPath(c),
			post('id-new-4444', { obtained: [kirin.id], missing: [] }),
		);

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'not-joined' });
		expect(getMembers(c.id)).toEqual([]);
		expect(getCollectionEntries(c.id)).toEqual([]);
	});
});

describe('POST /api/servers/:guildId/collections/:collectionId/join', () => {
	const joinPath = (c: Collection) => `/api/servers/g1/collections/${c.id}/join`;
	const join = (userId: string, headers: Record<string, string> = {}) => ({
		method: 'POST',
		headers: { ...signedIn(userId), origin: auth.origin, ...headers },
	});

	it('joins the signed-in member with nothing ticked, and joining again changes nothing', async () => {
		const c = collection();
		item(c, 'Kirin');
		const app = collectionsApp();

		const first = await app.request(joinPath(c), join('id-new-4444'));
		const again = await app.request(joinPath(c), join('id-new-4444'));

		expect([first.status, await first.json()]).toEqual([200, { joined: true }]);
		expect([again.status, await again.json()]).toEqual([200, { joined: false }]);
		expect(getMembers(c.id)).toEqual([{ collection_id: c.id, user_id: 'id-new-4444', joined_at: NOW }]);
		expect(getCollectionEntries(c.id)).toEqual([]);
	});

	it('tells open pages, so the member sees their column unlock', async () => {
		const c = collection();
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		await collectionsApp().request(joinPath(c), join('id-new-4444'));
		stop();

		expect(told).toBe(1);
	});

	it('answers 404 for a collection in another server, joining no one', async () => {
		const theirs = collection('Theirs', 'g2');

		const response = await collectionsApp().request(
			`/api/servers/g1/collections/${theirs.id}/join`,
			join('id-plain-2222'),
		);

		expect(response.status).toBe(404);
		expect(getMembers(theirs.id)).toEqual([]);
	});

	// Decision 0012, as for a batch of ticks.
	it('refuses a member who left since the answer the guard kept', async () => {
		const c = collection();
		const memberList = members();
		const app = collectionsApp(memberList);
		await app.request('/api/servers/g1/collections', { headers: signedIn('id-new-4444') });
		delete memberList['id-new-4444'];

		const response = await app.request(joinPath(c), join('id-new-4444'));

		expect(response.status).toBe(404);
		expect(getMembers(c.id)).toEqual([]);
	});

	it('refuses a member in timeout, and says why', async () => {
		const c = collection();

		const response = await collectionsApp({ ...members(), 'id-new-4444': 'timed out' }).request(
			joinPath(c),
			join('id-new-4444'),
		);

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'timed-out' });
		expect(getMembers(c.id)).toEqual([]);
	});
});

// Decision 0021 counts no right in timeout; Discord refuses `/collection add` then too.
describe('a member in timeout', () => {
	it('gets the page, but an owner in timeout sees no usernames', async () => {
		const c = collection();
		joinCollection('g1', c.id, 'id-owner-1111', 1);

		const response = await collectionsApp({ ...members(), 'id-owner-1111': 'timed out' }).request(
			`/api/servers/g1/collections/${c.id}`,
			{ headers: signedIn('id-owner-1111') },
		);
		const text = await response.text();

		expect(response.status).toBe(200);
		expect(decoded(JSON.parse(text)).members).toEqual([{ name: 'Alex', obtained: [] }]);
		expect(text).not.toContain('handle-');
	});

	it('may not tick, and is told why, writing nothing', async () => {
		const c = collection();
		const kirin = item(c, 'Kirin');
		const path = `/api/servers/g1/collections/${c.id}/entries`;

		const response = await collectionsApp({ ...members(), 'id-plain-2222': 'timed out' }).request(
			path,
			post('id-plain-2222', { obtained: [kirin.id], missing: [] }),
		);

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'timed-out' });
		expect(getMembers(c.id)).toEqual([]);
	});
});

describe('an /api/ path with no route', () => {
	it.each(['/api/servers/g1/nope', '/api/nothing'])('answers %s with 404 in JSON', async (path) => {
		const response = await collectionsApp().request(path, { headers: signedIn('id-plain-2222') });

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
	});

	it('leaves other paths with no route a plain 404', async () => {
		const response = await collectionsApp().request('/nothing-here');

		expect(response.status).toBe(404);
		expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
	});
});

describe('/api/ rate limit', () => {
	it("answers the account's limit in JSON, with Retry-After", async () => {
		const app = collectionsApp();
		const request = () => app.request('/api/servers/g1/collections', { headers: signedIn('id-plain-2222') });
		for (let i = 0; i < USER_REQUESTS_PER_MINUTE; i++) expect((await request()).status).toBe(200);

		const response = await request();

		expect(response.status).toBe(429);
		expect(response.headers.get('retry-after')).not.toBeNull();
		expect(await response.json()).toEqual({ error: 'too-many-requests' });
	});
});

// Decision 0021: who besides the owner sees usernames, set by the owner.
describe('/api/servers/:guildId/collection-settings', () => {
	const path = '/api/servers/g1/collection-settings';
	// g1 is @everyone (its id is the server's), r-bot an integration's role:
	// neither may be chosen. Listed highest first.
	const serverRoles = {
		'r-officer': 'Officers',
		'r-mod': 'Moderators',
		'r-bot': { name: 'Shrimp', managed: true },
		g1: '@everyone',
	};
	function settingsApp(extraRoles: Record<string, string> = {}) {
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ ...members(), 'id-mod-6666': false, 'id-manager-7777': 'manage server' },
			{},
			{
				ownerId: 'id-owner-1111',
				roles: { 'id-mod-6666': ['r-mod'] },
				serverRoles: { ...serverRoles, ...extraRoles },
				cached: { 'id-plain-2222': { displayName: 'Bea', username: 'handle-plain' } },
			},
		);
		return { guild, app: createApp({ auth, client: fakeClient([guild]), now: () => NOW }) };
	}
	const choices = [
		{ id: 'r-officer', name: 'Officers' },
		{ id: 'r-mod', name: 'Moderators' },
	];

	it("gives the owner the settings, the server's roles they may choose, and the limit", async () => {
		const response = await settingsApp().app.request(path, { headers: signedIn('id-owner-1111') });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ manageServer: false, roleIds: [], choices, maxRoles: MAX_USERNAME_ROLES });
	});

	it('leaves out a chosen role the server no longer has', async () => {
		setUsernameSettings('g1', { manageServer: true, roleIds: ['r-gone', 'r-mod'] });

		const response = await settingsApp().app.request(path, { headers: signedIn('id-owner-1111') });

		expect(await response.json()).toMatchObject({ manageServer: true, roleIds: ['r-mod'] });
	});

	it('saves what the owner sends and answers with the settings as stored', async () => {
		const response = await settingsApp().app.request(
			path,
			post('id-owner-1111', { manageServer: true, roleIds: ['r-mod', 'r-officer'] }),
		);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			manageServer: true,
			roleIds: ['r-mod', 'r-officer'],
			choices,
			maxRoles: MAX_USERNAME_ROLES,
		});
		expect(getUsernameSettings('g1')).toEqual({ manageServer: true, roleIds: ['r-mod', 'r-officer'] });
	});

	it.each([
		['the server does not have', 'r-gone'],
		['an integration holds', 'r-bot'],
		['@everyone', 'g1'],
	])('refuses a role %s, writing nothing', async (_what, roleId) => {
		const response = await settingsApp().app.request(
			path,
			post('id-owner-1111', { manageServer: true, roleIds: ['r-mod', roleId] }),
		);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'unknown-role' });
		expect(getUsernameSettings('g1')).toEqual({ manageServer: false, roleIds: [] });
	});

	it(`refuses more than ${MAX_USERNAME_ROLES} roles, writing nothing`, async () => {
		const extra = Object.fromEntries(
			Array.from({ length: MAX_USERNAME_ROLES + 1 }, (_, i) => [`${i + 100}`, `Role ${i}`]),
		);

		const response = await settingsApp(extra).app.request(
			path,
			post('id-owner-1111', { manageServer: false, roleIds: Object.keys(extra) }),
		);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'too-many-roles' });
		expect(getUsernameSettings('g1').roleIds).toEqual([]);
	});

	it.each([
		['no flag', { roleIds: [] }],
		['a flag that is not a boolean', { manageServer: 'yes', roleIds: [] }],
		['roles that are not a list', { manageServer: true, roleIds: 'r-mod' }],
		['a role id that is not a string', { manageServer: true, roleIds: [202] }],
		['a role twice', { manageServer: true, roleIds: ['r-mod', 'r-mod'] }],
		['a body that is not JSON', 'not json'],
	])('answers 400 to %s, writing nothing', async (_what, body) => {
		const response = await settingsApp().app.request(path, post('id-owner-1111', body));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'invalid' });
		expect(getUsernameSettings('g1')).toEqual({ manageServer: false, roleIds: [] });
	});

	it('answers 415 to a body that is not JSON by its content type', async () => {
		const response = await settingsApp().app.request(
			path,
			post('id-owner-1111', '{"manageServer":true,"roleIds":[]}', { 'content-type': 'text/plain' }),
		);

		expect(response.status).toBe(415);
		expect(getUsernameSettings('g1')).toEqual({ manageServer: false, roleIds: [] });
	});

	it('answers 413 to a body larger than any settings', async () => {
		const body = JSON.stringify({ manageServer: true, roleIds: [], padding: 'x'.repeat(2000) });

		const response = await settingsApp().app.request(path, post('id-owner-1111', body));

		expect(response.status).toBe(413);
		expect(await response.json()).toEqual({ error: 'too-large' });
	});

	// Decision 0012: within the guard's 30 s answer, a former owner still passes it.
	it('refuses a former owner after the server changed hands, writing nothing', async () => {
		const { app, guild } = settingsApp();
		await app.request(path, { headers: signedIn('id-owner-1111') });
		guild.ownerId = 'id-plain-2222';

		const response = await app.request(path, post('id-owner-1111', { manageServer: true, roleIds: [] }));

		expect(response.status).toBe(404);
		expect(getUsernameSettings('g1')).toEqual({ manageServer: false, roleIds: [] });
	});

	describe("what it changes on a collection's page", () => {
		async function usernamesFor(userId: string) {
			const c = collection();
			joinCollection('g1', c.id, 'id-plain-2222', 1);
			const response = await settingsApp().app.request(`/api/servers/g1/collections/${c.id}`, {
				headers: signedIn(userId),
			});
			const { page } = (await response.json()) as { page: { members: { username?: string }[] } };
			return page.members.map((member) => member.username);
		}

		it('shows usernames to a member with a chosen role', async () => {
			setUsernameSettings('g1', { manageServer: false, roleIds: ['r-mod'] });

			expect(await usernamesFor('id-mod-6666')).toEqual(['handle-plain']);
		});

		it('shows none to Manage Server while the owner has not allowed it', async () => {
			setUsernameSettings('g1', { manageServer: false, roleIds: ['r-mod'] });

			expect(await usernamesFor('id-manager-7777')).toEqual([undefined]);
		});

		it('shows them to Manage Server once the owner allows it', async () => {
			setUsernameSettings('g1', { manageServer: true, roleIds: [] });

			expect(await usernamesFor('id-manager-7777')).toEqual(['handle-plain']);
		});

		it('still shows none to a member with neither', async () => {
			setUsernameSettings('g1', { manageServer: true, roleIds: ['r-mod'] });

			expect(await usernamesFor('id-plain-2222')).toEqual([undefined]);
		});
	});
});

describe('readUsernameSettings', () => {
	it('reads the settings as sent', () => {
		expect(readUsernameSettings({ manageServer: false, roleIds: ['123', '456'] })).toEqual({
			manageServer: false,
			roleIds: ['123', '456'],
		});
	});

	it("refuses null, and a role id longer than any of Discord's", () => {
		expect(readUsernameSettings(null)).toBeNull();
		expect(readUsernameSettings({ manageServer: false, roleIds: ['1'.repeat(21)] })).toBeNull();
	});
});

describe('readEntryChanges', () => {
	it('reads a batch as sent', () => {
		expect(readEntryChanges({ obtained: [3, 1], missing: [2] })).toEqual({ obtained: [3, 1], missing: [2] });
		expect(readEntryChanges({ obtained: [], missing: [2] })).toEqual({ obtained: [], missing: [2] });
	});

	it('refuses more ids than a collection holds', () => {
		const ids = Array.from({ length: MAX_ITEMS_PER_COLLECTION + 1 }, (_, i) => i + 1);

		expect(readEntryChanges({ obtained: ids.slice(0, MAX_ITEMS_PER_COLLECTION), missing: [] })).not.toBeNull();
		expect(readEntryChanges({ obtained: ids, missing: [] })).toBeNull();
	});

	it('refuses null and ids beyond a safe integer', () => {
		expect(readEntryChanges(null)).toBeNull();
		expect(readEntryChanges({ obtained: [2 ** 53], missing: [] })).toBeNull();
	});
});

describe('readMemberEntryChanges', () => {
	it('reads a Save as sent, the member by place and joining time', () => {
		expect(
			readMemberEntryChanges({ member: { place: 0, joinedAt: 1_700_000_000_000 }, obtained: [3], missing: [] }),
		).toEqual({ member: { place: 0, joinedAt: 1_700_000_000_000 }, obtained: [3], missing: [] });
	});

	it('refuses a member beyond a safe integer, or a batch that readEntryChanges refuses', () => {
		expect(readMemberEntryChanges({ member: { place: 2 ** 53, joinedAt: 1 }, obtained: [3], missing: [] })).toBeNull();
		expect(readMemberEntryChanges({ member: { place: 0, joinedAt: 1 }, obtained: [3, 3], missing: [] })).toBeNull();
		expect(readMemberEntryChanges(null)).toBeNull();
	});
});

// Each reads what JSON.parse gave, which may be any JSON value.
describe("the bodies' readers", () => {
	const readers = {
		readCollectionName,
		readNewItem,
		readItemEdit,
		readItemIds,
		readEntryChanges,
		readMemberEntryChanges,
		readMemberRemoval,
		readUsernameSettings,
	};

	it.each(Object.entries(readers))('%s refuses a body that is not an object', (_name, read) => {
		for (const body of [null, 'name', 3, true, []]) expect(read(body)).toBeNull();
	});

	it("refuses a Take out or Save whose member isn't an object", () => {
		for (const member of [null, 'member', 0, []]) {
			expect(readMemberRemoval({ member })).toBeNull();
			expect(readMemberEntryChanges({ member, obtained: [3], missing: [] })).toBeNull();
		}
	});
});

// The page decodes it (web/src/collections.ts), so the format is pinned here.
describe('encodeTicks', () => {
	it('sets bit i % 8 of byte i / 8 for item i, in base64', () => {
		expect(encodeTicks([0, 1], 3)).toBe(Buffer.from([0b11]).toString('base64'));
		expect(encodeTicks([7, 8], 9)).toBe(Buffer.from([0b1000_0000, 0b1]).toString('base64'));
	});

	it('is ceil(count / 8) bytes whatever is ticked, and empty for no items', () => {
		expect(Buffer.from(encodeTicks([], 9), 'base64')).toEqual(Buffer.from([0, 0]));
		expect(encodeTicks([], 0)).toBe('');
	});

	it(`is 84 characters a member for a collection of ${MAX_ITEMS_PER_COLLECTION} items`, () => {
		const all = Array.from({ length: MAX_ITEMS_PER_COLLECTION }, (_, i) => i);
		expect(encodeTicks(all, MAX_ITEMS_PER_COLLECTION)).toHaveLength(84);
	});
});
