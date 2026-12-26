import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutomation } from '../../src/automations/storage.ts';
import type { AutomationSpec } from '../../src/automations/spec.ts';
import { ROUTE_ACCESS, STREAM_ROUTES, createApp } from '../../src/dashboard/app.ts';
import { USER_DISCORD_CHECKS_PER_MINUTE, USER_READS_PER_MINUTE } from '../../src/dashboard/rateLimit.ts';
import { __resetForTests } from '../../src/core/database.ts';
import {
	createGuildReminder,
	setGuildMasterEnabled,
	setGuildReminderEnabled,
	snoozeGuildReminder,
	updateGuildReminderLastSent,
} from '../../src/reminders/storage.ts';
import { addItem, createCollection, joinCollection } from '../../src/collections/storage.ts';
import { setNewsGeneral } from '../../src/ffxiv/lodestone/storage.ts';
import { addRecruit } from '../../src/ffxiv/recruit/storage.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { fakePairing } from './fakePairing.ts';
import { bridgePairing, type BridgePairing, type PairAnswer } from '../../src/minecraft/dashboardPairing.ts';
import { HelperHub } from '../../src/minecraft/helperHub.ts';
import { TEST_KEYS, testBridge } from '../minecraft/testBridge.ts';
import { setRoles } from '../settings/roles.ts';
import { NOW, auth, signedIn } from './fixtures.ts';

beforeEach(() => {
	__resetForTests();
	// Requests here come without CF-Connecting-IP, which the app warns of once.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('servers', () => {
	const shrimp = () => fakeGuild('g1', 'Shrimp Hall', { u1: true, u2: false });
	const other = () => fakeGuild('g2', 'Other Place', { u2: true });

	function serversApp(guilds = [shrimp(), other()]) {
		return createApp({ auth, client: fakeClient(guilds), now: () => NOW });
	}

	const ALL = {
		settings: true,
		automations: true,
		reminders: true,
		minecraft: true,
		minecraftAccounts: false,
		ffxiv: true,
		collections: true,
	};
	const NONE = {
		settings: false,
		automations: false,
		reminders: false,
		minecraft: false,
		minecraftAccounts: false,
		ffxiv: false,
		collections: false,
	};

	async function serverList(app: ReturnType<typeof serversApp>, userId = 'u1') {
		const response = await app.request('/api/servers', { headers: signedIn(userId) });
		expect(response.status).toBe(200);
		return (await response.json()) as {
			user: { name: string };
			servers: { id: string; name: string; pages: object }[];
		};
	}

	describe('GET /api/servers (decision 0038)', () => {
		it('names who is signed in and lists the servers they manage, each with the pages they may open', async () => {
			expect(await serverList(serversApp())).toEqual({
				user: { name: 'Alex' },
				servers: [{ id: 'g1', name: 'Shrimp Hall', pages: ALL }],
			});
		});

		it('answers 401 in JSON when signed out, asking Discord nothing', async () => {
			const guild = shrimp();
			const response = await serversApp([guild]).request('/api/servers');

			expect(response.status).toBe(401);
			expect(await response.json()).toEqual({ error: 'signed-out' });
			expect(guild.members.fetch).not.toHaveBeenCalled();
		});

		it('lists none when the user manages none', async () => {
			expect((await serverList(serversApp(), 'u3')).servers).toEqual([]);
		});

		it('passes names as they are, for the page to escape', async () => {
			const app = serversApp([fakeGuild('g1', '<i>Shrimp</i>', { u1: true })]);

			expect((await serverList(app)).servers[0]?.name).toBe('<i>Shrimp</i>');
		});

		it("gives each server's id, name and pages alone, nothing more of the member's rights or picture", async () => {
			testBridge();
			const text = JSON.stringify(await serverList(serversApp()));

			expect(text).not.toContain('avatar');
			expect(text).not.toContain('inTimeout');
			expect(text).not.toContain('webhook');
			expect(text).not.toContain('token');
		});

		it('asks Discord once per server, reusing the answer for 30 s', async () => {
			const guild = shrimp();
			const app = serversApp([guild]);

			await serverList(app);
			await serverList(app);

			expect(guild.members.fetch).toHaveBeenCalledTimes(1);
		});

		it('lists a server where the user is an admin by its settings alone', async () => {
			setRoles('g1', { admin: ['r-admin'] });
			const app = serversApp([fakeGuild('g1', 'Shrimp Hall', { u1: false }, {}, { roles: { u1: ['r-admin'] } })]);

			// With no collection yet, Collections is there for an admin to create the first (B8e).
			expect((await serverList(app)).servers).toEqual([{ id: 'g1', name: 'Shrimp Hall', pages: ALL }]);
		});

		it("lists a server where the user is a moderator by role, with the FFXIV page and none of the admins' (decision 0030)", async () => {
			setRoles('g1', { moderator: ['r-mod'] });
			const app = serversApp([fakeGuild('g1', 'Shrimp Hall', { u1: false }, {}, { roles: { u1: ['r-mod'] } })]);

			expect((await serverList(app)).servers).toEqual([
				{ id: 'g1', name: 'Shrimp Hall', pages: { ...NONE, ffxiv: true } },
			]);
		});

		it('gives a moderator their accounts where the server has a Minecraft server, and its collections', async () => {
			setRoles('g1', { moderator: ['r-mod'] });
			testBridge();
			createCollection('g1', 'FF14 Mounts', NOW);
			const app = serversApp([fakeGuild('g1', 'Shrimp Hall', { u1: false }, {}, { roles: { u1: ['r-mod'] } })]);

			expect((await serverList(app)).servers[0]?.pages).toEqual({
				...NONE,
				minecraftAccounts: true,
				ffxiv: true,
				collections: true,
			});
		});

		it('leaves out a server where the user has Manage Server alone, which it does not count as admin', async () => {
			const app = serversApp([fakeGuild('g1', 'Shrimp Hall', { u1: 'manage server' })]);

			expect((await serverList(app)).servers).toEqual([]);
			expect((await app.request('/api/servers/g1/reminders', { headers: signedIn() })).status).toBe(404);
		});

		it('lists a server with a collection for a plain member, with its collections alone', async () => {
			createCollection('g1', 'FF14 Mounts', NOW);
			createCollection('g2', 'Minions', NOW);

			const { servers } = await serverList(serversApp(), 'u2');

			expect(servers).toContainEqual({ id: 'g1', name: 'Shrimp Hall', pages: { ...NONE, collections: true } });
			// u2 manages g2, so it's listed with every admin's page.
			expect(servers).toContainEqual({ id: 'g2', name: 'Other Place', pages: ALL });
		});

		it("doesn't list a server for a plain member where the only collection is another server's", async () => {
			createCollection('g2', 'Minions', NOW);

			expect((await serverList(serversApp([shrimp()]), 'u2')).servers).toEqual([]);
		});

		it('lists none without a client', async () => {
			const app = createApp({ auth, now: () => NOW });

			expect((await serverList(app)).servers).toEqual([]);
			expect((await app.request('/api/servers/g1/reminders', { headers: signedIn() })).status).toBe(404);
		});
	});

	it("serves no server list of its own any more: that is /app's home page", async () => {
		expect((await serversApp().request('/servers', { headers: signedIn() })).status).toBe(404);
	});

	it('opens a server the user manages, asking Discord once per request', async () => {
		const guild = shrimp();
		const response = await serversApp([guild]).request('/api/servers/g1/minecraft', { headers: signedIn() });

		expect(response.status).toBe(200);
		expect(guild.members.fetch).toHaveBeenCalledTimes(1);
	});

	it('answers 404 with the same answer for a non-manager, a non-member, a server the bot is not in, and another server', async () => {
		const app = serversApp();
		// An admin's route under /api/servers/:guildId, for g1's own bridge.
		const bridge = testBridge({ now: NOW });
		const cases = [
			['g1', 'u2'],
			['g1', 'u3'],
			['g9', 'u1'],
			['g2', 'u1'],
		] as const;

		const responses = await Promise.all(
			cases.map(([guildId, userId]) =>
				app.request(`/api/servers/${guildId}/minecraft/bridges/${bridge.id}`, { headers: signedIn(userId) }),
			),
		);

		expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404]);
		const bodies = await Promise.all(responses.map((response) => response.text()));
		expect(JSON.parse(bodies[0]!)).toEqual({ error: 'not-found' });
		expect(new Set(bodies).size).toBe(1);
	});
});

