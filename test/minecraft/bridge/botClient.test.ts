import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import { createApp } from '../../../src/dashboard/app.ts';
import {
	MAX_BACKOFF_MS,
	MAX_LINK_URL_LENGTH,
	MIN_EMPTY_POLL_GAP_MS,
	MIN_STATE_GAP_MS,
	REPORT_DEADLINE_MS,
	REPORT_TIMEOUT_MS,
	createBotClient,
	type BotChat,
	type BotClient,
	type StopReason,
} from '../../../src/minecraft/bridge/botClient.ts';
import {
	deriveKeys,
	newBridgeSecret,
	open,
	parseEnvelope,
	seal,
	type Envelope,
} from '../../../src/minecraft/bridge/seal.ts';
import { HelperHub } from '../../../src/minecraft/helperHub.ts';
import { LinkCodes } from '../../../src/minecraft/linking.ts';
import { createBridge, getLink, saveLink, setLinkPicture } from '../../../src/minecraft/storage.ts';

const URL_BASE = 'http://127.0.0.1:3000/minecraft/';

let client: BotClient | null = null;

beforeEach(() => {
	__resetForTests();
});

afterEach(async () => {
	await client?.stop();
	client = null;
	vi.useRealTimers();
});

function start(options: Parameters<typeof createBotClient>[0]) {
	client = createBotClient(options);
	client.start();
	return client;
}

describe("the helper's connection, against the bot's real endpoint", () => {
	it('connects, hands over the chat the bot queues, and stops a held poll at once', async () => {
		const secret = newBridgeSecret();
		const bridge = createBridge({
			guildId: 'g1',
			chat: { channelId: 'chat', webhookId: 'wh-chat', token: 'tok-chat' },
			alerts: { channelId: 'alerts', webhookId: 'wh-alerts', token: 'tok-alerts' },
			keys: deriveKeys(secret),
			serverName: 'Survival',
			now: Date.now(),
		});
		const hub = new HelperHub();
		const app = createApp({ auth: null, helpers: hub });
		// As fetch: a request whose signal aborts rejects, as Node's fetch does.
		const viaApp: typeof fetch = (input, init) =>
			new Promise((resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
				const headers = { ...(init?.headers as Record<string, string>), 'cf-connecting-ip': '203.0.113.9' };
				Promise.resolve(app.request(String(input), { ...init, headers })).then(resolve, reject);
			});
		const received: BotChat[] = [];
		const log = vi.fn();

		start({
			bot: { url: URL_BASE, bridge: bridge.id, secret },
			onChat: (chat) => received.push(...chat),
			onStopped: vi.fn(),
			fetch: viaApp,
			log,
		});
		await vi.waitFor(() => expect(hub.__isPollHeldForTests(bridge.id)).toBe(true));
		hub.deliver(bridge.id, { kind: 'chat', name: 'Alex', text: 'hi' });
		await vi.waitFor(() => expect(received).toEqual([{ kind: 'chat', name: 'Alex', text: 'hi' }]));

		await vi.waitFor(() => expect(hub.__isPollHeldForTests(bridge.id)).toBe(true));
		const stopping = Date.now();
		await client!.stop();
		expect(Date.now() - stopping).toBeLessThan(1000);
		expect(log).toHaveBeenCalledWith('connected to the bot');
	});

	it("tells the bot the server's state once connected, the latest after a change, and again after connecting anew", async () => {
		const secret = newBridgeSecret();
		const bridge = createBridge({
			guildId: 'g1',
			chat: { channelId: 'chat', webhookId: 'wh-chat', token: 'tok-chat' },
			alerts: { channelId: 'alerts', webhookId: 'wh-alerts', token: 'tok-alerts' },
			keys: deriveKeys(secret),
			serverName: 'Survival',
			now: Date.now(),
		});
		const hub = new HelperHub();
		const app = createApp({ auth: null, helpers: hub });
		const viaApp: typeof fetch = (input, init) =>
			new Promise((resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
				const headers = { ...(init?.headers as Record<string, string>), 'cf-connecting-ip': '203.0.113.9' };
				Promise.resolve(app.request(String(input), { ...init, headers })).then(resolve, reject);
			});
		const connecting = createBotClient({
			bot: { url: URL_BASE, bridge: bridge.id, secret },
			onChat: vi.fn(),
			onStopped: vi.fn(),
			fetch: viaApp,
		});
		client = connecting;

		// Real time here, and a report waits up to MIN_STATE_GAP_MS after the
		// last: past waitFor's default 1 s on a busy machine.
		const within = { timeout: MIN_STATE_GAP_MS * 5 };

		// Before it's connected: kept, and sent once it is.
		connecting.reportState({ up: true, players: [] });
		connecting.start();
		await vi.waitFor(() => expect(hub.stateOf(bridge.id)).toMatchObject({ up: true, players: [] }), within);

		connecting.reportState({ up: true, players: ['Steve'] });
		connecting.reportState({ up: true, players: ['Steve', 'Alex'] });
		await vi.waitFor(() => expect(hub.stateOf(bridge.id)).toMatchObject({ players: ['Steve', 'Alex'] }), within);

		// The session ends (as after a bot restart), so the helper connects
		// again, which has the bot forget the state; the helper tells it again.
		hub.end(bridge.id);
		await vi.waitFor(() => expect(hub.stateOf(bridge.id)).toMatchObject({ players: ['Steve', 'Alex'] }), within);
	});
});

