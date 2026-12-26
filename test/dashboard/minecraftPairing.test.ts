import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { fakePairing } from './fakePairing.ts';
import { type BridgePairing, type PairAnswer } from '../../src/minecraft/dashboardPairing.ts';
import { HelperHub } from '../../src/minecraft/helperHub.ts';
import { TEST_KEYS, testBridge } from '../minecraft/testBridge.ts';
import { setRoles } from '../settings/roles.ts';
import { NOW, auth, signedIn } from './fixtures.ts';

// Pairing a Minecraft server from /app, regenerating its config and removing
// it (src/dashboard/minecraftRoutes.ts).

beforeEach(() => {
	__resetForTests();
	// Requests here come without CF-Connecting-IP, which the app warns of once.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('pairing a Minecraft server (decision 0038, P6)', () => {
	const PATH = '/api/servers/g1/minecraft/new';
	const owner = () =>
		fakeGuild('g1', 'Shrimp Hall', { u1: false }, { c1: 'mc-chat', c2: '<i>alerts</i>' }, { ownerId: 'u1' });
	// What the member may pick; the bot's cache names the same channels.
	const both = [
		{ id: 'c1', name: 'mc-chat' },
		{ id: 'c2', name: '<i>alerts</i>' },
	];

	function addApp(pairing: BridgePairing | null = fakePairing({ choices: both })) {
		return createApp({ auth, client: fakeClient([owner()]), now: () => NOW, ...(pairing && { pairing }) });
	}

	const send = (fields: Record<string, unknown>, userId = 'u1') => ({
		method: 'POST',
		headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json' },
		body: JSON.stringify(fields),
	});
	const filled = { serverName: '  Survival  ', chat: 'c1', alerts: 'c2' };

	async function formToken(app: ReturnType<typeof addApp>, userId = 'u1'): Promise<string> {
		const form = (await (await app.request(PATH, { headers: signedIn(userId) })).json()) as { token?: unknown };
		if (typeof form.token !== 'string') throw new Error('the form has no token');
		return form.token;
	}

	/** Loads the form, as the page does, then sends it with its token. */
	async function submit(app: ReturnType<typeof addApp>, fields: Record<string, unknown>) {
		return app.request(PATH, send({ ...fields, token: await formToken(app) }));
	}

	function pairTenBridges() {
		for (let i = 0; i < 10; i += 1) {
			testBridge({
				serverName: `S${i}`,
				now: NOW + i,
				chat: { channelId: 'c1', webhookId: `w${i}`, token: 't' },
				alerts: { channelId: 'c2', webhookId: `x${i}`, token: 't' },
			});
		}
	}

	it('offers the channels pairing would accept from the member, asked of Discord for them, with a token', async () => {
		const pairing = fakePairing({ choices: both });

		const response = await addApp(pairing).request(PATH, { headers: signedIn() });
		const body = (await response.json()) as Record<string, unknown>;

		expect(response.status).toBe(200);
		expect(pairing.channelChoices).toHaveBeenCalledWith('g1', 'u1');
		expect(Object.keys(body).sort()).toEqual(['choices', 'token']);
		expect(body['token']).toMatch(/^[\w-]{22}$/);
		expect(body['choices']).toEqual(both);
	});

	it('offers no channel when the member can manage none, for the page to say why', async () => {
		const response = await addApp(fakePairing({ choices: [] })).request(PATH, { headers: signedIn() });

		expect(response.status).toBe(200);
		expect(((await response.json()) as { choices: unknown }).choices).toEqual([]);
	});

	it('answers 404 when the member is gone by the time the form asks Discord', async () => {
		const response = await addApp(fakePairing({ choices: null })).request(PATH, { headers: signedIn() });

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
	});

	it('says the server is at its limit instead of offering the form', async () => {
		pairTenBridges();
		const pairing = fakePairing();

		const response = await addApp(pairing).request(PATH, { headers: signedIn() });

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'bridge-limit', max: 10 });
		expect(pairing.channelChoices).not.toHaveBeenCalled();
	});

	it('answers 503 without pairing', async () => {
		const app = addApp(null);

		const form = await app.request(PATH, { headers: signedIn() });
		const sent = await app.request(PATH, send({ ...filled, token: 'any' }));

		expect(form.status).toBe(503);
		expect(await form.json()).toEqual({ error: 'pairing-off' });
		expect(sent.status).toBe(503);
		expect(await sent.json()).toEqual({ error: 'pairing-off' });
	});

	it('pairs with the trimmed name, the channels and the public origin, and answers the config once', async () => {
		const pairing = fakePairing();
		const app = addApp(pairing);

		const response = await submit(app, filled);

		expect(response.status).toBe(200);
		expect(pairing.pair).toHaveBeenCalledWith({
			guildId: 'g1',
			userId: 'u1',
			chatChannelId: 'c1',
			alertsChannelId: 'c2',
			serverName: 'Survival',
			dashboardUrl: auth.origin,
		});
		expect(response.headers.get('cache-control')).toBe('no-store');
		const body = (await response.json()) as { serverName: string; config: { bot: Record<string, string> } };
		expect(body.serverName).toBe('Survival');
		expect(body.config.bot['secret']).toBe('the-secret');
		expect(body.config.bot['url']).toBe('https://dash.example/minecraft/');
		const list = (await (await app.request('/api/servers/g1/minecraft', { headers: signedIn() })).json()) as {
			bridges: { serverName: string }[];
		};
		expect(list.bridges.map((bridge) => bridge.serverName)).toEqual(['Survival']);
	});

	it('pairs once for a token sent twice, as by a double click or a retry', async () => {
		const pairing = fakePairing();
		const app = addApp(pairing);
		const request = send({ ...filled, token: await formToken(app) });

		const [first, second] = await Promise.all([app.request(PATH, request), app.request(PATH, request)]);
		const statuses = [first.status, second.status].sort();

		expect(statuses).toEqual([200, 409]);
		expect(pairing.pair).toHaveBeenCalledTimes(1);
		const refused = first.status === 409 ? first : second;
		expect(await refused.json()).toEqual({ error: 'sent' });
	});

	it('refuses a send without a token, or with a made-up one', async () => {
		const pairing = fakePairing();
		const app = addApp(pairing);

		const none = await app.request(PATH, send(filled));
		const forged = await app.request(PATH, send({ ...filled, token: 'made-up' }));
		const notText = await app.request(PATH, send({ ...filled, token: 42 }));

		for (const response of [none, forged, notText]) {
			expect(response.status).toBe(409);
			expect(await response.json()).toEqual({ error: 'sent' });
		}
		expect(pairing.pair).not.toHaveBeenCalled();
	});

	it("refuses another member's token", async () => {
		const pairing = fakePairing();
		const app = createApp({
			auth,
			client: fakeClient([
				fakeGuild('g1', 'Shrimp Hall', { u1: false, u2: false }, {}, { ownerId: 'u1', roles: { u2: ['r-mc'] } }),
			]),
			pairing,
			now: () => NOW,
		});
		setRoles('g1', { admin: ['r-mc'] });
		const theirs = await formToken(app, 'u2');

		const response = await app.request(PATH, send({ ...filled, token: theirs }));

		expect(response.status).toBe(409);
		expect(pairing.pair).not.toHaveBeenCalled();
	});

	it('refuses a send from another site', async () => {
		const pairing = fakePairing();
		const app = addApp(pairing);
		const request = send({ ...filled, token: await formToken(app) });

		const response = await app.request(PATH, {
			...request,
			headers: { ...request.headers, origin: 'https://evil.example' },
		});

		expect(response.status).toBe(403);
		expect(pairing.pair).not.toHaveBeenCalled();
	});

	it('refuses a body far larger than the form, or one not sent as JSON', async () => {
		const pairing = fakePairing();
		const app = addApp(pairing);

		const large = await submit(app, { ...filled, serverName: 'x'.repeat(10_000) });
		const form = await app.request(PATH, {
			method: 'POST',
			headers: { ...signedIn(), origin: auth.origin, 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ ...filled, token: await formToken(app) }).toString(),
		});

		expect(large.status).toBe(413);
		expect(form.status).toBe(415);
		expect(pairing.pair).not.toHaveBeenCalled();
	});

	it('asks for both channels before pairing, with a new token and the choices afresh', async () => {
		const pairing = fakePairing({ choices: both });
		const app = addApp(pairing);

		const response = await submit(app, { serverName: 'Survival', chat: 'c1' });
		const body = (await response.json()) as { error: string; token: string; choices: unknown };

		expect(response.status).toBe(400);
		expect(pairing.pair).not.toHaveBeenCalled();
		expect(body.error).toBe('no-channel');
		expect(body.choices).toEqual(both);
		expect(pairing.channelChoices).toHaveBeenCalledTimes(2);

		const retry = await app.request(PATH, send({ ...filled, token: body.token }));
		expect(retry.status).toBe(200);
	});

	it.each([
		[{ reason: 'bad-name', problem: 'x' }, 400, { error: 'bad-name' }],
		[{ reason: 'unusable-channel', channelId: 'c9' }, 400, { error: 'unusable-channel', channelId: 'c9' }],
		[
			{ reason: 'member-cant-manage-channel', channelId: 'c1' },
			400,
			{ error: 'member-cant-manage-channel', channelId: 'c1' },
		],
		[
			{ reason: 'bot-missing-permissions', channelId: 'c2', missing: ['ManageWebhooks', 'ReadMessageHistory'] },
			400,
			{ error: 'bot-missing-permissions', channelId: 'c2', missing: ['ManageWebhooks', 'ReadMessageHistory'] },
		],
		[
			{ reason: 'webhook-limit', channelId: 'c1', scope: 'channel' },
			400,
			{ error: 'webhook-limit', channelId: 'c1', scope: 'channel' },
		],
		[
			{ reason: 'webhook-limit', channelId: 'c1', scope: 'server' },
			400,
			{ error: 'webhook-limit', channelId: 'c1', scope: 'server' },
		],
		[{ reason: 'error' }, 502, { error: 'error' }],
		[{ reason: 'unknown-bridge' }, 502, { error: 'error' }],
		[{ reason: 'bridge-changed' }, 502, { error: 'error' }],
	] as const)('says what to fix when pairing refuses (%o), with a new token', async (refusal, status, said) => {
		const app = addApp(fakePairing({ choices: both, answer: { ok: false, ...refusal } as PairAnswer }));

		const response = await submit(app, filled);
		const { token, choices, ...rest } = (await response.json()) as Record<string, unknown>;

		expect(response.status).toBe(status);
		expect(rest).toEqual(said);
		expect(token).toMatch(/^[\w-]{22}$/);
		expect(choices).toEqual(both);
	});

	// Pairing refuses some channels before checking the member can see them,
	// so a refusal naming one from the bot's cache would tell them its name:
	// the answer gives the id they sent, and the page names it only from their choices.
	it("names no channel the member can't pick", async () => {
		const answer: PairAnswer = { ok: false, reason: 'member-cant-manage-channel', channelId: 'c2' };
		const pairing = fakePairing({ choices: [{ id: 'c1', name: 'mc-chat' }], answer });

		const text = await (await submit(addApp(pairing), filled)).text();

		expect(JSON.parse(text)).toMatchObject({ channelId: 'c2', choices: [{ id: 'c1', name: 'mc-chat' }] });
		expect(text).not.toContain('alerts');
	});

	// Decision 0038, item 8: the secret and the webhooks are in the pairing's answer alone.
	it('gives no secret, key or webhook in the form or a refusal', async () => {
		const answer: PairAnswer = { ok: false, reason: 'webhook-limit', channelId: 'c1', scope: 'channel' };
		const app = addApp(fakePairing({ choices: both, answer }));
		testBridge({ now: NOW });

		const answers = [
			(await (await app.request(PATH, { headers: signedIn() })).json()) as Record<string, unknown>,
			(await (await submit(app, filled)).json()) as Record<string, unknown>,
		];

		for (const { token, ...rest } of answers) {
			expect(token).toMatch(/^[\w-]{22}$/);
			expect(JSON.stringify(rest)).not.toMatch(/secret|"webhooks"|discord\.com\/api|tok-|key/i);
		}
	});

	it('answers 404 when the fresh check finds the member may no longer manage bridges', async () => {
		const response = await submit(addApp(fakePairing({ answer: { ok: false, reason: 'not-allowed' } })), filled);

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
	});

	it('says the server is full when pairing finds it so', async () => {
		const response = await submit(
			addApp(fakePairing({ answer: { ok: false, reason: 'bridge-limit', max: 10 } })),
			filled,
		);

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'bridge-limit', max: 10 });
	});
});