describe('GET /api/servers/:guildId/reminders (decision 0038, P3)', () => {
	async function reminders(channels: Record<string, string> = { c1: 'general' }) {
		const app = createApp({
			auth,
			client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u1: true }, channels)]),
			now: () => NOW,
		});
		const response = await app.request('/api/servers/g1/reminders', { headers: signedIn() });
		expect(response.status).toBe(200);
		return (await response.json()) as {
			masterEnabled: boolean;
			max: number;
			now: number;
			reminders: Record<string, unknown>[];
		};
	}

	function remind(label: string, options: { intervalMinutes?: number; embed?: boolean; guildId?: string } = {}) {
		createGuildReminder({
			guildId: options.guildId ?? 'g1',
			label,
			channelId: 'c1',
			intervalMinutes: options.intervalMinutes ?? 60,
			message: `${label} message`,
			embed: options.embed ?? true,
		});
	}

	it("answers the master toggle, the limit and the bot's clock with no reminders yet", async () => {
		expect(await reminders()).toEqual({ masterEnabled: true, max: 20, now: NOW, reminders: [] });
	});

	it("gives a reminder's label, channel, interval, format, message and when it is next sent, and nothing more", async () => {
		remind('water', { intervalMinutes: 120 });
		updateGuildReminderLastSent(1, NOW);

		expect((await reminders()).reminders).toEqual([
			{
				label: 'water',
				channel: { id: 'c1', name: 'general' },
				intervalMinutes: 120,
				message: 'water message',
				embed: true,
				state: { kind: 'scheduled', at: NOW + 120 * 60_000 },
			},
		]);
	});

	it('gives due, disabled and snoozed reminders, and plain-text ones', async () => {
		remind('due', { intervalMinutes: 90, embed: false });
		remind('off');
		setGuildReminderEnabled('g1', 'off', false);
		remind('nap', { intervalMinutes: 5 });
		snoozeGuildReminder('g1', 'nap', { until: NOW + 30 * 60_000, skipMissed: false, now: NOW });

		const byLabel = new Map((await reminders()).reminders.map((reminder) => [reminder['label'], reminder]));

		expect(byLabel.get('due')).toMatchObject({ embed: false, state: { kind: 'due' } });
		expect(byLabel.get('off')?.['state']).toEqual({ kind: 'disabled' });
		expect(byLabel.get('nap')?.['state']).toEqual({ kind: 'snoozed', at: NOW + 30 * 60_000 });
	});

	it("gives every reminder as paused when the server's master toggle is off", async () => {
		remind('water');
		setGuildMasterEnabled('g1', false);

		const answer = await reminders();

		expect(answer.masterEnabled).toBe(false);
		expect(answer.reminders[0]?.['state']).toEqual({ kind: 'paused' });
	});

	it("gives a channel the bot can't see with no name, by its id", async () => {
		remind('water');

		expect((await reminders({})).reminders[0]?.['channel']).toEqual({ id: 'c1', name: null });
	});

	it("gives only this server's reminders", async () => {
		remind('ours');
		remind('theirs', { guildId: 'g2' });

		expect((await reminders()).reminders.map((reminder) => reminder['label'])).toEqual(['ours']);
	});

	it('passes labels, messages and channel names as they are, for the page to escape', async () => {
		remind('<b>label</b>');

		const [reminder] = (await reminders({ c1: '<i>chan</i>' })).reminders;

		expect(reminder?.['label']).toBe('<b>label</b>');
		expect(reminder?.['message']).toBe('<b>label</b> message');
		expect(reminder?.['channel']).toEqual({ id: 'c1', name: '<i>chan</i>' });
	});

	it('answers 404 in JSON to a member who is not an admin, and 401 signed out', async () => {
		const app = createApp({
			auth,
			client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u1: true, u2: false })]),
			now: () => NOW,
		});

		const member = await app.request('/api/servers/g1/reminders', { headers: signedIn('u2') });
		const signedOut = await app.request('/api/servers/g1/reminders');

		expect(member.status).toBe(404);
		expect(member.headers.get('Content-Type')).toContain('application/json');
		expect(signedOut.status).toBe(401);
		expect(await signedOut.json()).toEqual({ error: 'signed-out' });
	});

	it("serves no reminders page of its own any more: that is /app's", async () => {
		const app = createApp({
			auth,
			client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u1: true })]),
			now: () => NOW,
		});

		expect((await app.request('/servers/g1', { headers: signedIn() })).status).toBe(404);
	});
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