// A fake bot answering each request with the next scripted reply, sealed as
// the real one seals them, so each kind of answer can be tried on its own.
const BRIDGE = 'AAECAwQFBgcICQoLDA0ODw';
type Reply =
	| { status: number; sealed: unknown; botTime?: number; keys?: ReturnType<typeof deriveKeys>; delayMs?: number }
	| { status: number; plain: string; headers?: Record<string, string> }
	| { fail: true };

function scriptedBot(replies: Reply[]) {
	const secret = newBridgeSecret();
	const keys = deriveKeys(secret);
	const requests: { route: string; message: unknown; sentAt: number; at: number }[] = [];
	const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
		const route = String(input).slice(URL_BASE.length);
		const envelope = parseEnvelope(JSON.parse(String(init!.body))) as Envelope;
		const opened = open(keys, 'request', { bridgeId: BRIDGE, route }, envelope);
		if (!opened.ok) throw new Error('the client sent something that did not open');
		requests.push({ route, message: opened.message, sentAt: opened.sentAt, at: Date.now() });
		const reply = replies.shift();
		// Past the script, a held poll, as the real bot's: answering at once
		// would have the client poll in a loop that never lets timers run.
		if (!reply) {
			return new Promise<Response>((_, reject) =>
				init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
			);
		}
		if ('fail' in reply) throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
		if ('plain' in reply) return new Response(reply.plain, { status: reply.status, headers: reply.headers ?? {} });
		// Answered later than the requests after it, as a slow request would be.
		if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
		const answer = seal(
			reply.keys ?? keys,
			'response',
			{ bridgeId: BRIDGE, route, replyTo: envelope.iv },
			reply.sealed,
			reply.botTime ?? Date.now(),
		);
		return new Response(JSON.stringify(answer), {
			status: reply.status,
			headers: { 'content-type': 'application/json' },
		});
	});
	return { bot: { url: URL_BASE, bridge: BRIDGE, secret }, fetchFn, requests };
}

const connected: Reply = { status: 200, sealed: { session: 's1' } };

function startScripted(
	replies: Reply[],
	extra: {
		url?: string;
		requestTimeoutMs?: number;
		onChat?: (chat: BotChat[]) => void;
		onSettings?: (settings: unknown) => void;
		onLinkChanged?: (names: string[]) => void;
	} = {},
) {
	const scripted = scriptedBot(replies);
	const onChat = vi.fn<(chat: BotChat[]) => void>(extra.onChat);
	const onStopped = vi.fn<(reason: StopReason) => void>();
	const log = vi.fn();
	start({
		bot: { ...scripted.bot, url: extra.url ?? scripted.bot.url },
		onChat,
		onStopped,
		fetch: scripted.fetchFn,
		log,
		...(extra.onSettings ? { onSettings: extra.onSettings } : {}),
		...(extra.onLinkChanged ? { onLinkChanged: extra.onLinkChanged } : {}),
		...(extra.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: extra.requestTimeoutMs }),
	});
	return { ...scripted, onChat, onStopped, log };
}

