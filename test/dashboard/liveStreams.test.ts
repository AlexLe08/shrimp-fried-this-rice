import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { UsersClient } from '../../src/core/usernames.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import {
	KEEP_ALIVE_MS,
	LiveStreams,
	MAX_STREAMS,
	MAX_STREAMS_PER_ACCOUNT,
	RECHECK_MS,
	RETRY_MIN_MS,
	RETRY_SPREAD_MS,
	SEND_DELAY_MS,
	type LiveSource,
} from '../../src/dashboard/liveStreams.ts';
import { ACCESS_CACHE_MS } from '../../src/dashboard/access.ts';
import { endSession, startSession } from '../../src/dashboard/sessions.ts';
import { USER_READS_PER_MINUTE } from '../../src/dashboard/rateLimit.ts';
import { __resetForTests, db } from '../../src/core/database.ts';
import { __listenerCountForTests, notifyChange } from '../../src/core/liveUpdates.ts';
import {
	addItem,
	collectionTopic,
	createCollection,
	deleteCollection,
	importItems,
	markObtained,
	type Collection,
	type GuildItem,
} from '../../src/collections/storage.ts';
import { Hono } from 'hono';
import type { MemberNames } from '../../src/core/memberNames.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { setRoles } from '../settings/roles.ts';

const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;
let clock = NOW;