describe('the reads that ask Discord afresh (decision 0039)', () => {
	const freshReads = [
		'/api/servers/g1/settings/notices-channel',
		'/api/servers/g1/automations',
		'/api/servers/g1/ffxiv/follow-ups',
		'/api/servers/g1/ffxiv/lodestone',
		'/api/servers/g1/minecraft/new',
	];
	const freshStreams = ['/api/servers/g1/automations/events', '/api/servers/g1/ffxiv/lodestone/events'];

	function adminApp() {
		return createApp({
			auth,
			client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u1: false }, { c1: 'general' }, { ownerId: 'u1' })]),
			now: () => NOW,
		});
	}

	it(`count with writes, ${USER_DISCORD_CHECKS_PER_MINUTE} a minute between them, while other reads go on`, async () => {
		const app = adminApp();
		for (let i = 0; i < USER_DISCORD_CHECKS_PER_MINUTE; i++) {
			const path = freshReads[i % freshReads.length]!;
			expect((await app.request(path, { headers: signedIn() })).status, path).not.toBe(429);
		}

		// The two live streams that fetch the member as they open, which 0020 left out of the account's count.
		for (const path of [...freshReads, ...freshStreams]) {
			const response = await app.request(path, { headers: signedIn() });
			await response.body?.cancel();
			expect(response.status, path).toBe(429);
		}
		const save = await app.request('/api/servers/g1/settings', {
			method: 'POST',
			headers: { ...signedIn(), origin: auth.origin, 'content-type': 'application/json' },
			body: '{}',
		});
		expect(save.status).toBe(429);
		expect((await app.request('/api/servers/g1/reminders', { headers: signedIn() })).status).toBe(200);
		expect(await (await app.request('/api/servers/g1/minecraft/new', { headers: signedIn() })).json()).toEqual({
			error: 'too-many-requests',
		});
	});

	// Decisions 0020, 0039 and 0042: the caps on open streams stand in for the
	// account's count, so a page's reconnects don't use up its other reads.
	it(`leave opening any live stream out of the ${USER_READS_PER_MINUTE} reads`, async () => {
		const app = adminApp();
		const collection = createCollection('g1', 'FF14 Mounts', NOW);
		if (!collection.ok) throw new Error(collection.error);
		for (let i = 0; i < USER_READS_PER_MINUTE - 1; i++) {
			expect((await app.request('/api/servers/g1/reminders', { headers: signedIn() })).status).toBe(200);
		}

		for (const path of [
			`/api/servers/g1/collections/${collection.value.id}/events`,
			...freshStreams,
			'/api/servers/g1/ffxiv/trial-members/events',
		]) {
			const response = await app.request(path, { headers: signedIn() });
			await response.body?.cancel();
			expect(response.status, path).toBe(200);
		}
		expect((await app.request('/api/servers/g1/reminders', { headers: signedIn() })).status).toBe(200);
		expect((await app.request('/api/servers/g1/reminders', { headers: signedIn() })).status).toBe(429);
	});

	it('name every live stream, and only real GET routes', () => {
		const streams = Object.keys(ROUTE_ACCESS).filter((route) => route.startsWith('GET ') && route.endsWith('/events'));
		expect([...STREAM_ROUTES].sort()).toEqual(streams.sort());
	});

	// Every GET route a member could load, asked as the server's owner with
	// every kind of thing it names in place: those that fetch the member from
	// Discord beyond the guard's 30 s answer must be the marked ones, so a new
	// route that fetches afresh without asksDiscord fails here, not in review.
	it('are exactly the GET routes that fetch the member beyond the guard', async () => {
		const guild = fakeGuild('g1', 'Shrimp Hall', { u1: false }, { c1: 'general' }, { ownerId: 'u1' });
		const client = fakeClient([guild]);
		const app = createApp({
			auth,
			client,
			now: () => NOW,
			pairing: bridgePairing(client as never, { notify: vi.fn() }),
		});
		const bridge = testBridge({ now: NOW });
		const collection = createCollection('g1', 'FF14 Mounts', NOW);
		if (!collection.ok) throw new Error(collection.error);
		const fresh = () =>
			guild.members.fetch.mock.calls.filter(([options]) => (options as { force?: boolean })?.force === true).length;
		// The guard's own fetch, kept 30 s, so each route's fetches below are its own.
		expect((await app.request('/api/servers/g1', { headers: signedIn() })).status).toBe(200);

		const asking: string[] = [];
		for (const route of Object.keys(ROUTE_ACCESS)) {
			const [method, path] = route.split(' ') as [string, string];
			if (method !== 'GET' || !path.includes(':guildId')) continue;
			const filled = path
				.replace(':guildId', 'g1')
				.replace(':bridgeId', bridge.id)
				.replace(':collectionId', String(collection.value.id));
			const before = fresh();
			const response = await app.request(filled, { headers: signedIn() });
			await response.body?.cancel();
			expect(response.status, filled).not.toBe(429);
			if (fresh() > before) asking.push(filled);
		}

		expect(asking.sort()).toEqual([...freshReads, ...freshStreams].sort());
	});
});