describe("the helper's connection, answer by answer", () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: 1_790_000_000_000 });
	});

	it('polls with its session, passing on chat and skipping kinds it does not know', async () => {
		const { requests, onChat } = startScripted([
			connected,
			{
				status: 200,
				sealed: { messages: [{ kind: 'chat', name: 'Alex', text: 'hi' }, { kind: 'newer-thing' }, { kind: 'chat' }] },
			},
		]);
		await vi.advanceTimersByTimeAsync(0);

		expect(requests.slice(0, 3).map((r) => [r.route, r.message])).toEqual([
			['connect', {}],
			['poll', { session: 's1' }],
			['poll', { session: 's1' }],
		]);
		expect(onChat).toHaveBeenCalledExactlyOnceWith([{ kind: 'chat', name: 'Alex', text: 'hi' }]);
	});

	it("sends the server's state with its session once connected, and one that failed again after the next poll answer", async () => {
		const { requests, log } = startScripted([
			connected,
			{ fail: true },
			{ status: 200, sealed: { messages: [] } },
			{ status: 200, sealed: {} },
		]);
		client!.reportState({ up: true, players: ['Steve'] });
		await vi.advanceTimersByTimeAsync(MIN_EMPTY_POLL_GAP_MS);

		const state = { session: 's1', up: true, players: ['Steve'] };
		expect(requests.map((r) => [r.route, r.message])).toEqual([
			['connect', {}],
			['state', state],
			['poll', { session: 's1' }],
			['state', state],
			['poll', { session: 's1' }],
		]);
		expect(log).toHaveBeenCalledWith("couldn't tell the bot the server's state (fetch failed: ECONNREFUSED)");
	});

	it('sends no state before it has one, and one report at a time', async () => {
		const { requests } = startScripted([connected]);
		await vi.advanceTimersByTimeAsync(0);
		expect(requests.map((r) => r.route)).toEqual(['connect', 'poll']);

		// The first report is held by the scripted bot past its script: the two
		// after it wait for it rather than going alongside.
		client!.reportState({ up: true, players: [] });
		client!.reportState({ up: true, players: ['Steve'] });
		client!.reportState({ up: true, players: ['Steve', 'Alex'] });
		await vi.advanceTimersByTimeAsync(MIN_STATE_GAP_MS * 5);
		expect(requests.map((r) => r.route)).toEqual(['connect', 'poll', 'state']);
	});

	it(`sends the latest state once the last report is answered, at most one every ${MIN_STATE_GAP_MS / 1000} s`, async () => {
		const { requests } = startScripted([connected, { status: 200, sealed: {} }]);
		client!.reportState({ up: true, players: [] });
		await vi.advanceTimersByTimeAsync(0);

		client!.reportState({ up: true, players: ['Steve'] });
		client!.reportState({ up: true, players: ['Steve', 'Alex'] });
		await vi.advanceTimersByTimeAsync(MIN_STATE_GAP_MS - 1);
		expect(requests.filter((r) => r.route === 'state')).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);

		expect(requests.filter((r) => r.route === 'state').map((r) => r.message)).toEqual([
			{ session: 's1', up: true, players: [] },
			{ session: 's1', up: true, players: ['Steve', 'Alex'] },
		]);
	});

	it('sends the state with the new session at once when the bot reconnected while a report was on its way', async () => {
		const { requests } = startScripted([
			connected,
			{ status: 409, sealed: { error: 'taken-over' }, delayMs: 100 },
			{ status: 410, sealed: { error: 'session-ended' } },
			{ status: 200, sealed: { session: 's2' } },
		]);
		client!.reportState({ up: true, players: ['Steve'] });
		await vi.advanceTimersByTimeAsync(MIN_STATE_GAP_MS);

		expect(requests.filter((r) => r.route === 'state').map((r) => r.message)).toEqual([
			{ session: 's1', up: true, players: ['Steve'] },
			{ session: 's2', up: true, players: ['Steve'] },
		]);
	});

	it('corrects for its clock once for a state report, then gives up on it until the next poll answer', async () => {
		const botTime = Date.now() + 10 * 60_000;
		const clock: Reply = { status: 400, sealed: { error: 'clock' }, botTime };
		const corrected = startScripted([connected, clock, { status: 200, sealed: {} }]);
		client!.reportState({ up: true, players: [] });
		await vi.advanceTimersByTimeAsync(0);
		const states = corrected.requests.filter((r) => r.route === 'state');
		expect(states).toHaveLength(2);
		expect(Math.abs(states[1]!.sentAt - botTime)).toBeLessThan(1000);
		await client!.stop();

		const twice = startScripted([connected, clock, clock]);
		client!.reportState({ up: true, players: [] });
		await vi.advanceTimersByTimeAsync(MIN_STATE_GAP_MS * 5);
		expect(twice.requests.filter((r) => r.route === 'state')).toHaveLength(2);
	});

	it('logs nothing for a report cut off by stopping, and sends none after', async () => {
		const { requests, log } = startScripted([connected]);
		client!.reportState({ up: true, players: [] });
		await vi.advanceTimersByTimeAsync(0);

		await client!.stop();
		client!.reportState({ up: false, players: [] });
		await vi.advanceTimersByTimeAsync(MIN_STATE_GAP_MS * 5);

		expect(requests.filter((r) => r.route === 'state')).toHaveLength(1);
		expect(log).not.toHaveBeenCalledWith(expect.stringContaining("server's state"));
	});

	it('sends no state once the bot has refused this helper', async () => {
		const { requests } = startScripted([
			connected,
			{ status: 401, plain: '{"error":"unauthorized"}' },
			{ status: 401, plain: '{"error":"unauthorized"}' },
		]);
		client!.reportState({ up: true, players: [] });
		await vi.advanceTimersByTimeAsync(0);
		client!.reportState({ up: false, players: [] });
		await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS * 2);

		expect(requests.map((r) => r.route)).toEqual(['connect', 'state', 'poll']);
	});

	it('connects again when the session ended (410)', async () => {
		const { requests } = startScripted([connected, { status: 410, sealed: { error: 'session-ended' } }]);
		await vi.advanceTimersByTimeAsync(0);

		expect(requests.slice(0, 3).map((r) => r.route)).toEqual(['connect', 'poll', 'connect']);
	});

	it('stops for good when another helper took over (409), or the secret no longer works (401)', async () => {
		const takenOver = startScripted([connected, { status: 409, sealed: { error: 'taken-over' } }]);
		await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS * 2);
		expect(takenOver.onStopped).toHaveBeenCalledExactlyOnceWith('taken-over');
		expect(takenOver.requests).toHaveLength(2);
		await client!.stop();

		const refused = startScripted([{ status: 401, plain: '{"error":"unauthorized"}' }]);
		await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS * 2);
		expect(refused.onStopped).toHaveBeenCalledExactlyOnceWith('unauthorized');
		expect(refused.requests).toHaveLength(1);
	});

	it("doesn't stop for a 409 that isn't sealed by the bot: anyone on the way could send one", async () => {
		const other = deriveKeys(newBridgeSecret());
		const { onStopped, log } = startScripted([
			connected,
			{ status: 409, sealed: { error: 'taken-over' }, keys: other },
		]);
		await vi.advanceTimersByTimeAsync(0);

		expect(onStopped).not.toHaveBeenCalled();
		expect(log).toHaveBeenCalledWith(
			"the bot couldn't be reached (an answer that didn't open (HTTP 409)); trying again in 1 s",
		);
	});

	it("corrects for its clock when the bot refuses its time, sealing the next request in the bot's time", async () => {
		const botTime = Date.now() + 10 * 60_000;
		const { requests } = startScripted([{ status: 400, sealed: { error: 'clock' }, botTime }, connected]);
		await vi.advanceTimersByTimeAsync(0);

		expect(requests[1]!.route).toBe('connect');
		expect(Math.abs(requests[1]!.sentAt - botTime)).toBeLessThan(1000);
	});

	it('backs off after failures, 1 s doubling to 60 s, and starts over once answered', async () => {
		const failures: Reply[] = Array.from({ length: 8 }, () => ({ fail: true }));
		const { requests } = startScripted([...failures, connected, { fail: true }]);
		await vi.advanceTimersByTimeAsync(10 * 60_000);

		const gaps = requests.slice(1, 11).map((r, i) => r.at - requests[i]!.at);
		expect(gaps).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 0, 1000]);
	});

	it("treats an unsealed error page as a failure, and waits out a 429's Retry-After", async () => {
		const { requests, log } = startScripted([
			{ status: 502, plain: '<html>Bad gateway</html>' },
			{ status: 429, plain: '{"error":"rate-limited"}', headers: { 'Retry-After': '7' } },
			connected,
		]);
		await vi.advanceTimersByTimeAsync(20_000);

		expect(log).toHaveBeenCalledWith("the bot couldn't be reached (HTTP 502); trying again in 1 s");
		expect(requests[2]!.at - requests[1]!.at).toBe(7000);
	});

	it('stops at once while waiting to try again', async () => {
		const { requests } = startScripted([{ fail: true }]);
		await vi.advanceTimersByTimeAsync(0);

		await client!.stop();
		await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS * 2);

		expect(requests).toHaveLength(1);
	});

	it('keeps the configured path when the address has no trailing slash', async () => {
		const { fetchFn } = startScripted([connected], { url: URL_BASE.slice(0, -1) });
		await vi.advanceTimersByTimeAsync(0);

		expect(String(fetchFn.mock.calls[0]![0])).toBe(`${URL_BASE}connect`);
	});

	it('keeps polling when handling chat throws, logging it', async () => {
		const { requests, log } = startScripted(
			[connected, { status: 200, sealed: { messages: [{ kind: 'chat', name: 'A', text: 'b' }] } }],
			{
				onChat: () => {
					throw new Error('tellraw broke');
				},
			},
		);
		await vi.advanceTimersByTimeAsync(0);

		expect(log).toHaveBeenCalledWith('handling chat from the bot failed: tellraw broke');
		expect(requests).toHaveLength(3);
	});

	it('backs off when a connect is answered without a session', async () => {
		const { requests, log } = startScripted([{ status: 200, sealed: {} }, connected]);
		await vi.advanceTimersByTimeAsync(5000);

		expect(log).toHaveBeenCalledWith("the bot's answer had no session; trying again in 1 s");
		expect(requests[1]!.at - requests[0]!.at).toBe(1000);
	});

	it(`leaves ${MIN_EMPTY_POLL_GAP_MS / 1000} s between polls answered at once with nothing, as while the bot closes`, async () => {
		const empty: Reply = { status: 200, sealed: { messages: [] } };
		const { requests } = startScripted([connected, empty, empty]);
		await vi.advanceTimersByTimeAsync(5000);

		expect(requests[2]!.at - requests[1]!.at).toBe(MIN_EMPTY_POLL_GAP_MS);
		expect(requests[3]!.at - requests[2]!.at).toBe(MIN_EMPTY_POLL_GAP_MS);
	});

	it('backs off on a 403, which Cloudflare can send for a moment, rather than stopping', async () => {
		const { requests, onStopped } = startScripted([{ status: 403, plain: '<html>Forbidden</html>' }, connected]);
		await vi.advanceTimersByTimeAsync(5000);

		expect(onStopped).not.toHaveBeenCalled();
		expect(requests.map((r) => r.route).slice(0, 2)).toEqual(['connect', 'connect']);
	});

	it('gives up on a request with no answer in time, and backs off', async () => {
		const { log } = startScripted([connected], { requestTimeoutMs: 5000 });
		await vi.advanceTimersByTimeAsync(5000);

		expect(log).toHaveBeenCalledWith("the bot couldn't be reached (no answer in time); trying again in 1 s");
	});

	it('backs off when the bot refuses its time twice in a row, rather than looping', async () => {
		const clock: Reply = { status: 400, sealed: { error: 'clock' }, botTime: Date.now() };
		const { requests } = startScripted([clock, clock, connected]);
		await vi.advanceTimersByTimeAsync(5000);

		expect(requests[1]!.at - requests[0]!.at).toBe(0);
		expect(requests[2]!.at - requests[1]!.at).toBe(1000);
	});

	it(`waits ${MAX_BACKOFF_MS / 1000} s after a 429 without Retry-After`, async () => {
		const { requests } = startScripted([{ status: 429, plain: '{"error":"rate-limited"}' }, connected]);
		await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS * 2);

		expect(requests[1]!.at - requests[0]!.at).toBe(MAX_BACKOFF_MS);
	});

	it("hands on the settings from the connect answer and the latest in a poll, and doesn't wait after a settings-only answer", async () => {
		const onSettings = vi.fn();
		const settings = (serverName: string) => ({ kind: 'settings', serverName });
		const { requests } = startScripted(
			[
				{ status: 200, sealed: { session: 's1', settings: settings('A') } },
				{ status: 200, sealed: { messages: [settings('B'), { kind: 'chat', name: 'x', text: 'y' }, settings('C')] } },
				{ status: 200, sealed: { messages: [settings('D')] } },
			],
			{ onSettings },
		);
		await vi.advanceTimersByTimeAsync(0);

		expect(onSettings.mock.calls.map((call) => (call[0] as { serverName: string }).serverName)).toEqual([
			'A',
			'C',
			'D',
		]);
		expect(requests).toHaveLength(4);
	});

	it("hands on changed links' names, only names Minecraft allows, and doesn't wait after such an answer", async () => {
		const onLinkChanged = vi.fn();
		const onChat = vi.fn();
		const { requests } = startScripted(
			[
				connected,
				{
					status: 200,
					sealed: {
						messages: [
							{ kind: 'link-changed', name: 'Steve' },
							{ kind: 'link-changed', name: '@a' },
							{ kind: 'link-changed' },
							{ kind: 'link-changed', name: 'Alex' },
						],
					},
				},
			],
			{ onLinkChanged, onChat },
		);
		await vi.advanceTimersByTimeAsync(0);

		expect(onLinkChanged).toHaveBeenCalledExactlyOnceWith(['Steve', 'Alex']);
		expect(onChat).not.toHaveBeenCalled();
		expect(requests).toHaveLength(3);
	});

	it('keeps polling when applying settings throws, logging it', async () => {
		const { requests, log } = startScripted([{ status: 200, sealed: { session: 's1', settings: {} } }], {
			onSettings: () => {
				throw new Error('bad');
			},
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(log).toHaveBeenCalledWith('applying the bridge settings failed: bad');
		expect(requests).toHaveLength(2);
	});
});