beforeEach(() => {
	__resetForTests();
	clock = NOW;
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	// Requests here come without CF-Connecting-IP, which the app warns of once.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function session(userId: string): string {
	return startSession({ id: userId, username: 'Alex' }, NOW).token;
}
const cookie = (token: string) => ({ Cookie: `__Host-session=${token}` });

function collection(name = 'FF14 Mounts', guildId = 'g1'): Collection {
	const result = createCollection(guildId, name, NOW);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function item(c: Collection, name: string): GuildItem {
	const result = addItem(c.guild_id, c.id, { name, category: 'Trials' });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

// The owner and a plain member; their usernames are distinctive, so a test
// can look for them anywhere in what's sent.
function setUp(
	options: {
		random?: () => number;
		members?: Record<string, false>;
		memberNames?: MemberNames;
		users?: UsersClient['users'];
	} = {},
) {
	const members = options.members ?? { 'id-owner-1111': false, 'id-plain-2222': false };
	const guild = fakeGuild(
		'g1',
		'Shrimp Hall',
		members,
		{},
		{
			ownerId: 'id-owner-1111',
			// A role that grants nothing until it's made a moderator role (decision 0029).
			roles: { 'id-plain-2222': ['r-mod'] },
			cached: {
				'id-owner-1111': { displayName: 'Alex', username: 'handle-owner' },
				'id-plain-2222': { displayName: 'Bea', username: 'handle-plain' },
			},
		},
	);
	const streams = new LiveStreams(options.random ?? (() => 0.5));
	const app = createApp({
		auth,
		client: {
			...fakeClient([guild, fakeGuild('g2', 'Other', { 'id-plain-2222': false })]),
			...(options.users && { users: options.users }),
		},
		now: () => clock,
		streams,
		...(options.memberNames && { memberNames: options.memberNames }),
	});
	const c = collection();
	const kirin = item(c, 'Kirin');
	markObtained('g1', kirin.id, 'id-plain-2222', 'id-plain-2222', NOW);
	return { app, streams, c, kirin, members };
}

interface SseEvent {
	event: string;
	data: string;
	retry?: number;
}

/** Reads a server-sent event stream one event at a time; comments count as `comment` events. */
function eventsOf(response: Response) {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	return {
		async next(): Promise<SseEvent | 'closed'> {
			for (;;) {
				const end = buffer.indexOf('\n\n');
				if (end >= 0) {
					const block = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					if (block.startsWith(':')) return { event: 'comment', data: block.slice(1).trim() };
					const event: SseEvent = { event: 'message', data: '' };
					const data: string[] = [];
					for (const line of block.split('\n')) {
						const [field, ...rest] = line.split(': ');
						const value = rest.join(': ');
						if (field === 'event') event.event = value;
						if (field === 'data') data.push(value);
						if (field === 'retry') event.retry = Number(value);
					}
					event.data = data.join('\n');
					return event;
				}
				const { value, done } = await reader.read();
				if (done) return 'closed';
				buffer += decoder.decode(value, { stream: true });
			}
		},
		/** The next event that isn't a comment. */
		async nextEvent(): Promise<SseEvent | 'closed'> {
			let event = await this.next();
			while (event !== 'closed' && event.event === 'comment') event = await this.next();
			return event;
		},
		cancel: () => reader.cancel(),
	};
}

async function openStream(app: ReturnType<typeof createApp>, c: Collection, token: string, address?: string) {
	const headers = { ...cookie(token), ...(address && { 'cf-connecting-ip': address }) };
	const response = await app.request(`/api/servers/g1/collections/${c.id}/events`, { headers });
	return { response, events: response.ok ? eventsOf(response) : null };
}

const pageOf = (event: SseEvent | 'closed') => {
	if (event === 'closed' || event.event !== 'page') throw new Error(`not a page: ${JSON.stringify(event)}`);
	return (
		JSON.parse(event.data) as {
			page: {
				collection: { name: string };
				items: { id: number }[];
				members: { obtained: string; username?: string }[];
			};
		}
	).page;
};

/** A member's `obtained` bitset as item ids, decoded here rather than with the app's own code. */
const obtainedIds = (page: ReturnType<typeof pageOf>, member: number) => {
	const bytes = Buffer.from(page.members[member]!.obtained, 'base64');
	return page.items.filter((_, i) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1).map((item) => item.id);
};

describe('GET /api/servers/:guildId/collections/:collectionId/events', () => {
	it("opens with the page's data, the same as the data route's, and a retry delay for this stream", async () => {
		const { app, c } = setUp();
		const token = session('id-plain-2222');
		const data = await (await app.request(`/api/servers/g1/collections/${c.id}`, { headers: cookie(token) })).json();

		const { response, events } = await openStream(app, c, token);
		const first = await events!.next();

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('text/event-stream');
		expect(first).toMatchObject({ event: 'page', retry: RETRY_MIN_MS + RETRY_SPREAD_MS / 2 });
		expect(JSON.parse((first as SseEvent).data)).toEqual(data);
	});

	it('varies the retry delay per stream, within its range', async () => {
		const low = setUp({ random: () => 0 });
		const lowEvents = (await openStream(low.app, low.c, session('id-plain-2222'))).events!;
		expect(await lowEvents.next()).toMatchObject({ retry: RETRY_MIN_MS });

		__resetForTests();
		const high = setUp({ random: () => 0.999 });
		const highEvents = (await openStream(high.app, high.c, session('id-plain-2222'))).events!;
		const { retry } = (await highEvents.next()) as SseEvent;
		expect(retry).toBeGreaterThan(RETRY_MIN_MS);
		expect(retry).toBeLessThanOrEqual(RETRY_MIN_MS + RETRY_SPREAD_MS);
	});

	it('sends the page again after a change made elsewhere, such as a command', async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();

		const fox = item(c, 'Fox');
		markObtained('g1', fox.id, 'id-plain-2222', 'id-plain-2222', NOW);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);

		const page = pageOf(await events.next());
		expect(obtainedIds(page, 0)).toContain(fox.id);
	});

	it('sends one page for a burst of changes', async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();

		importItems('g1', c.id, [{ name: 'Fox', category: 'Hunts' }]);
		item(c, 'Ixion');
		item(c, 'Lynx');
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		const page = pageOf(await events.next());
		await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS);

		expect(page).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ name: 'Lynx' })]) });
		expect(await events.next()).toEqual({ event: 'comment', data: 'keep-alive' });
	});

	it("sends usernames to the server's owner only, as the data route does (decision 0021)", async () => {
		const { app, c } = setUp();
		const plain = (await openStream(app, c, session('id-plain-2222'))).events!;
		const owner = (await openStream(app, c, session('id-owner-1111'))).events!;
		const plainFirst = await plain.next();
		const ownerFirst = await owner.next();

		markObtained('g1', item(c, 'Fox').id, 'id-owner-1111', 'id-owner-1111', NOW);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);

		for (const event of [plainFirst, await plain.next()]) {
			expect(JSON.stringify(event)).not.toMatch(/handle-|id-(owner|plain)/);
		}
		for (const event of [ownerFirst, await owner.next()]) expect(JSON.stringify(event)).toContain('handle-plain');
	});

	it('sends the owner the username of a member who left, asked of Discord, and a plain member none', async () => {
		const users = { fetch: vi.fn<UsersClient['users']['fetch']>(async () => ({ username: 'handle-gone' })) };
		const { app, c, kirin } = setUp({ users });
		markObtained('g1', kirin.id, 'id-gone-3333', 'id-gone-3333', NOW + 1);

		const owner = (await openStream(app, c, session('id-owner-1111'))).events!;
		const plain = (await openStream(app, c, session('id-plain-2222'))).events!;

		expect(pageOf(await owner.nextEvent()).members.map((member) => member.username)).toEqual([
			'handle-plain',
			'handle-gone',
		]);
		expect(JSON.stringify(await plain.next())).not.toContain('handle-');
		expect(users.fetch.mock.calls).toEqual([['id-gone-3333', { cache: false, force: false }]]);
	});

	// No change to the collection tells the stream; its re-check does.
	it("sends the page again at its re-check once the viewer's role is made a moderator role, with usernames", async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		expect(JSON.stringify(await events.next())).not.toContain('handle-');

		setRoles('g1', { moderator: ['r-mod'] });
		clock += ACCESS_CACHE_MS;
		await vi.advanceTimersByTimeAsync(RECHECK_MS);

		expect(pageOf(await events.nextEvent()).members.map((member) => member.username)).toEqual(['handle-plain']);
	});

	// Decision 0024: the page offers Edit from its data's `canModerate`.
	it('sends the page again at its re-check once the viewer is made a moderator, with when members joined', async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		expect(JSON.parse(((await events.next()) as SseEvent).data)).toMatchObject({ canModerate: false });

		setRoles('g1', { moderator: ['r-mod'] });
		clock += ACCESS_CACHE_MS;
		await vi.advanceTimersByTimeAsync(RECHECK_MS);

		const event = await events.nextEvent();
		expect(JSON.parse((event as SseEvent).data)).toMatchObject({ canModerate: true, joinedAt: [NOW] });
	});

	it('sends the page again at its re-check without usernames once the role is no longer a moderator role', async () => {
		setRoles('g1', { moderator: ['r-mod'] });
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		expect(JSON.stringify(await events.next())).toContain('handle-plain');

		setRoles('g1', { moderator: [] });
		clock += ACCESS_CACHE_MS;
		await vi.advanceTimersByTimeAsync(RECHECK_MS);

		const event = await events.nextEvent();
		expect(pageOf(event).members).toHaveLength(1);
		expect(JSON.stringify(event)).not.toContain('handle-');
	});

	it('sends nothing at a re-check that changes nothing the viewer sees', async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();

		clock += ACCESS_CACHE_MS;
		await vi.advanceTimersByTimeAsync(RECHECK_MS);
		await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS);

		expect(await events.next()).toEqual({ event: 'comment', data: 'keep-alive' });
	});

	it('writes a comment every 25 s, so Cloudflare never sees it silent for 125 s', async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();

		await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS);

		expect(await events.next()).toEqual({ event: 'comment', data: 'keep-alive' });
	});

	it('ends with `signed-out` within a minute of its session ending, and stops listening', async () => {
		const { app, c } = setUp();
		const token = session('id-plain-2222');
		const events = (await openStream(app, c, token)).events!;
		await events.next();

		endSession(token);
		await vi.advanceTimersByTimeAsync(RECHECK_MS);

		expect(await events.nextEvent()).toEqual({ event: 'end', data: JSON.stringify({ reason: 'signed-out' }) });
		expect(await events.next()).toBe('closed');
		expect(__listenerCountForTests(collectionTopic(c.id))).toBe(0);
	});

	it('re-checks at its own random offset, then once a minute, with the 30 s answer', async () => {
		const { app, c, members } = setUp({ random: () => 0.25 });
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();
		delete members['id-plain-2222'];
		clock += ACCESS_CACHE_MS;

		// Its first re-check, a quarter of the way into the minute.
		await vi.advanceTimersByTimeAsync(RECHECK_MS / 4);

		expect(await events.next()).toEqual({ event: 'end', data: JSON.stringify({ reason: 'not-found' }) });
		expect(await events.next()).toBe('closed');
	});

	it('keeps streaming while the viewer is still a member', async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();

		for (let minute = 0; minute < 3; minute++) {
			clock += RECHECK_MS;
			await vi.advanceTimersByTimeAsync(RECHECK_MS);
		}

		markObtained('g1', item(c, 'Fox').id, 'id-plain-2222', 'id-plain-2222', NOW);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		expect(await events.nextEvent()).toMatchObject({ event: 'page' });
	});

	it('ends with `not-found` once the collection is deleted', async () => {
		const { app, c } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();

		deleteCollection('g1', c.id);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);

		expect(await events.next()).toEqual({ event: 'end', data: JSON.stringify({ reason: 'not-found' }) });
		expect(await events.next()).toBe('closed');
	});

	it("answers 404 in JSON for a collection that isn't the server's, and 401 signed out", async () => {
		const { app, c } = setUp();
		const theirs = collection('Theirs', 'g2');
		const token = session('id-plain-2222');

		for (const path of [`/api/servers/g1/collections/${theirs.id}/events`, '/api/servers/g1/collections/x/events']) {
			const response = await app.request(path, { headers: cookie(token) });
			expect([path, response.status, await response.json()]).toEqual([path, 404, { error: 'not-found' }]);
		}
		const signedOut = await app.request(`/api/servers/g1/collections/${c.id}/events`);
		expect(signedOut.status).toBe(401);
		const outsider = await app.request(`/api/servers/g1/collections/${c.id}/events`, {
			headers: cookie(session('id-stranger-9999')),
		});
		expect(outsider.status).toBe(404);
	});
});

