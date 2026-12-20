import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { __resetForTests } from '../../src/core/database.ts';
import {
	type Envelope,
	MAX_CLOCK_SKEW_MS,
	deriveKeys,
	newBridgeSecret,
	open,
	seal,
} from '../../src/minecraft/bridge/seal.ts';
import { HelperHub } from '../../src/minecraft/helperHub.ts';
import { LinkCodes, MAX_WRONG_TRIES } from '../../src/minecraft/linking.ts';
import {
	BRIDGE_REQUESTS_PER_MINUTE,
	HELPER_VISITOR_REQUESTS_PER_MINUTE,
	MAX_REQUEST_BYTES,
} from '../../src/minecraft/helperRoutes.ts';
import {
	type BridgeKeys,
	getBridgeLinks,
	saveLink,
	setLinkPicture,
	setPlayerPicture,
	updateBridgeSettings,
} from '../../src/minecraft/storage.ts';
import { testBridge } from './testBridge.ts';

const STARTED = 1_790_000_000_000;
const ADDRESS = '203.0.113.5';
let time = STARTED;
const now = () => time;

beforeEach(() => {
	__resetForTests();
	time = STARTED;
});

afterEach(() => {
	vi.restoreAllMocks();
});

function pairedBridge(keys: BridgeKeys = deriveKeys(newBridgeSecret())) {
	const bridge = testBridge({ keys, now: time });
	return { id: bridge.id, keys };
}

function setup(auth: AuthConfig | null = null) {
	const hub = new HelperHub(now);
	const linkCodes = new LinkCodes(now);
	const app = createApp({ auth, now, helpers: hub, linkCodes });
	return { hub, linkCodes, app };
}

type App = ReturnType<typeof setup>['app'];

function post(app: App, route: string, body: string, headers: Record<string, string> = {}) {
	return app.request(`/minecraft/${route}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'cf-connecting-ip': ADDRESS, ...headers },
		body,
	});
}

/** As the helper does: seals the message, sends it, and opens the sealed answer. */
async function call(
	app: App,
	bridge: { id: string; keys: BridgeKeys },
	route: string,
	message: unknown,
	sentAt = time,
	signal?: AbortSignal,
) {
	const request = seal(bridge.keys, 'request', { bridgeId: bridge.id, route }, message, sentAt);
	const response = await app.request(`/minecraft/${route}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'cf-connecting-ip': ADDRESS },
		body: JSON.stringify(request),
		signal: signal ?? null,
	});
	const body = (await response.json()) as Envelope;
	const opened = open(bridge.keys, 'response', { bridgeId: bridge.id, route, replyTo: request.iv }, body);
	if (!opened.ok) throw new Error(`answer didn't open: ${opened.reason}`);
	return { status: response.status, message: opened.message, sentAt: opened.sentAt, request, body };
}

async function connect(app: App, bridge: { id: string; keys: BridgeKeys }): Promise<string> {
	const { status, message } = await call(app, bridge, 'connect', {});
	expect(status).toBe(200);
	return (message as { session: string }).session;
}