describe("a player's `!link` report", () => {
	const MOJANG_UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
	const steve = { player: 'Steve', code: '123456', uuid: MOJANG_UUID, onlineMode: true };

	// Not started: a report goes beside the poll loop, so the script holds only its replies.
	function reporter(replies: Reply[]) {
		const scripted = scriptedBot(replies);
		const log = vi.fn();
		const reporting = createBotClient({
			bot: scripted.bot,
			onChat: vi.fn(),
			onStopped: vi.fn(),
			fetch: scripted.fetchFn,
			log,
		});
		client = reporting;
		return { ...scripted, client: reporting, log };
	}

	it("links against the bot's real endpoint, the answer worded by the bot", async () => {
		const secret = newBridgeSecret();
		const bridge = createBridge({
			guildId: 'g1',
			chat: { channelId: 'chat', webhookId: 'wh-chat', token: 'tok-chat' },
			alerts: { channelId: 'alerts', webhookId: 'wh-alerts', token: 'tok-alerts' },
			keys: deriveKeys(secret),
			serverName: 'Survival',
			now: Date.now(),
		});
		const linkCodes = new LinkCodes();
		const app = createApp({ auth: null, linkCodes });
		const viaApp: typeof fetch = (input, init) =>
			Promise.resolve(
				app.request(String(input), {
					...init,
					headers: { ...(init?.headers as Record<string, string>), 'cf-connecting-ip': '203.0.113.9' },
				}),
			);
		const code = linkCodes.issue(bridge.id, 'Steve', 'u1');
		const reporting = createBotClient({
			bot: { url: URL_BASE, bridge: bridge.id, secret },
			onChat: vi.fn(),
			onStopped: vi.fn(),
			fetch: viaApp,
		});
		client = reporting;

		// As bridge.ts sends it: a missed login line is an undefined UUID.
		await expect(reporting.report({ ...steve, code, uuid: undefined })).resolves.toMatchObject({
			result: 'log-in-again',
		});
		await expect(reporting.report({ ...steve, code })).resolves.toEqual({
			kind: 'answered',
			result: 'linked',
			text: 'Linked Steve to your Discord account. Choose your picture in the dashboard.',
		});
		expect(getLink(bridge.id, 'Steve')).toMatchObject({ user_id: 'u1', uuid: MOJANG_UUID });
	});

	describe('answer by answer', () => {
		beforeEach(() => {
			vi.useFakeTimers({ now: 1_790_000_000_000 });
		});

		const linked: Reply = { status: 200, sealed: { result: 'linked', text: 'Linked.' } };
		const noAnswer = { kind: 'no-answer' };

		it('sends the report sealed to `link`, with no session', async () => {
			const { client, requests } = reporter([linked]);

			await expect(client.report(steve)).resolves.toEqual({ kind: 'answered', result: 'linked', text: 'Linked.' });
			expect(requests.map((r) => [r.route, r.message])).toEqual([['link', steve]]);
		});

		it("passes on the page the bot's answer sends the player to", async () => {
			const page = 'https://dash.example/servers/g1/minecraft/accounts';
			const { client } = reporter([{ status: 200, sealed: { result: 'linked', text: 'Linked.', url: page } }]);

			await expect(client.report(steve)).resolves.toEqual({
				kind: 'answered',
				result: 'linked',
				text: 'Linked.',
				url: page,
			});
		});

		it.each([
			['a page that is no web page', 'javascript:alert(1)'],
			['a URL that is not one', 'dash.example/servers'],
			['a URL that is no string', 5],
			['a URL past MAX_LINK_URL_LENGTH', `https://dash.example/${'a'.repeat(MAX_LINK_URL_LENGTH)}`],
			['a URL that only percent-encoding takes past it', `https://dash.example/${'é'.repeat(100)}`],
		])('keeps the text but drops %s', async (_, url) => {
			const { client } = reporter([{ status: 200, sealed: { result: 'linked', text: 'Linked.', url } }]);

			await expect(client.report(steve)).resolves.toEqual({ kind: 'answered', result: 'linked', text: 'Linked.' });
		});

		it("waits out a 429's Retry-After, as reports share the bridge's limit with polls", async () => {
			const { client, requests } = reporter([
				{ status: 429, plain: '{"error":"rate-limited"}', headers: { 'Retry-After': '7' } },
				linked,
			]);

			const answer = client.report(steve);
			await vi.advanceTimersByTimeAsync(7000);

			await expect(answer).resolves.toMatchObject({ kind: 'answered' });
			expect(requests[1]!.at - requests[0]!.at).toBe(7000);
		});

		it("corrects for its clock once, then gives up if it's still refused", async () => {
			const botTime = Date.now() + 10 * 60_000;
			const fixed = reporter([{ status: 400, sealed: { error: 'clock' }, botTime }, linked]);
			await expect(fixed.client.report(steve)).resolves.toMatchObject({ kind: 'answered' });
			expect(Math.abs(fixed.requests[1]!.sentAt - botTime)).toBeLessThan(1000);
			await fixed.client.stop();

			const jumping = reporter([
				{ status: 400, sealed: { error: 'clock' }, botTime },
				{ status: 400, sealed: { error: 'clock' }, botTime: botTime + 10 * 60_000 },
			]);
			await expect(jumping.client.report(steve)).resolves.toEqual(noAnswer);
			expect(jumping.log).toHaveBeenCalledWith("couldn't check Steve's !link with the bot (its clock keeps moving)");
		});

		it('backs off while nothing takes the connection, the last try ending within a minute', async () => {
			const { client, requests, log } = reporter(Array.from({ length: 10 }, (): Reply => ({ fail: true })));

			const answer = client.report(steve);
			await vi.advanceTimersByTimeAsync(REPORT_DEADLINE_MS);

			await expect(answer).resolves.toEqual(noAnswer);
			// At 0, 1, 3, 7, 15 and 31 s; one after a 32 s wait, timing out at 15 s, would end past the minute.
			expect(requests.map((r) => r.at - requests[0]!.at)).toEqual([0, 1000, 3000, 7000, 15_000, 31_000]);
			expect(log).toHaveBeenCalledWith("couldn't check Steve's !link with the bot (no answer in time)");
		});

		it('never sends again what the bot may have acted on: a timeout, an error page, or its own refusal', async () => {
			// Answered by nothing: the request times out at 15 s.
			const timedOut = reporter([]);
			const answer = timedOut.client.report(steve);
			await vi.advanceTimersByTimeAsync(REPORT_TIMEOUT_MS);
			await expect(answer).resolves.toEqual(noAnswer);
			await vi.advanceTimersByTimeAsync(REPORT_DEADLINE_MS);
			expect(timedOut.requests).toHaveLength(1);
			await timedOut.client.stop();

			const errorPage = reporter([{ status: 502, plain: '<html>Bad gateway</html>' }, linked]);
			await expect(errorPage.client.report(steve)).resolves.toEqual(noAnswer);
			expect(errorPage.requests).toHaveLength(1);
			await errorPage.client.stop();

			const refused = reporter([{ status: 400, sealed: { error: 'bad-request' } }, linked]);
			await expect(refused.client.report(steve)).resolves.toEqual(noAnswer);
			expect(refused.requests).toHaveLength(1);
			expect(refused.log).toHaveBeenCalledWith("couldn't check Steve's !link with the bot (HTTP 400 bad-request)");
		});

		it('says the bot refused the helper on a 401, without trying again', async () => {
			const { client, requests } = reporter([{ status: 401, plain: '{"error":"unauthorized"}' }, linked]);

			await expect(client.report(steve)).resolves.toEqual({ kind: 'refused' });
			expect(requests).toHaveLength(1);
		});

		it('sends nothing once the bot has stopped taking this helper, as a newer copy reports instead', async () => {
			const { requests, onStopped } = startScripted([connected, { status: 409, sealed: { error: 'taken-over' } }]);
			await vi.advanceTimersByTimeAsync(0);
			expect(onStopped).toHaveBeenCalledWith('taken-over');

			await expect(client!.report(steve)).resolves.toEqual({ kind: 'refused' });
			expect(requests).toHaveLength(2);
		});

		it('takes an answer without text as none', async () => {
			const { client } = reporter([{ status: 200, sealed: { result: 'linked' } }]);
			await expect(client.report(steve)).resolves.toEqual(noAnswer);
		});

		it('ends a report under way, or waiting to try again, as stopping when the helper stops', async () => {
			const held = reporter([]);
			const waiting = held.client.report(steve);
			await vi.advanceTimersByTimeAsync(0);
			await held.client.stop();
			await expect(waiting).resolves.toEqual({ kind: 'stopping' });

			const backingOff = reporter([{ fail: true }]);
			const answer = backingOff.client.report(steve);
			await vi.advanceTimersByTimeAsync(0);
			await backingOff.client.stop();
			await expect(answer).resolves.toEqual({ kind: 'stopping' });
			await expect(backingOff.client.report(steve)).resolves.toEqual({ kind: 'stopping' });
			expect(backingOff.requests).toHaveLength(1);
		});
	});
});