describe('caps on open streams', () => {
	it(`holds ${MAX_STREAMS_PER_ACCOUNT} per account, and frees one when its page goes`, async () => {
		const { app, c } = setUp();
		const token = session('id-plain-2222');
		const open = [];
		for (let i = 0; i < MAX_STREAMS_PER_ACCOUNT; i++) {
			const { events } = await openStream(app, c, token);
			await events!.next();
			open.push(events!);
		}

		const refused = await app.request(`/api/servers/g1/collections/${c.id}/events`, { headers: cookie(token) });
		expect(refused.status).toBe(429);
		expect(await refused.json()).toEqual({ error: 'too-many-streams' });
		expect((await openStream(app, c, session('id-owner-1111'))).response.status).toBe(200);

		await open[0]!.cancel();
		await vi.advanceTimersByTimeAsync(0);
		expect((await openStream(app, c, token)).response.status).toBe(200);
	});

	// Hono answers HEAD by running the GET handler; before 4.13.28 it left the
	// stream's body running, so HEAD requests filled the account's streams.
	it('holds none open for a HEAD request, which gets no body', async () => {
		const { app, c } = setUp();
		const token = session('id-plain-2222');
		for (let i = 0; i < MAX_STREAMS_PER_ACCOUNT; i++) {
			const head = await app.request(`/api/servers/g1/collections/${c.id}/events`, {
				method: 'HEAD',
				headers: cookie(token),
			});
			expect(head.body).toBeNull();
		}
		await vi.advanceTimersByTimeAsync(0);

		expect((await openStream(app, c, token)).response.status).toBe(200);
	});

	// Each from an address of its own: the per-address limit still counts opening one.
	it(`holds ${MAX_STREAMS} in all`, async () => {
		const members: Record<string, false> = {};
		for (let i = 0; i <= MAX_STREAMS; i++) members[`member-${i}`] = false;
		const { app, c, streams } = setUp({ members });
		for (let i = 0; i < MAX_STREAMS; i++) {
			expect((await openStream(app, c, session(`member-${i}`), `203.0.113.${i}`)).response.status).toBe(200);
		}
		expect(streams.size).toBe(MAX_STREAMS);

		const refused = await openStream(app, c, session(`member-${MAX_STREAMS}`), '198.51.100.1');

		expect(refused.response.status).toBe(503);
		expect(await refused.response.json()).toEqual({ error: 'busy' });
	});

	it("doesn't count opening one against the account's per-minute limit", async () => {
		const { app, c } = setUp();
		const token = session('id-plain-2222');
		for (let i = 0; i < USER_READS_PER_MINUTE + 5; i++) {
			const { events } = await openStream(app, c, token);
			await events!.next();
			await events!.cancel();
			await vi.advanceTimersByTimeAsync(0);
		}

		expect((await app.request(`/api/servers/g1/collections/${c.id}`, { headers: cookie(token) })).status).toBe(200);
	});
});