describe('who may manage Minecraft servers', () => {
	// u1 owns g1; u2 has r-mc. Who the admins are is set on /app's settings page (decision 0025).
	const serverRoles = { 'r-mods': 'Mods', 'r-mc': '<b>Minecraft</b>', g1: '@everyone' };

	function roleApp() {
		return createApp({
			auth,
			client: fakeClient([
				fakeGuild(
					'g1',
					'Shrimp Hall',
					{ u1: false, u2: false },
					{},
					{ ownerId: 'u1', roles: { u2: ['r-mc'] }, serverRoles },
				),
			]),
			now: () => NOW,
		});
	}

	const adminRolesOf = async (app: ReturnType<typeof roleApp>, userId = 'u1') =>
		(
			(await (await app.request('/api/servers/g1/minecraft', { headers: signedIn(userId) })).json()) as {
				adminRoles: unknown;
			}
		).adminRoles;

	it('gives no admin roles while there are none: the owner and Administrators manage them', async () => {
		expect(await adminRolesOf(roleApp())).toEqual([]);
	});

	it('gives the admin roles, names as they are, to every admin', async () => {
		setRoles('g1', { admin: ['r-mc', 'r-mods'] });
		const app = roleApp();
		const roles = [
			{ id: 'r-mc', name: '<b>Minecraft</b>' },
			{ id: 'r-mods', name: 'Mods' },
		];

		expect(await adminRolesOf(app)).toEqual(roles);
		expect(await adminRolesOf(app, 'u2')).toEqual(roles);
	});

	it('leaves out an admin role no longer in the server, which makes nobody an admin', async () => {
		setRoles('g1', { admin: ['r-gone', 'r-mods'] });

		expect(await adminRolesOf(roleApp())).toEqual([{ id: 'r-mods', name: 'Mods' }]);
	});

	it('serves no page of its own for the admin role any more: that is the settings page', async () => {
		const app = roleApp();

		expect((await app.request('/servers/g1/minecraft/role', { headers: signedIn('u1') })).status).toBe(404);
	});
});