describe("asking for a linked player's picture", () => {
	const MOJANG_UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
	const steve = { player: 'Steve', uuid: MOJANG_UUID };

	// Not started, as for reports: a lookup goes beside the poll loop.
	function asker(replies: Reply[]) {
		const scripted = scriptedBot(replies);
		const log = vi.fn();
		const asking = createBotClient({
			bot: scripted.bot,
			onChat: vi.fn(),
			onStopped: vi.fn(),
			fetch: scripted.fetchFn,
			log,
		});
		client = asking;
		return { ...scripted, client: asking, log };
	}

	it("gets a linked player's chosen picture from the bot's real endpoint", async () => {
		const secret = newBridgeSecret();
		const bridge = createBridge({
			guildId: 'g1',
			chat: { channelId: 'chat', webhookId: 'wh-chat', token: 'tok-chat' },
			alerts: { channelId: 'alerts', webhookId: 'wh-alerts', token: 'tok-alerts' },
			keys: deriveKeys(secret),
			serverName: 'Survival',
			now: Date.now(),
		});
		saveLink({ bridgeId: bridge.id, name: 'Steve', userId: 'u1', uuid: MOJANG_UUID, now: Date.now() });
		const app = createApp({ auth: null });
		const viaApp: typeof fetch = (input, init) =>
			Promise.resolve(
				app.request(String(input), {
					...init,
					headers: { ...(init?.headers as Record<string, string>), 'cf-connecting-ip': '203.0.113.9' },
				}),
			);
		const asking = createBotClient({
			bot: { url: URL_BASE, bridge: bridge.id, secret },
			onChat: vi.fn(),
			onStopped: vi.fn(),
			fetch: viaApp,
		});
		client = asking;

		await expect(asking.lookUpPicture(steve)).resolves.toEqual({ kind: 'answered', url: null });
		setLinkPicture(bridge.id, 'Steve', 'u1', 'skin');
		await expect(asking.lookUpPicture(steve)).resolves.toEqual({
			kind: 'answered',
			url: 'https://mc-heads.net/avatar/069a79f444e94726a5befca90e38aaf5/128',
		});
	});

	describe('answer by answer', () => {
		beforeEach(() => {
			vi.useFakeTimers({ now: 1_790_000_000_000 });
		});

		const noAnswer = { kind: 'no-answer' };

		it('sends the player and UUID sealed to `joined`, with no session', async () => {
			const { client, requests } = asker([{ status: 200, sealed: { url: 'https://cdn.discordapp.com/a.png' } }]);

			await expect(client.lookUpPicture(steve)).resolves.toEqual({
				kind: 'answered',
				url: 'https://cdn.discordapp.com/a.png',
			});
			expect(requests.map((r) => [r.route, r.message])).toEqual([['joined', steve]]);
		});

		it('tries once, as asking again later costs nothing: not after a failure, nor a 429', async () => {
			const failed = asker([{ fail: true }]);
			await expect(failed.client.lookUpPicture(steve)).resolves.toEqual(noAnswer);
			expect(failed.requests).toHaveLength(1);
			expect(failed.log).toHaveBeenCalledWith("couldn't ask the bot for Steve's picture (fetch failed: ECONNREFUSED)");
			await failed.client.stop();

			const limited = asker([{ status: 429, plain: '{"error":"rate-limited"}', headers: { 'Retry-After': '7' } }]);
			await expect(limited.client.lookUpPicture(steve)).resolves.toEqual(noAnswer);
			expect(limited.requests).toHaveLength(1);
		});

		it('corrects for its clock once', async () => {
			const botTime = Date.now() + 10 * 60_000;
			const { client, requests } = asker([
				{ status: 400, sealed: { error: 'clock' }, botTime },
				{ status: 200, sealed: { url: null } },
			]);

			await expect(client.lookUpPicture(steve)).resolves.toEqual({ kind: 'answered', url: null });
			expect(Math.abs(requests[1]!.sentAt - botTime)).toBeLessThan(1000);
		});

		it('takes no answer without an https picture or null in it', async () => {
			for (const url of [undefined, 'http://example.com/a.png', 'not a url', 7]) {
				const { client, log } = asker([{ status: 200, sealed: { url } }]);
				await expect(client.lookUpPicture(steve)).resolves.toEqual(noAnswer);
				expect(log).toHaveBeenCalledWith("the bot's answer for Steve's picture had no picture in it");
				await client.stop();
			}
		});

		it('logs nothing for a lookup cut off by stopping', async () => {
			const { client, log } = asker([]);

			const asking = client.lookUpPicture(steve);
			await vi.advanceTimersByTimeAsync(0);
			await client.stop();

			await expect(asking).resolves.toEqual(noAnswer);
			expect(log).not.toHaveBeenCalled();
		});

		it('asks nothing once stopped', async () => {
			const { client, requests } = asker([]);
			await client.stop();

			await expect(client.lookUpPicture(steve)).resolves.toEqual(noAnswer);
			expect(requests).toHaveLength(0);
		});
	});
});