describe('closeAll', () => {
	it('tells each page the bot is restarting, ends its stream, and refuses new ones', async () => {
		const { app, c, streams } = setUp();
		const first = (await openStream(app, c, session('id-plain-2222'))).events!;
		const second = (await openStream(app, c, session('id-owner-1111'))).events!;
		await first.next();
		await second.next();

		streams.closeAll();

		for (const events of [first, second]) {
			expect(await events.next()).toEqual({ event: 'restarting', data: '' });
			expect(await events.next()).toBe('closed');
		}
		expect(streams.size).toBe(0);
		expect(__listenerCountForTests(collectionTopic(c.id))).toBe(0);
		const refused = await openStream(app, c, session('id-plain-2222'));
		expect(refused.response.status).toBe(503);
		expect(await refused.response.json()).toEqual({ error: 'restarting' });
	});

	it("doesn't read the database for a change after it", async () => {
		const { app, c, streams } = setUp();
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();
		markObtained('g1', item(c, 'Fox').id, 'id-plain-2222', 'id-plain-2222', NOW);
		const prepare = vi.spyOn(db, 'prepare');

		streams.closeAll();
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);

		expect(await events.next()).toEqual({ event: 'restarting', data: '' });
		expect(await events.next()).toBe('closed');
		expect(prepare).not.toHaveBeenCalled();
	});

	// Shutdown closes the database once the dashboard has stopped, which
	// doesn't wait for a page still waiting on Discord for names.
	it("doesn't read the database for a page whose names arrive after it", async () => {
		let answer!: () => void;
		const held = new Promise<void>((resolve) => (answer = resolve));
		const lookup = vi.fn(async () => {
			if (lookup.mock.calls.length > 1) await held;
			return () => undefined;
		});
		const { app, c, streams } = setUp({ memberNames: { lookup } });
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();
		markObtained('g1', item(c, 'Fox').id, 'id-plain-2222', 'id-plain-2222', NOW);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		expect(lookup).toHaveBeenCalledTimes(2);

		streams.closeAll();
		const prepare = vi.spyOn(db, 'prepare');
		answer();
		await vi.advanceTimersByTimeAsync(0);

		expect(await events.next()).toEqual({ event: 'restarting', data: '' });
		expect(await events.next()).toBe('closed');
		expect(prepare).not.toHaveBeenCalled();
	});
});