describe("regenerating and removing a Minecraft server's config (decision 0038, P9)", () => {
	// u1 owns g1; the bot's cache names its channels.
	const guilds = () => [
		fakeGuild('g1', 'Shrimp Hall', { u1: false }, { c1: 'mc-chat', c2: '<i>alerts</i>' }, { ownerId: 'u1' }),
		fakeGuild('g2', 'Other Place', { u1: false }, {}, { ownerId: 'u1' }),
	];
	let hub: HelperHub;

	beforeEach(() => {
		hub = new HelperHub(() => NOW);
	});

	function bridgeApp(pairing: BridgePairing | null = fakePairing()) {
		return createApp({ auth, client: fakeClient(guilds()), now: () => NOW, helpers: hub, ...(pairing && { pairing }) });
	}

	function pairedBridge(guildId = 'g1', serverName = 'Survival') {
		return testBridge({
			guildId,
			serverName,
			now: NOW,
			chat: { channelId: 'c1', webhookId: '901' },
			alerts: { channelId: 'c2', webhookId: '902' },
		});
	}

	const post = (body: Record<string, unknown> = {}, origin = auth.origin) => ({
		method: 'POST',
		headers: { ...signedIn(), origin, 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	const regeneratePath = (bridgeId: string, guildId = 'g1') =>
		`/api/servers/${guildId}/minecraft/bridges/${bridgeId}/regenerate`;
	const removePath = (bridgeId: string, guildId = 'g1') =>
		`/api/servers/${guildId}/minecraft/bridges/${bridgeId}/remove`;

	async function regenerateToken(app: ReturnType<typeof bridgeApp>, bridgeId: string): Promise<string> {
		const body = (await (await app.request(regeneratePath(bridgeId), { headers: signedIn() })).json()) as {
			token?: unknown;
		};
		if (typeof body.token !== 'string') throw new Error('the form has no token');
		return body.token;
	}

	it('answers 404 for an unknown bridge and for another server’s, though the user manages both', async () => {
		const theirs = pairedBridge('g2');
		const pairing = fakePairing();
		const app = bridgeApp(pairing);

		for (const path of [regeneratePath('nope'), regeneratePath(theirs.id)]) {
			expect((await app.request(path, { headers: signedIn() })).status).toBe(404);
		}
		for (const path of [regeneratePath('nope'), regeneratePath(theirs.id), removePath('nope'), removePath(theirs.id)]) {
			const response = await app.request(path, post({ token: 'x' }));
			expect(response.status).toBe(404);
			expect(await response.json()).toEqual({ error: 'not-found' });
		}
		expect(pairing.regenerate).not.toHaveBeenCalled();
		expect(pairing.remove).not.toHaveBeenCalled();
	});

	it('answers 503 without pairing', async () => {
		const bridge = pairedBridge();
		const app = bridgeApp(null);

		const responses = [
			await app.request(regeneratePath(bridge.id), { headers: signedIn() }),
			await app.request(regeneratePath(bridge.id), post()),
			await app.request(removePath(bridge.id), post()),
		];

		for (const response of responses) {
			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({ error: 'pairing-off' });
		}
	});

	it('refuses a body not sent as JSON', async () => {
		const bridge = pairedBridge();
		const pairing = fakePairing();
		const app = bridgeApp(pairing);
		const form = (path: string, body: string) =>
			app.request(path, {
				method: 'POST',
				headers: { ...signedIn(), origin: auth.origin, 'content-type': 'application/x-www-form-urlencoded' },
				body,
			});

		const regenerated = await form(regeneratePath(bridge.id), `form=${await regenerateToken(app, bridge.id)}`);
		const removed = await form(removePath(bridge.id), '');

		expect([regenerated.status, removed.status]).toEqual([415, 415]);
		expect(pairing.regenerate).not.toHaveBeenCalled();
		expect(pairing.remove).not.toHaveBeenCalled();
	});

	describe('regenerating', () => {
		it("gives the bridge's name and a token, field by field, nothing of its webhooks or keys", async () => {
			const bridge = testBridge({ now: NOW, serverName: '<b>Survival</b>' });

			const response = await bridgeApp().request(regeneratePath(bridge.id), { headers: signedIn() });
			const body = (await response.json()) as Record<string, unknown>;

			expect(response.status).toBe(200);
			expect(Object.keys(body).sort()).toEqual(['serverName', 'token']);
			expect(body['serverName']).toBe('<b>Survival</b>');
			const text = JSON.stringify(body);
			for (const secret of ['wh-chat', 'tok-chat', 'wh-alerts', 'tok-alerts', TEST_KEYS.request.toString('base64')]) {
				expect(text).not.toContain(secret);
			}
		});

		it('regenerates as the member with the public origin, answers the new config once, and ends the old helper’s poll', async () => {
			const bridge = pairedBridge();
			const pairing = fakePairing();
			const app = bridgeApp(pairing);
			const held = hub.poll(bridge.id, hub.connect(bridge.id));

			const response = await app.request(
				regeneratePath(bridge.id),
				post({ token: await regenerateToken(app, bridge.id) }),
			);
			const body = (await response.json()) as { serverName: string; config: Record<string, unknown>; undeleted: [] };

			expect(response.status).toBe(200);
			expect(pairing.regenerate).toHaveBeenCalledWith({
				guildId: 'g1',
				userId: 'u1',
				bridgeId: bridge.id,
				dashboardUrl: auth.origin,
			});
			expect(body.serverName).toBe('Survival');
			expect(body.config).toMatchObject({ bot: { secret: 'the-new-secret' } });
			expect(body.undeleted).toEqual([]);
			expect(response.headers.get('cache-control')).toBe('no-store');
			await expect(held).resolves.toEqual({ kind: 'session-ended' });
		});

		it('names an old webhook Discord kept, as it still posts, its channel from the cache', async () => {
			const bridge = pairedBridge();
			const app = bridgeApp(fakePairing({ undeleted: [{ channelId: 'c2', webhookId: '902' }] }));

			const response = await app.request(
				regeneratePath(bridge.id),
				post({ token: await regenerateToken(app, bridge.id) }),
			);

			expect(await response.json()).toMatchObject({
				undeleted: [{ channel: { id: 'c2', name: '<i>alerts</i>' }, webhookId: '902' }],
			});
		});

		it('regenerates once for a token sent twice, as by a double click or a retry', async () => {
			const bridge = pairedBridge();
			const pairing = fakePairing();
			const app = bridgeApp(pairing);
			const request = post({ token: await regenerateToken(app, bridge.id) });

			const [first, second] = await Promise.all([
				app.request(regeneratePath(bridge.id), request),
				app.request(regeneratePath(bridge.id), request),
			]);

			expect([first.status, second.status].sort()).toEqual([200, 409]);
			expect(pairing.regenerate).toHaveBeenCalledTimes(1);
			const refused = first.status === 409 ? first : second;
			expect(await refused.json()).toEqual({ error: 'sent' });
		});

		it("refuses a send without a token, or with one for another bridge's form", async () => {
			const bridge = pairedBridge();
			const other = pairedBridge('g1', 'Creative');
			const pairing = fakePairing();
			const app = bridgeApp(pairing);

			expect((await app.request(regeneratePath(bridge.id), post())).status).toBe(409);
			expect((await app.request(regeneratePath(bridge.id), post({ token: 42 }))).status).toBe(409);
			const token = await regenerateToken(app, other.id);
			expect((await app.request(regeneratePath(bridge.id), post({ token }))).status).toBe(409);
			expect(pairing.regenerate).not.toHaveBeenCalled();
		});

		it('says what to fix, naming the channel from the cache, with a new token, and leaves the helper connected', async () => {
			const bridge = pairedBridge();
			const app = bridgeApp(
				fakePairing({ regenerateAnswer: { ok: false, reason: 'member-cant-manage-channel', channelId: 'c2' } }),
			);
			const session = hub.connect(bridge.id);
			const first = await regenerateToken(app, bridge.id);

			const response = await app.request(regeneratePath(bridge.id), post({ token: first }));
			const body = (await response.json()) as Record<string, unknown>;

			expect(response.status).toBe(400);
			expect(body).toMatchObject({
				error: 'member-cant-manage-channel',
				channel: { id: 'c2', name: '<i>alerts</i>' },
			});
			expect(typeof body['token']).toBe('string');
			expect(body['token']).not.toBe(first);
			const retry = await app.request(regeneratePath(bridge.id), post({ token: body['token'] }));
			expect(retry.status).toBe(400);
			hub.deliver(bridge.id, 'still connected');
			await expect(hub.poll(bridge.id, session)).resolves.toEqual({ kind: 'messages', messages: ['still connected'] });
		});

		it.each([
			[
				{ reason: 'unusable-channel', channelId: 'c9' },
				400,
				{ error: 'unusable-channel', channel: { id: 'c9', name: null } },
			],
			[
				{ reason: 'bot-missing-permissions', channelId: 'c1', missing: ['ManageWebhooks'] },
				400,
				{ error: 'bot-missing-permissions', channel: { id: 'c1', name: 'mc-chat' }, missing: ['ManageWebhooks'] },
			],
			[
				{ reason: 'webhook-limit', channelId: 'c1', scope: 'channel' },
				400,
				{ error: 'webhook-limit', channel: { id: 'c1', name: 'mc-chat' }, scope: 'channel' },
			],
			[{ reason: 'bridge-changed' }, 400, { error: 'bridge-changed' }],
			[{ reason: 'error' }, 502, { error: 'error' }],
			// Only pairing gives these; regenerating never should.
			[{ reason: 'bad-name', problem: 'x' }, 502, { error: 'error' }],
			[{ reason: 'bridge-limit', max: 10 }, 502, { error: 'error' }],
		] as const)('answers the refusal %j as %i, with a new token', async (refusal, status, expected) => {
			const bridge = pairedBridge();
			const app = bridgeApp(fakePairing({ regenerateAnswer: { ok: false, ...refusal } as never }));

			const response = await app.request(
				regeneratePath(bridge.id),
				post({ token: await regenerateToken(app, bridge.id) }),
			);
			const { token, ...body } = (await response.json()) as Record<string, unknown>;

			expect(response.status).toBe(status);
			expect(body).toEqual(expected);
			expect(typeof token).toBe('string');
		});

		it('answers 404 when the fresh check finds the member may no longer manage bridges, or it was removed', async () => {
			const bridge = pairedBridge();
			for (const reason of ['not-allowed', 'unknown-bridge'] as const) {
				const app = bridgeApp(fakePairing({ regenerateAnswer: { ok: false, reason } }));

				const response = await app.request(
					regeneratePath(bridge.id),
					post({ token: await regenerateToken(app, bridge.id) }),
				);

				expect(response.status).toBe(404);
			}
		});
	});

	describe('removing', () => {
		it('removes as the member, ends the helper’s poll, and leaves the list without it', async () => {
			const bridge = pairedBridge();
			const pairing = fakePairing();
			const app = bridgeApp(pairing);
			const held = hub.poll(bridge.id, hub.connect(bridge.id));

			const response = await app.request(removePath(bridge.id), post());

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ serverName: 'Survival', undeleted: [] });
			expect(pairing.remove).toHaveBeenCalledWith({ guildId: 'g1', userId: 'u1', bridgeId: bridge.id });
			await expect(held).resolves.toEqual({ kind: 'session-ended' });
			const list = await (await app.request('/api/servers/g1/minecraft', { headers: signedIn() })).json();
			expect(list).toMatchObject({ bridges: [] });
		});

		it('names a webhook Discord kept, its channel from the cache', async () => {
			const bridge = pairedBridge();
			const app = bridgeApp(fakePairing({ undeleted: [{ channelId: 'c1', webhookId: '901' }] }));

			const response = await app.request(removePath(bridge.id), post());

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				serverName: 'Survival',
				undeleted: [{ channel: { id: 'c1', name: 'mc-chat' }, webhookId: '901' }],
			});
		});

		it('says nothing was removed when the bot failed, and answers 404 when the member may no longer', async () => {
			const bridge = pairedBridge();
			const failed = await bridgeApp(fakePairing({ removeAnswer: { ok: false, reason: 'error' } })).request(
				removePath(bridge.id),
				post(),
			);
			const refused = await bridgeApp(fakePairing({ removeAnswer: { ok: false, reason: 'not-allowed' } })).request(
				removePath(bridge.id),
				post(),
			);

			expect(failed.status).toBe(502);
			expect(await failed.json()).toEqual({ error: 'error' });
			expect(refused.status).toBe(404);
		});

		it('refuses a send from another site', async () => {
			const bridge = pairedBridge();
			const pairing = fakePairing();

			const response = await bridgeApp(pairing).request(removePath(bridge.id), post({}, 'https://evil.example'));

			expect(response.status).toBe(403);
			expect(pairing.remove).not.toHaveBeenCalled();
		});
	});
});