// Decision 0009: deny by default. A route missing from ROUTE_ACCESS, or one
// listed but not served, fails here, and every route behind a login is tried
// signed out and, for a server's routes, as a manager of another server. The
// Minecraft helper's routes have no login: they're tried without a seal.
describe('route access', () => {
	const newApp = () =>
		createApp({ auth, client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u2: true })]), now: () => NOW });
	let app = newApp();
	// A new app a test, so the rate limits count that test's requests alone:
	// one app for every route ran past what an account may send a minute.
	beforeEach(() => {
		app = newApp();
	});
	const served = [...new Set(app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`))];
	const declared = Object.entries(ROUTE_ACCESS);

	it('declares the access of every route the app serves, and serves every route it declares', () => {
		expect(served.sort()).toEqual(Object.keys(ROUTE_ACCESS).sort());
	});

	// Middleware is registered for every method (ALL); a handler registered
	// that way (app.all) would escape the check above, so only these may be.
	it('registers nothing for every method but the middleware', () => {
		const everyMethod = new Set(app.routes.filter((r) => r.method === 'ALL').map((r) => r.path));

		expect([...everyMethod].sort()).toEqual(['/*', '/api/*', '/api/servers', '/api/servers/:guildId/*', '/logout']);
	});

	// No page of the bot's is left under /servers/ (decision 0038, P10), so
	// nothing guards it: an old link gets Hono's plain 404, signed in or not,
	// not a redirect to log in first.
	it.each([
		['signed out', {}],
		['signed in', signedIn('u2')],
	])('answers 404 at an old /servers/ address, %s', async (_case, headers) => {
		const response = await app.request('/servers/g1/minecraft', { headers });

		expect(response.status).toBe(404);
		expect(await response.text()).toBe('404 Not Found');
	});

	// Cloudflare answers /app and /app/* from the Worker before the tunnel
	// (decision 0019), so a route of the bot's there would never be reached;
	// nor /apple and the like, in case the routes become /app*.
	it('serves nothing whose path starts with /app', () => {
		const paths = [...app.routes.map((r) => r.path), ...Object.keys(ROUTE_ACCESS).map((route) => route.split(' ')[1])];

		expect(paths.filter((path) => path?.startsWith('/app'))).toEqual([]);
	});

	it('keeps every server route under /api/servers/:guildId, where the guard runs', () => {
		for (const [route, access] of declared) {
			if (access === 'admin') expect(route.split(' ')[1]).toMatch(/^\/api\/servers\/:guildId(\/|$)/);
		}
	});

	// A bridge's routes look it up after the guard, so where the guard answers
	// any id will do; the tests that get past it pass a real one.
	const withGuild = (
		route: string,
		bridgeId = 'b1',
		collectionId: number | string = 1,
		automationId: number | string = 1,
		trialMemberId: number | string = 999,
	) => {
		const [method, path] = route.split(' ') as [string, string];
		return {
			method,
			path: path
				.replace(':guildId', 'g1')
				.replace(':bridgeId', bridgeId)
				.replace(':collectionId', String(collectionId))
				.replace(':automationId', String(automationId))
				.replace(':trialMemberId', String(trialMemberId)),
		};
	};
	// An automation for the routes on one to switch, edit and delete.
	const WELCOME_SPEC: AutomationSpec = {
		version: 1,
		trigger: { kind: 'member_joined' },
		conditions: [],
		steps: [{ kind: 'post', channelId: '333333333333333333', message: 'Welcome {user}!' }],
		botChangesTrigger: false,
	};
	const testAutomation = () => {
		const created = createAutomation('g1', { name: 'Welcome', spec: WELCOME_SPEC }, 'u-owner', NOW);
		if (!created.ok) throw new Error(created.error);
		return created.value.id;
	};

	// A POST as the dashboard's own form sends it, so the CSRF check lets it
	// through and the guard is what answers.
	const send = (method: string, headers: Record<string, string> = {}, form = ''): RequestInit =>
		method === 'GET'
			? { method, headers }
			: {
					method,
					headers: { ...headers, origin: auth.origin, 'content-type': 'application/x-www-form-urlencoded' },
					body: `serverName=Survival&chat=c1&alerts=c1&prefix=%5BDC%5D&colour=gold&defaultPicture=&name=Steve&picture=skin&form=${form}`,
				};

	// /app's data (decision 0019) shares the pages' access levels and guards,
	// which answer there in JSON: these tests tell the two apart by the path.
	const isApiPath = (path: string) => path.startsWith('/api/');
	// What /app sends each /api/ write: who sees usernames to its settings, the
	// roles as they are to the server's settings (so any admin may send them),
	// no notices channel to its setting, the name the test's collection has
	// to a new collection or a rename (B8e), a batch of ticks (of the item
	// with that id) to a collection.
	// An item's routes (B8f) get Kirin, by the id of the test's item. In the
	// Origin walk that item is Kirin, so adding it again is refused as a
	// duplicate and the edit renames it to itself; in the by-right walk it's
	// Fox, so Kirin is added and Fox renamed to it.
	const apiBody = (path: string, itemId = 1) =>
		path.includes('/ffxiv/lodestone/')
			? lodestoneBody(path)
			: path.includes('/ffxiv/trial-members/')
				? trialMemberBody(path)
				: path.includes('/automations')
					? path.endsWith('/enabled')
						? JSON.stringify({ enabled: false })
						: path.endsWith('/delete')
							? '{}'
							: JSON.stringify({ name: 'Welcome back', spec: WELCOME_SPEC })
					: path.endsWith('/items')
						? JSON.stringify({ name: 'Kirin', category: 'Trials' })
						: path.endsWith('/items/edit')
							? JSON.stringify({ item: itemId, name: 'Kirin' })
							: path.endsWith('/items/remove')
								? JSON.stringify({ items: [itemId] })
								: path.endsWith('/collections') || path.endsWith('/rename')
									? JSON.stringify({ name: 'Mounts' })
									: path.includes('/minecraft/bridges/')
										? JSON.stringify({
												serverName: 'Survival',
												prefix: '[Discord]',
												colour: 'gold',
												defaultPicture: '',
											})
										: path.endsWith('/settings')
											? JSON.stringify({ manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: [] })
											: path.endsWith('/notices-channel')
												? JSON.stringify({ channelId: null })
												: path.endsWith('/ffxiv/follow-ups')
													? JSON.stringify({ channelId: '100000000000000001', pingRoleId: null, followUpDays: 30 })
													: path.endsWith('/ffxiv/trial-members')
														? JSON.stringify({ name: 'Alex', note: '', days: null })
														: JSON.stringify({ obtained: [itemId], missing: [] });
	// A row's actions: renamed to Alex, snoozed, resolved, removed.
	const trialMemberBody = (path: string) =>
		path.endsWith('/snooze')
			? JSON.stringify({ days: 3 })
			: path.endsWith('/resolve')
				? JSON.stringify({ outcome: 'left' })
				: path.endsWith('/remove')
					? '{}'
					: JSON.stringify({ name: 'Alex' });
	// A category turned off, the region and toggle as they are, events off,
	// and a test post of a category the server hasn't turned on.
	const lodestoneBody = (path: string) =>
		path.endsWith('/categories')
			? JSON.stringify({ category: 'topics', channelId: null, mentionRoleId: null })
			: path.endsWith('/settings')
				? JSON.stringify({ locale: 'na', moderatorsSee: true })
				: path.endsWith('/events')
					? JSON.stringify({ on: false, kinds: ['all-worlds'], dataCenter: null })
					: path.endsWith('/announcements')
						? JSON.stringify({ mode: 'off' })
						: JSON.stringify({ category: 'topics' });
	const json = (method: string, headers: Record<string, string> = {}, body = '{"obtained":[1],"missing":[]}') =>
		method === 'GET'
			? { method, headers }
			: { method, headers: { ...headers, 'content-type': 'application/json' }, body };
	// A request as the dashboard sends it to that path: /app's JSON from its
	// own origin to /api/, a form elsewhere.
	const requestTo = (
		path: string,
		method: string,
		headers: Record<string, string> = {},
		form = '',
		itemId = 1,
	): RequestInit =>
		isApiPath(path)
			? json(method, { ...headers, origin: auth.origin }, apiBody(path, itemId))
			: send(method, headers, form);
	const expectNotFound = async (path: string, response: Response) => {
		expect(response.status).toBe(404);
		if (isApiPath(path)) expect(await response.json()).toEqual({ error: 'not-found' });
		else expect(await response.text()).toContain('<h1>Not found</h1>');
	};

	it("keeps every helper route under /minecraft/, where the pages' rate limit gives way to its own", () => {
		for (const [route, access] of declared) {
			if (access === 'helper') expect(route).toMatch(/^POST \/minecraft\/[a-z]+$/);
		}
	});

	it.each(declared.filter(([, access]) => access === 'helper').map(([route]) => route))(
		'refuses %s without a sealed body, even from a signed-in visitor',
		async (route) => {
			const { method, path } = withGuild(route);

			const response = await app.request(path, {
				method,
				headers: { ...signedIn('u2'), 'content-type': 'application/json' },
				body: '{}',
			});

			expect(response.status).toBe(400);
		},
	);

	it.each(declared.filter(([, access]) => access === 'admin').map(([route]) => route))(
		'answers 404 for %s to a user who manages only another server',
		async (route) => {
			const { method, path } = withGuild(route);

			const response = await app.request(path, send(method, signedIn('u1')));

			expect(response.status).toBe(404);
		},
	);

	const underGuard = (access: string) => access === 'moderator' || access === 'member';

	it('keeps every moderator and member route under /api/servers/:guildId, where the guard runs', () => {
		for (const [route, access] of declared) {
			// The guard's wildcard matches the server's own path too.
			if (underGuard(access)) expect(route.split(' ')[1]).toMatch(/^\/api\/servers\/:guildId(\/|$)/);
		}
	});

	// So no /api/ route escapes the server guard by being declared signed-in or
	// public, but the server list, which is about no one server and has its own
	// session check (decision 0038), tried in its describe.
	it('declares every /api/ route admin, moderator or member, but the signed-in server list', () => {
		const api = declared.filter(([route]) => isApiPath(route.split(' ')[1]!));
		const outsideGuard = api.filter(([, access]) => access !== 'admin' && !underGuard(access));

		expect(api.length).toBeGreaterThan(0);
		expect(outsideGuard).toEqual([['GET /api/servers', 'signed-in']]);
	});

	// Every route behind the server guard, all of them /app's data.
	const guarded = ([, access]: [string, string]) => underGuard(access) || access === 'admin';

	it.each(declared.filter(guarded).map(([route]) => route))(
		'answers a signed-out visitor of %s 401, and a manager of another server 404',
		async (route) => {
			const { method, path } = withGuild(route);

			const signedOut = await app.request(path, requestTo(path, method));
			const other = await app.request(path, requestTo(path, method, signedIn('u1')));

			expect(signedOut.status).toBe(401);
			expect(await signedOut.json()).toEqual({ error: 'signed-out' });
			await expectNotFound(path, other);
		},
	);

	// Decision 0019: one Origin check on every /api/ write, as Hono's CSRF
	// check skips JSON.
	describe('api writes', () => {
		const apiPath = (route: string, collectionId: number | string = 1, automationId: number | string = 1) =>
			withGuild(route, 'b1', collectionId, automationId).path;
		const writes = declared
			.map(([route]) => route)
			.filter((route) => isApiPath(route.split(' ')[1]!) && !route.startsWith('GET '));

		it.each(writes)(
			'refuses %s from another origin, or with none, even to a member, before anything else',
			async (route) => {
				const method = route.split(' ')[0]!;
				const path = apiPath(route);
				const member = signedIn('u2');

				const foreign = await app.request(path, json(method, { ...member, origin: 'https://evil.example' }));
				const sibling = await app.request(
					path,
					json(method, { ...member, origin: 'https://other.dash.example', 'sec-fetch-site': 'same-site' }),
				);
				const none = await app.request(path, json(method, member));
				// Before the session guard, which would answer 401.
				const signedOut = await app.request(path, json(method, { origin: 'https://evil.example' }));

				for (const response of [foreign, sibling, none, signedOut]) {
					expect(response.status).toBe(403);
					expect(await response.json()).toEqual({ error: 'forbidden' });
				}
			},
		);

		it.each(writes)(
			"lets %s through from the dashboard's own origin, or Sec-Fetch-Site: same-origin",
			async (route) => {
				const method = route.split(' ')[0]!;
				const collection = createCollection('g1', 'Mounts', NOW);
				if (!collection.ok) throw new Error(collection.error);
				const kirin = addItem('g1', collection.value.id, { name: 'Kirin', category: 'Trials' });
				if (!kirin.ok) throw new Error(kirin.error);
				const path = apiPath(route, collection.value.id, testAutomation());
				const body = apiBody(path, kirin.value.id);
				// Ticks only once joined (B6f).
				joinCollection('g1', collection.value.id, 'u2', NOW);
				// Already open, so adding Alex from the page is refused alike for both.
				addRecruit({ guildId: 'g1', name: 'Alex', note: '', addedBy: 'u2', addedAt: NOW, dueAt: NOW });
				// u2 owns the server here, so every write is one u2 may send.
				const ownersApp = createApp({
					auth,
					client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u2: true }, {}, { ownerId: 'u2' })]),
					now: () => NOW,
				});

				const byOrigin = await ownersApp.request(path, json(method, { ...signedIn('u2'), origin: auth.origin }, body));
				const byFetchSite = await ownersApp.request(
					path,
					json(method, { ...signedIn('u2'), 'sec-fetch-site': 'same-origin' }, body),
				);

				expect(byOrigin.status).toBe(reachedStatus[route] ?? 200);
				expect(byFetchSite.status).toBe(reachedStatus[route] ?? 200);
			},
		);
	});

	// Routes whose success needs more than one member's ticks to send: their
	// own answer past the Origin check, not its 403. A moderator's Save names
	// another member and needs a notices channel; collectionsApi.test.ts saves one.
	// A Take out names a member too; moderatorRemove.test.ts takes one out.
	// A new collection named as the test's own is refused as a duplicate, and
	// so is a new item named as its item.
	const reachedStatus: Record<string, number> = {
		'POST /api/servers/:guildId/collections': 409,
		'POST /api/servers/:guildId/collections/:collectionId/items': 409,
		// Reached, not the Origin check's 403: an import takes text/csv, not
		// this walk's JSON; catalog.test.ts imports a file.
		'POST /api/servers/:guildId/collections/:collectionId/import': 415,
		// Reached, not the Origin check's 403: the fake server's channels aren't
		// Discord IDs, so the post's is refused; automationsApi.test.ts saves one.
		'POST /api/servers/:guildId/automations': 400,
		'POST /api/servers/:guildId/automations/:automationId': 400,
		// The follow-ups' channel isn't one of the fake server's; ffxivApi.test.ts saves one.
		'POST /api/servers/:guildId/ffxiv/follow-ups': 400,
		// Alex is already open; ffxivApi.test.ts adds one.
		'POST /api/servers/:guildId/ffxiv/trial-members': 409,
		// The walk's path names no open entry, so a row's action finds it gone;
		// ffxivApi.test.ts acts on one.
		'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId': 409,
		'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId/snooze': 409,
		'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId/resolve': 409,
		'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId/remove': 409,
		// The test post's category isn't turned on; ffxivApi.test.ts sends one.
		'POST /api/servers/:guildId/ffxiv/lodestone/test': 400,
		'POST /api/servers/:guildId/collections/:collectionId/members/entries': 400,
		'POST /api/servers/:guildId/collections/:collectionId/members/remove': 400,
		// Reached, not the Origin check's 403: the walk pairs no Minecraft
		// server, so the bridge named is none; accounts.test.ts sends real ones.
		'POST /api/servers/:guildId/minecraft/accounts/code': 400,
		'POST /api/servers/:guildId/minecraft/accounts/picture': 400,
		// Reached, not the Origin check's 403: the walk's app has no pairing;
		// the pairing tests above pair one.
		'POST /api/servers/:guildId/minecraft/new': 503,
		// Reached, not the Origin check's 403: the walk pairs no Minecraft
		// server, so the bridge named is none; the settings tests above save one.
		'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/settings': 404,
		'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/pictures': 404,
		'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/links/remove': 404,
		// Reached, not the Origin check's 403: the walk's app has no pairing;
		// the regenerating and removing tests above have one.
		'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate': 503,
		'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/remove': 503,
	};

	// requireServer lets in any member, so each route must check its own right
	// (decisions 0013, 0014, 0025). u-admin is an admin by role, u-changer an
	// Administrator who doesn't own the server, u-owner its owner, u-mod a
	// moderator by role (the owner level went with decision 0029). Each level's route answers its user, and the same 404
	// to someone with another right but not this one; u-none, a member with
	// no right, is refused them all.
	describe('by right', () => {
		// A new app for each case: its clock stands still, so one shared app's
		// per-account limit would fill up across the cases as routes are added.
		let rightsApp: ReturnType<typeof createApp>;
		beforeEach(() => {
			rightsApp = createApp({
				auth,
				client: fakeClient([
					fakeGuild(
						'g1',
						'Shrimp Hall',
						{ 'u-admin': false, 'u-changer': true, 'u-mod': false, 'u-none': false, 'u-owner': false },
						{},
						{ ownerId: 'u-owner', roles: { 'u-admin': ['r-mc'], 'u-mod': ['r-mod'] } },
					),
				]),
				pairing: fakePairing(),
				commandOverrides: () =>
					Promise.resolve({ applicationId: 'app-1', botName: 'Shrimp', commands: [], permissions: new Map() }),
				now: () => NOW,
			});
		});
		const levels = { admin: 'u-admin', moderator: 'u-mod' } as const;
		// Someone with a right, but not this one. Every admin right includes
		// the moderators', so for theirs it's a member with none.
		const other = { admin: 'u-mod', moderator: 'u-none' } as const;
		// What a route answers when it's done.
		const success: Record<string, number> = {
			// Reached, not the guard's 404: the walk sends no token, so it counts
			// as already sent; the regenerating tests above send one.
			'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate': 409,
			// Reached, not the guard's 404: the walk's body names no player.
			'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/pictures': 400,
			// Reached, not the guard's 404: a batch of ticks names no member.
			'POST /api/servers/:guildId/collections/:collectionId/members/entries': 400,
			// Reached, not the guard's 404: the test's body names no member.
			'POST /api/servers/:guildId/collections/:collectionId/members/remove': 400,
			// Reached, not the guard's 404: the test's collection has that name.
			'POST /api/servers/:guildId/collections': 409,
			// Reached, not the guard's 404: an import takes text/csv, not JSON.
			'POST /api/servers/:guildId/collections/:collectionId/import': 415,
			// Reached, not the guard's 404: the fake server's channels aren't
			// Discord IDs, so the post's is refused; automationsApi.test.ts saves one.
			'POST /api/servers/:guildId/automations': 400,
			'POST /api/servers/:guildId/automations/:automationId': 400,
			// Reached, not the guard's 404: the follow-ups' channel isn't the fake server's.
			'POST /api/servers/:guildId/ffxiv/follow-ups': 400,
			// Reached, not the guard's 404: the test post's category isn't turned on.
			'POST /api/servers/:guildId/ffxiv/lodestone/test': 400,
			// Reached, not the guard's 404: the walk sends no form token, so it
			// counts as already sent; the pairing tests above pair one.
			'POST /api/servers/:guildId/minecraft/new': 409,
		};
		const guarded = declared.filter((entry): entry is [string, keyof typeof levels] => entry[1] in levels);

		it.each(guarded)('answers %s only to a user with its right (%s)', async (route, level) => {
			setRoles('g1', { admin: ['r-mc'] });
			setRoles('g1', { moderator: ['r-mod'] });
			// The Lodestone section's moderators see it only with the admins'
			// toggle on; ffxivApi.test.ts checks the 404 without it.
			setNewsGeneral('g1', { locale: 'na', moderatorsSee: true }, NOW);
			const bridge = testBridge({
				now: NOW,
				chat: { channelId: 'c1', webhookId: 'w1', token: 't' },
				alerts: { channelId: 'c1', webhookId: 'w2', token: 't' },
			});
			// For the catalog's routes (B8e) to read, rename and delete, with an
			// item for an item's (B8f) to edit and remove.
			const collection = createCollection('g1', 'Mounts', NOW);
			if (!collection.ok) throw new Error(collection.error);
			const fox = addItem('g1', collection.value.id, { name: 'Fox', category: 'Hunts' });
			if (!fox.ok) throw new Error(fox.error);
			// For a row's actions (F3c) to edit (renamed Alex), snooze, resolve and
			// remove; not Alex, whom the add route adds.
			const sam = addRecruit({ guildId: 'g1', name: 'Sam', note: '', addedBy: 'u-mod', addedAt: NOW, dueAt: NOW });
			const { method, path } = withGuild(route, bridge.id, collection.value.id, testAutomation(), sam.id);

			// A form's POST carries the token its page gave this user (formTokens.ts).
			const page =
				method === 'GET' || isApiPath(path)
					? ''
					: await (await rightsApp.request(path, send('GET', signedIn(levels[level])))).text();
			const token = /name="form" value="([^"]+)"/.exec(page)?.[1] ?? '';
			const theirs = await rightsApp.request(
				path,
				requestTo(path, method, signedIn(levels[level]), token, fox.value.id),
			);
			const others = await rightsApp.request(path, requestTo(path, method, signedIn(other[level])));

			const none = await rightsApp.request(path, requestTo(path, method, signedIn('u-none')));

			expect(theirs.status).toBe(success[route] ?? 200);
			await expectNotFound(path, others);
			expect(none.status).toBe(404);
		});

		// The guard now lets any member in for these; u-none, with no right, is
		// refused everything above but answered here.
		const memberRoutes = declared.filter(([, access]) => access === 'member').map(([route]) => route);
		const memberSuccess: Record<string, number> = {
			// Reached, not the guard's 404: u-none hasn't linked Steve.
			'POST /api/servers/:guildId/minecraft/accounts/picture': 400,
		};

		it.each(memberRoutes)('answers %s to any member, one with no right included', async (route) => {
			const bridge = testBridge({
				now: NOW,
				chat: { channelId: 'c1', webhookId: 'w1', token: 't' },
				alerts: { channelId: 'c1', webhookId: 'w2', token: 't' },
			});
			// /api/'s routes get a collection with an item to read and tick.
			const collection = createCollection('g1', 'Mounts', NOW);
			if (!collection.ok) throw new Error(collection.error);
			const kirin = addItem('g1', collection.value.id, { name: 'Kirin', category: 'Trials' });
			if (!kirin.ok) throw new Error(kirin.error);
			// Ticks only once joined (B6f); joining again changes nothing.
			joinCollection('g1', collection.value.id, 'u-none', NOW);
			const { method, path } = withGuild(route, 'b1', collection.value.id);
			const request = isApiPath(path)
				? json(
						method,
						{ ...signedIn('u-none'), origin: auth.origin },
						path.includes('/minecraft/accounts/')
							? JSON.stringify({ bridge: bridge.id, name: 'Steve', picture: 'skin' })
							: JSON.stringify({ obtained: [kirin.value.id], missing: [] }),
					)
				: method === 'GET'
					? send(method, signedIn('u-none'))
					: { ...send(method, signedIn('u-none')), body: `bridge=${bridge.id}&name=Steve` };

			const response = await rightsApp.request(path, request);

			expect(response.status).toBe(memberSuccess[route] ?? 200);
		});
	});
});