// Each build asks for the members' names once, so the lookups count builds.
describe('one build a change, shared by the streams reading after it', () => {
	function counted() {
		const owner = { displayName: 'Alex', user: { username: 'handle-owner' } } as never;
		const lookup = vi.fn<MemberNames['lookup']>(
			async () => (userId) => (userId === 'id-owner-1111' ? owner : undefined),
		);
		const members = { 'id-owner-1111': false, 'id-plain-2222': false, 'id-new-4444': false } as const;
		return { lookup, ...setUp({ memberNames: { lookup }, members }) };
	}

	it('builds once for those who see no usernames and once for those who do, each stream with its own place', async () => {
		const { app, c, lookup } = counted();
		const plain = (await openStream(app, c, session('id-plain-2222'))).events!;
		const other = (await openStream(app, c, session('id-new-4444'))).events!;
		const owner = (await openStream(app, c, session('id-owner-1111'))).events!;
		for (const events of [plain, other, owner]) await events.next();
		// Each stream's opening read is its own.
		expect(lookup).toHaveBeenCalledTimes(3);

		// Joining after the plain member, so the owner is second.
		markObtained('g1', item(c, 'Fox').id, 'id-owner-1111', 'id-owner-1111', NOW + 1);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		const [plainPage, otherPage, ownerPage] = [
			JSON.parse(((await plain.next()) as SseEvent).data),
			JSON.parse(((await other.next()) as SseEvent).data),
			JSON.parse(((await owner.next()) as SseEvent).data),
		];

		expect(lookup).toHaveBeenCalledTimes(5);
		expect(plainPage.you).toBe(0);
		expect(otherPage.you).toBeNull();
		expect(ownerPage.you).toBe(1);
		expect({ ...plainPage, you: null }).toEqual(otherPage);
		expect(JSON.stringify(ownerPage)).toContain('handle-owner');
		expect(JSON.stringify(plainPage)).not.toContain('handle-');
	});

	// B8's plan asked how many builds a moderator's page adds: none, as when
	// members joined is sent beside the shared page.
	// Since decision 0029 every moderator sees usernames, so a moderator's
	// build is shared with the others who see them (the owner here), each with
	// their own place and when members joined beside it.
	it("shares a moderator's build with those who see the same names, adding when members joined beside it", async () => {
		setRoles('g1', { moderator: ['r-mod'] });
		const { app, c, lookup } = counted();
		const moderator = (await openStream(app, c, session('id-plain-2222'))).events!;
		const owner = (await openStream(app, c, session('id-owner-1111'))).events!;
		for (const events of [moderator, owner]) await events.next();

		markObtained('g1', item(c, 'Fox').id, 'id-plain-2222', 'id-plain-2222', NOW);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		const moderatorPage = JSON.parse(((await moderator.next()) as SseEvent).data);
		const ownerPage = JSON.parse(((await owner.next()) as SseEvent).data);

		expect(lookup).toHaveBeenCalledTimes(3);
		expect(moderatorPage).toMatchObject({ you: 0, canModerate: true, joinedAt: [NOW] });
		expect(ownerPage).toMatchObject({ you: null, canModerate: true, joinedAt: [NOW], page: moderatorPage.page });
	});

	it("reads afresh for a stream that opens after a change, rather than reusing that change's build", async () => {
		const { app, c, lookup } = counted();
		const first = (await openStream(app, c, session('id-plain-2222'))).events!;
		await first.next();
		markObtained('g1', item(c, 'Fox').id, 'id-plain-2222', 'id-plain-2222', NOW);
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		await first.next();
		expect(lookup).toHaveBeenCalledTimes(2);

		const second = (await openStream(app, c, session('id-new-4444'))).events!;
		await second.next();

		expect(lookup).toHaveBeenCalledTimes(3);
	});

	it('builds again for a change made while the last build waited on names', async () => {
		let answer!: () => void;
		const held = new Promise<void>((resolve) => (answer = resolve));
		const lookup = vi.fn<MemberNames['lookup']>(async () => {
			if (lookup.mock.calls.length === 2) await held;
			return () => undefined;
		});
		const { app, c } = setUp({ memberNames: { lookup } });
		const events = (await openStream(app, c, session('id-plain-2222'))).events!;
		await events.next();

		const fox = item(c, 'Fox');
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		markObtained('g1', fox.id, 'id-plain-2222', 'id-plain-2222', NOW);
		answer();
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		await events.next();
		const latest = pageOf(await events.next());

		expect(lookup).toHaveBeenCalledTimes(3);
		expect(obtainedIds(latest, 0)).toContain(fox.id);
	});
});