describe("the Minecraft helper's endpoint", () => {
	it('connects, then hands over the messages waiting, sealed as the answer to that poll', async () => {
		const { hub, app } = setup();
		const bridge = pairedBridge();
		const session = await connect(app, bridge);
		hub.deliver(bridge.id, { kind: 'chat', name: 'Alex', text: 'hi' });

		const answer = await call(app, bridge, 'poll', { session });

		expect(answer.status).toBe(200);
		expect(answer.message).toEqual({ messages: [{ kind: 'chat', name: 'Alex', text: 'hi' }] });
		// Sealed with the bot's time, and bound to the request it answers.
		expect(answer.sentAt).toBe(time);
		const other = seal(bridge.keys, 'request', { bridgeId: bridge.id, route: 'poll' }, { session }, time);
		expect(
			open(bridge.keys, 'response', { bridgeId: bridge.id, route: 'poll', replyTo: other.iv }, answer.body),
		).toEqual({ ok: false, reason: 'forged' });
	});

	it("keeps the server's state a helper reports, shown while its session is live (decision 0015)", async () => {
		const { app, hub } = setup();
		const bridge = pairedBridge();
		const session = hub.connect(bridge.id);

		const answer = await call(app, bridge, 'state', { session, up: true, players: ['Steve', 'Alex'] });

		expect(answer).toMatchObject({ status: 200, message: {} });
		expect(hub.stateOf(bridge.id)).toMatchObject({ up: true, players: ['Steve', 'Alex'] });
	});

	it('answers a state report it can’t read, or without a session, 400, sealed, keeping the last', async () => {
		const { app, hub } = setup();
		const bridge = pairedBridge();
		const session = hub.connect(bridge.id);
		await call(app, bridge, 'state', { session, up: false, players: [] });

		for (const message of [
			{ session, up: 'maybe', players: [] },
			{ up: true, players: [] },
		]) {
			expect(await call(app, bridge, 'state', message)).toMatchObject({
				status: 400,
				message: { error: 'bad-request' },
			});
		}
		expect(hub.stateOf(bridge.id)).toMatchObject({ up: false });
	});

	it('answers a taken-over or lapsed session as a poll would, keeping the live helper’s state', async () => {
		const { app, hub } = setup();
		const bridge = pairedBridge();
		const old = hub.connect(bridge.id);
		const current = hub.connect(bridge.id);
		await call(app, bridge, 'state', { session: current, up: true, players: ['Steve'] });

		expect(await call(app, bridge, 'state', { session: old, up: false, players: [] })).toMatchObject({
			status: 409,
			message: { error: 'taken-over' },
		});
		expect(await call(app, bridge, 'state', { session: 'gone', up: false, players: [] })).toMatchObject({
			status: 409,
		});
		expect(hub.stateOf(bridge.id)).toMatchObject({ up: true });
	});

	it('drops a state report sealed before the one it has, answering 200', async () => {
		const { app, hub } = setup();
		const bridge = pairedBridge();
		const session = hub.connect(bridge.id);
		await call(app, bridge, 'state', { session, up: true, players: ['Steve'] }, time + 2000);

		const late = await call(app, bridge, 'state', { session, up: false, players: [] }, time + 1000);

		expect(late).toMatchObject({ status: 200 });
		expect(hub.stateOf(bridge.id)).toMatchObject({ up: true, players: ['Steve'] });
	});

	it("answers a connect with the bridge's settings, the dashboard's pictures among them", async () => {
		const { app } = setup();
		const bridge = pairedBridge();
		updateBridgeSettings(bridge.id, { prefix: '[DC]', colour: 'gold', defaultPicture: 'skin' });
		setPlayerPicture(bridge.id, 'Steve', 'generated:3');

		const { message } = await call(app, bridge, 'connect', {});

		expect(message).toEqual({
			session: expect.any(String),
			settings: {
				kind: 'settings',
				serverName: 'Survival',
				prefix: '[DC]',
				colour: 'gold',
				defaultPicture: 'skin',
				pictures: [{ name: 'Steve', picture: 'generated:3' }],
				hiddenPosts: [],
			},
		});
	});

	it('holds a poll until a message comes', async () => {
		const { hub, app } = setup();
		const bridge = pairedBridge();
		const session = await connect(app, bridge);

		const answer = call(app, bridge, 'poll', { session });
		await vi.waitFor(() => expect(hub.__isPollHeldForTests(bridge.id)).toBe(true));
		hub.deliver(bridge.id, 'late');

		await expect(answer).resolves.toMatchObject({ status: 200, message: { messages: ['late'] } });
	});

	it('leaves a message for the next poll when the helper hangs up on a held one', async () => {
		const { hub, app } = setup();
		const bridge = pairedBridge();
		const session = await connect(app, bridge);
		const controller = new AbortController();

		const abandoned = call(app, bridge, 'poll', { session }, time, controller.signal);
		await vi.waitFor(() => expect(hub.__isPollHeldForTests(bridge.id)).toBe(true));
		controller.abort();
		await vi.waitFor(() => expect(hub.__isPollHeldForTests(bridge.id)).toBe(false));
		await abandoned.catch(() => {});
		hub.deliver(bridge.id, 'kept');

		await expect(call(app, bridge, 'poll', { session })).resolves.toMatchObject({ message: { messages: ['kept'] } });
	});

	it('answers a taken-over helper 409 and an ended session 410, both sealed', async () => {
		const { app } = setup();
		const bridge = pairedBridge();
		const old = await connect(app, bridge);
		await connect(app, bridge);

		await expect(call(app, bridge, 'poll', { session: old })).resolves.toMatchObject({
			status: 409,
			message: { error: 'taken-over' },
		});
		await expect(call(app, bridge, 'poll', { session: 'unknown' })).resolves.toMatchObject({
			status: 409,
		});

		const fresh = setup();
		const restarted = await call(fresh.app, bridge, 'poll', { session: old });
		expect(restarted).toMatchObject({ status: 410, message: { error: 'session-ended' } });
	});

	it.each([
		['connect', 'not an object'],
		['connect', null],
		['poll', {}],
		['poll', { session: 42 }],
		['poll', ['session']],
	])('answers %s with %j 400, sealed', async (route, message) => {
		const { app } = setup();
		const bridge = pairedBridge();

		await expect(call(app, bridge, route, message)).resolves.toMatchObject({
			status: 400,
			message: { error: 'bad-request' },
		});
	});

	describe('refused before the seal opens, in the clear', () => {
		it('answers an unknown bridge and a forged seal alike, 401', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const stranger = { id: 'BBBBBBBBBBBBBBBBBBBBBB', keys: bridge.keys };
			const forger = { id: bridge.id, keys: deriveKeys(newBridgeSecret()) };

			for (const who of [stranger, forger]) {
				const body = JSON.stringify(seal(who.keys, 'request', { bridgeId: who.id, route: 'connect' }, {}, time));
				const response = await post(app, 'connect', body);
				expect(response.status).toBe(401);
				expect(await response.json()).toEqual({ error: 'unauthorized' });
			}
		});

		it('refuses a body sealed for another route', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const forConnect = seal(bridge.keys, 'request', { bridgeId: bridge.id, route: 'connect' }, {}, time);

			const response = await post(app, 'poll', JSON.stringify(forConnect));

			expect(response.status).toBe(401);
		});

		it('refuses a sealed answer sent back as a request', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const answer = seal(bridge.keys, 'response', { bridgeId: bridge.id, route: 'connect' }, {}, time);

			expect((await post(app, 'connect', JSON.stringify(answer))).status).toBe(401);
		});

		it.each([
			['text that is not JSON', 'not json'],
			['JSON that is not an envelope', JSON.stringify({ hello: 'there' })],
			['an envelope of another version', JSON.stringify({ v: 2, bridge: 'AAAAAAAAAAAAAAAAAAAAAA', iv: '', box: '' })],
		])('answers %s 400', async (_, body) => {
			const { app } = setup();

			const response = await post(app, 'connect', body);

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'malformed' });
		});

		// Form-like types too: Hono's CSRF check is log-out's alone (decision 0038).
		it.each(['application/xml', 'application/x-www-form-urlencoded', 'text/plain'])(
			'takes JSON only, refusing %s',
			async (type) => {
				const { app } = setup();
				const bridge = pairedBridge();
				const body = JSON.stringify(seal(bridge.keys, 'request', { bridgeId: bridge.id, route: 'connect' }, {}, time));

				const response = await post(app, 'connect', body, { 'content-type': type });

				expect(response.status).toBe(415);
				expect(await response.json()).toEqual({ error: 'json-only' });
			},
		);

		it('refuses a body over MAX_REQUEST_BYTES by its Content-Length', async () => {
			const { app } = setup();

			const response = await post(app, 'connect', 'x'.repeat(MAX_REQUEST_BYTES + 1));

			expect(response.status).toBe(413);
			expect(await response.json()).toEqual({ error: 'too-large' });
		});

		it('stops reading a body sent without a length once it passes MAX_REQUEST_BYTES', async () => {
			const { app } = setup();
			let chunksRead = 0;
			const chunk = new Uint8Array(1024);
			const endless = new ReadableStream<Uint8Array>({
				pull(controller) {
					chunksRead++;
					controller.enqueue(chunk);
				},
			});

			const response = await app.request('/minecraft/connect', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
				body: endless,
				duplex: 'half',
			} as RequestInit);

			expect(response.status).toBe(413);
			expect(chunksRead).toBeLessThan(MAX_REQUEST_BYTES / 1024 + 5);
		});

		it('refuses a replayed request', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const body = JSON.stringify(seal(bridge.keys, 'request', { bridgeId: bridge.id, route: 'connect' }, {}, time));
			expect((await post(app, 'connect', body)).status).toBe(200);

			const again = await post(app, 'connect', body);

			expect(again.status).toBe(400);
			expect(await again.json()).toEqual({ error: 'replayed' });
		});
	});

	describe('a helper whose clock is off', () => {
		it('gets the bot’s time, sealed, so it can correct for it', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			time += 10 * 60_000;

			const answer = await call(app, bridge, 'connect', {}, time - MAX_CLOCK_SKEW_MS - 1);

			expect(answer).toMatchObject({ status: 400, message: { error: 'clock' }, sentAt: time });
		});

		it('is refused for anything sealed before the bot started, so a capture can’t be replayed after a deploy', async () => {
			const { app } = setup();
			const bridge = pairedBridge();

			const answer = await call(app, bridge, 'connect', {}, STARTED - 1);

			expect(answer).toMatchObject({ status: 400, message: { error: 'clock' } });
		});
	});

	describe('rate limits', () => {
		it('limits each bridge before looking it up, answering with Retry-After', async () => {
			const { app } = setup();
			const unknown = JSON.stringify({
				v: 1,
				bridge: 'CCCCCCCCCCCCCCCCCCCCCC',
				iv: 'AAAAAAAAAAAAAAAA',
				box: 'A'.repeat(22),
			});
			for (let i = 0; i < BRIDGE_REQUESTS_PER_MINUTE; i++) {
				expect((await post(app, 'poll', unknown, { 'cf-connecting-ip': `198.51.100.${i % 200}` })).status).toBe(401);
			}

			const limited = await post(app, 'poll', unknown, { 'cf-connecting-ip': '192.0.2.1' });

			expect(limited.status).toBe(429);
			expect(limited.headers.get('retry-after')).toBe('60');
			// Another bridge isn't held back by it.
			const bridge = pairedBridge();
			expect((await call(app, bridge, 'connect', {})).status).toBe(200);
		});

		it('limits each address before reading anything', async () => {
			const { app } = setup();
			for (let i = 0; i < HELPER_VISITOR_REQUESTS_PER_MINUTE; i++) {
				expect((await post(app, 'connect', 'not json')).status).toBe(400);
			}

			const limited = await post(app, 'connect', 'not json');

			expect(limited.status).toBe(429);
			expect(await limited.json()).toEqual({ error: 'rate-limited' });
			time += 60_000;
			expect((await post(app, 'connect', 'not json')).status).toBe(400);
		});

		it('doesn’t count the helper’s requests against the pages’ limit for that address', async () => {
			const { app } = setup();
			for (let i = 0; i < 100; i++) await post(app, 'connect', 'not json');

			// The bare address redirects to /app/ (decision 0038): let through, not refused with a 429.
			const page = await app.request('/', { headers: { 'cf-connecting-ip': ADDRESS } });

			expect(page.status).toBe(302);
		});
	});

	describe("a player's `!link` report", () => {
		const MOJANG_UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

		it('links the player to the member given the code, answering sealed with what to tell them', async () => {
			const { app, linkCodes } = setup();
			const bridge = pairedBridge();
			const code = linkCodes.issue(bridge.id, 'Steve', 'u1');

			// No session needed: the seal is what proves the bridge.
			const answer = await call(app, bridge, 'link', { player: 'Steve', code, uuid: MOJANG_UUID, onlineMode: true });

			expect(answer.status).toBe(200);
			expect(answer.message).toEqual({
				result: 'linked',
				text: 'Linked Steve to your Discord account. Choose your picture in the dashboard.',
			});
			expect(getBridgeLinks(bridge.id)).toEqual([expect.objectContaining({ name: 'Steve', user_id: 'u1' })]);
		});

		it("gives My Minecraft accounts on the bridge's server with the answer, once the dashboard has an address", async () => {
			const { app, linkCodes } = setup({ clientId: 'c', clientSecret: 's', origin: 'https://dash.example' });
			const bridge = pairedBridge();
			const code = linkCodes.issue(bridge.id, 'Steve', 'u1');

			const answer = await call(app, bridge, 'link', { player: 'Steve', code, uuid: MOJANG_UUID, onlineMode: true });

			expect(answer.message).toEqual({
				result: 'linked',
				text: 'Linked Steve to your Discord account. Choose your picture in the dashboard.',
				url: 'https://dash.example/app/servers/g1/minecraft/accounts',
			});
		});

		it('checks a code only against the bridge it was given for', async () => {
			const { app, linkCodes } = setup();
			const given = pairedBridge();
			const other = pairedBridge();
			const code = linkCodes.issue(given.id, 'Steve', 'u1');

			const answer = await call(app, other, 'link', { player: 'Steve', code, uuid: MOJANG_UUID, onlineMode: true });

			expect(answer.message).toMatchObject({ result: 'no-code' });
			expect(getBridgeLinks(other.id)).toEqual([]);
		});

		it('answers a report it can’t read 400, sealed, touching no code', async () => {
			const { app, linkCodes } = setup();
			const bridge = pairedBridge();
			const code = linkCodes.issue(bridge.id, 'Steve', 'u1');

			for (let i = 0; i < MAX_WRONG_TRIES; i++) {
				const answer = await call(app, bridge, 'link', { player: 'Steve', code: 'guess', onlineMode: true });
				expect(answer).toMatchObject({ status: 400, message: { error: 'bad-request' } });
			}

			expect(linkCodes.check(bridge.id, 'Steve', code, false)).toEqual({ kind: 'right', userId: 'u1' });
		});

		it("counts reports against the bridge's rate limit", async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const report = { player: 'Steve', code: '123456', uuid: MOJANG_UUID, onlineMode: true };
			for (let i = 0; i < BRIDGE_REQUESTS_PER_MINUTE - 1; i++) {
				await call(app, bridge, i === 0 ? 'connect' : 'link', i === 0 ? {} : report);
			}
			expect((await call(app, bridge, 'link', report)).status).toBe(200);

			const request = seal(bridge.keys, 'request', { bridgeId: bridge.id, route: 'link' }, report, time);
			const limited = await post(app, 'link', JSON.stringify(request));

			expect(limited.status).toBe(429);
		});
	});

	describe('a player logging in', () => {
		const MOJANG_UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

		function withMember(displayAvatarURL = vi.fn(() => 'https://cdn.discordapp.com/avatars/u1/abc.png?size=128')) {
			const guild = { id: 'g1', members: { fetch: vi.fn(() => Promise.resolve({ displayAvatarURL })) } };
			const client = {
				guilds: { cache: { get: (id: string) => (id === 'g1' ? guild : undefined), values: () => [] } },
			};
			const hub = new HelperHub(now);
			return { hub, guild, app: createApp({ auth: null, now, helpers: hub, client: client as never }) };
		}

		it("answers with a linked member's Discord picture, sealed, with no session needed", async () => {
			const { app, guild } = withMember();
			const bridge = pairedBridge();
			saveLink({ bridgeId: bridge.id, name: 'Steve', userId: 'u1', uuid: MOJANG_UUID, now: time });
			setLinkPicture(bridge.id, 'Steve', 'u1', 'discord');

			const answer = await call(app, bridge, 'joined', { player: 'Steve', uuid: MOJANG_UUID });

			expect(answer).toMatchObject({
				status: 200,
				message: { url: 'https://cdn.discordapp.com/avatars/u1/abc.png?size=128' },
			});
			expect(guild.members.fetch).toHaveBeenCalledWith({ user: 'u1', force: true, cache: false });
		});

		it('answers null for a player with no link, for the bridge’s own pictures', async () => {
			const { app } = withMember();
			const bridge = pairedBridge();

			const answer = await call(app, bridge, 'joined', { player: 'Steve', uuid: MOJANG_UUID });

			expect(answer).toMatchObject({ status: 200, message: { url: null } });
		});

		it('looks a link up only on its own bridge', async () => {
			const { app } = withMember();
			const linked = pairedBridge();
			const other = pairedBridge();
			saveLink({ bridgeId: linked.id, name: 'Steve', userId: 'u1', uuid: MOJANG_UUID, now: time });
			setLinkPicture(linked.id, 'Steve', 'u1', 'skin');

			const answer = await call(app, other, 'joined', { player: 'Steve', uuid: MOJANG_UUID });

			expect(answer.message).toEqual({ url: null });
		});

		it('answers a report it can’t read 400, sealed', async () => {
			const { app } = withMember();
			const bridge = pairedBridge();

			const answer = await call(app, bridge, 'joined', { player: 'Steve' });

			expect(answer).toMatchObject({ status: 400, message: { error: 'bad-request' } });
		});

		it('tells a connected helper about a name once it links, as relinking keeps a chosen picture', async () => {
			const { hub, app } = withMember();
			const linkCodes = new LinkCodes(now);
			const linking = createApp({ auth: null, now, helpers: hub, linkCodes });
			const bridge = pairedBridge();
			const session = await connect(app, bridge);
			const code = linkCodes.issue(bridge.id, 'Steve', 'u1');

			await call(linking, bridge, 'link', { player: 'Steve', code: '000000', uuid: MOJANG_UUID, onlineMode: true });
			await call(linking, bridge, 'link', { player: 'Steve', code, uuid: MOJANG_UUID, onlineMode: true });

			// Only the right code queued it.
			const poll = await call(app, bridge, 'poll', { session });
			expect(poll.message).toEqual({ messages: [{ kind: 'link-changed', name: 'Steve' }] });
		});
	});

	describe("the relay's announcement", () => {
		it('asks the announcer on each sealed request, connect and poll alike, and never on a forged one', async () => {
			const ensure = vi.fn(() => Promise.resolve());
			const app = createApp({
				auth: null,
				now,
				helpers: new HelperHub(now),
				announcer: { ensure, close: vi.fn() },
			});
			const bridge = pairedBridge();

			const forged = seal(
				deriveKeys(newBridgeSecret()),
				'request',
				{ bridgeId: bridge.id, route: 'connect' },
				{},
				time,
			);
			expect((await post(app, 'connect', JSON.stringify(forged))).status).toBe(401);
			expect(ensure).not.toHaveBeenCalled();

			await connect(app, bridge);
			expect(ensure).toHaveBeenCalledOnce();
			expect(ensure).toHaveBeenLastCalledWith(expect.objectContaining({ id: bridge.id, chat_channel_id: 'chat' }));

			// A poll of an unknown session (410) still proves the helper is there.
			await call(app, bridge, 'poll', { session: 'not-a-session' });
			expect(ensure).toHaveBeenCalledTimes(2);
		});

		it('never asks it for a replayed or stale request', async () => {
			const ensure = vi.fn(() => Promise.resolve());
			const app = createApp({ auth: null, now, helpers: new HelperHub(now), announcer: { ensure, close: vi.fn() } });
			const bridge = pairedBridge();
			const { request } = await call(app, bridge, 'connect', {});
			ensure.mockClear();

			expect((await post(app, 'connect', JSON.stringify(request))).status).toBe(400);
			const stale = await call(app, bridge, 'connect', {}, time - MAX_CLOCK_SKEW_MS - 1);
			expect(stale.message).toEqual({ error: 'clock' });

			expect(ensure).not.toHaveBeenCalled();
		});
	});
});