describe("a read's `afterChange`", () => {
	it('is false when the stream opens and when its viewer may see more or less, true after a change', async () => {
		const read = vi.fn<LiveSource['read']>(async () => ({ data: '{}' }));
		const recheck = vi.fn<LiveSource['recheck']>(async () => null);
		// The first re-check at once (offset 0), then a minute later.
		const streams = new LiveStreams(() => 0);
		const app = new Hono().get('/s', (c) => streams.open(c, 'account', { topic: 'test:shares', read, recheck }));
		const events = eventsOf(await app.request('/s'));
		await events.next();

		notifyChange('test:shares');
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
		await events.next();
		recheck.mockResolvedValueOnce('reread');
		await vi.advanceTimersByTimeAsync(RECHECK_MS);
		await events.nextEvent();

		expect(read.mock.calls.map(([, afterChange]) => afterChange)).toEqual([false, true, false]);
		streams.closeAll();
	});
});

describe('a stream whose source fails', () => {
	// LiveStreams on its own, with a source the test writes: through the app,
	// reading and re-checking catch their own errors.
	function streamOf(source: Partial<Parameters<LiveStreams['open']>[2]>) {
		const streams = new LiveStreams(() => 0.5);
		const app = new Hono().get('/s', (c) =>
			streams.open(c, 'account', {
				topic: 'test:failing-source',
				read: async () => ({ data: '{}' }),
				recheck: async () => null,
				...source,
			}),
		);
		return { streams, app };
	}

	it('ends without an event when reading its page throws, logged, freeing its place and listener', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { streams, app } = streamOf({ read: () => Promise.reject(new Error('disk')) });

		const events = eventsOf(await app.request('/s'));

		expect(await events.next()).toBe('closed');
		await vi.advanceTimersByTimeAsync(0);
		expect(error).toHaveBeenCalledWith(
			'Dashboard: a live stream failed to read its page; ending it:',
			expect.any(Error),
		);
		expect(streams.size).toBe(0);
		expect(__listenerCountForTests('test:failing-source')).toBe(0);
	});

	it('stays open when a re-check throws, logged, and re-checks a minute later', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const recheck = vi.fn(() => Promise.reject(new Error('Discord')));
		const { streams, app } = streamOf({ recheck });
		const events = eventsOf(await app.request('/s'));
		await events.next();

		await vi.advanceTimersByTimeAsync(RECHECK_MS / 2);
		expect(recheck).toHaveBeenCalledOnce();
		expect(error).toHaveBeenCalledWith('Dashboard: a live stream failed to re-check its viewer:', expect.any(Error));
		await vi.advanceTimersByTimeAsync(RECHECK_MS - 1);
		expect(recheck).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(1);
		expect(recheck).toHaveBeenCalledTimes(2);

		expect(streams.size).toBe(1);
		streams.closeAll();
	});
});
