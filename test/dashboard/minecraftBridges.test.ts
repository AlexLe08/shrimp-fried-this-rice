import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits, RESTJSONErrorCodes } from 'discord.js';
import { __resetDownMarksForTests, markIfDown } from '../../src/minecraft/downMark.ts';
import { discordError } from '../mocks.ts';
import { createApp, type AppOptions } from '../../src/dashboard/app.ts';
import { LOOKUP_WAIT_MS, type MemberNames } from '../../src/core/memberNames.ts';
import type { Usernames } from '../../src/core/usernames.ts';
import { GENERATED_AVATARS } from '../../src/minecraft/bridge/avatars.ts';
import { __resetForTests } from '../../src/core/database.ts';
import {
	MAX_PICTURES_PER_BRIDGE,
	deleteBridge,
	getBridge,
	getPlayerPictures,
	getBridgeLinks,
	markBridgeAnnounced,
	saveLink,
	setPlayerPicture,
	updateBridgeSettings,
} from '../../src/minecraft/storage.ts';
import { fakeClient, fakeGuild, type FakeGuildPeople } from './fakeGuilds.ts';
import { HelperHub, LEASE_MS, MAX_HELD_MESSAGES } from '../../src/minecraft/helperHub.ts';
import { TEST_KEYS, testBridge } from '../minecraft/testBridge.ts';
import { setRoles } from '../settings/roles.ts';
import { NOW, auth, signedIn } from './fixtures.ts';

// A server's Minecraft bridges on /app (src/dashboard/minecraftRoutes.ts): the
// list, each one's settings, its players' pictures and members' links.

beforeEach(() => {
	__resetForTests();
	// Requests here come without CF-Connecting-IP, which the app warns of once.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('GET /api/servers/:guildId/minecraft (decision 0038, P5)', () => {
	// Each paired after the last, as bridges are listed by when they were paired.
	let paired = 0;
	function bridge(serverName: string, guildId = 'g1', chat = 'c1') {
		return testBridge({
			guildId,
			serverName,
			now: NOW + paired++,
			chat: { channelId: chat },
			alerts: { channelId: 'c2' },
		});
	}

	interface Answer {
		max: number;
		adminRoles: { id: string; name: string }[];
		bridges: Record<string, unknown>[];
	}

	async function list(
		channels: Record<string, string> = { c1: 'mc-chat', c2: 'mc-alerts' },
		hub?: HelperHub,
	): Promise<Answer> {
		const app = createApp({
			auth,
			client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u1: false }, channels, { ownerId: 'u1' })]),
			now: () => NOW,
			...(hub && { helpers: hub }),
		});
		const response = await app.request('/api/servers/g1/minecraft', { headers: signedIn() });
		expect(response.status).toBe(200);
		return (await response.json()) as Answer;
	}

	it('answers the limit and no bridges while none are paired', async () => {
		expect(await list()).toEqual({ max: 10, adminRoles: [], bridges: [] });
	});

	it("gives each bridge's id, name and channels, and whether its chat goes into the game, and nothing more", async () => {
		const survival = bridge('Survival');
		const creative = bridge('Creative');
		markBridgeAnnounced(creative.id, 'c1');

		const { bridges } = await list();

		expect(bridges).toEqual([
			{
				id: survival.id,
				serverName: 'Survival',
				chat: { id: 'c1', name: 'mc-chat' },
				alerts: { id: 'c2', name: 'mc-alerts' },
				announced: false,
				state: null,
			},
			{
				id: creative.id,
				serverName: 'Creative',
				chat: { id: 'c1', name: 'mc-chat' },
				alerts: { id: 'c2', name: 'mc-alerts' },
				announced: true,
				state: null,
			},
		]);
	});

	it('gives no webhook, token or key of a bridge', async () => {
		bridge('Survival');

		const text = JSON.stringify(await list());

		for (const secret of ['wh-chat', 'tok-chat', 'wh-alerts', 'tok-alerts', TEST_KEYS.request.toString('base64')]) {
			expect(text).not.toContain(secret);
		}
		expect(text).not.toContain('"data"');
	});

	it('counts a relay announced in a channel the chat has since left as not announced', async () => {
		markBridgeAnnounced(bridge('Survival', 'g1', 'c3').id, 'c1');

		expect((await list()).bridges[0]?.['announced']).toBe(false);
	});

	it("gives a channel the bot can't see with no name, by its id", async () => {
		bridge('Survival');

		expect((await list({ c2: 'mc-alerts' })).bridges[0]?.['chat']).toEqual({ id: 'c1', name: null });
	});

	describe("the server's state (decision 0015)", () => {
		const stateOf = async (hub: HelperHub) => (await list(undefined, hub)).bridges.map((entry) => entry['state']);
		function reported(hub: HelperHub, bridgeId: string, up: boolean | null, players: string[] = []) {
			expect(hub.reportState(bridgeId, hub.connect(bridgeId), { up, players }, NOW)).toBe('kept');
		}

		it('gives none while no helper is connected, or a connected one has not reported', async () => {
			const hub = new HelperHub(() => NOW);
			bridge('Survival');
			hub.connect(bridge('Creative').id);

			expect(await stateOf(hub)).toEqual([null, null]);
		});

		it("gives whether it's up, who is on, and whether chat reaches the game, without when it was reported", async () => {
			const hub = new HelperHub(() => NOW);
			reported(hub, bridge('Unsure').id, null);
			reported(hub, bridge('Down').id, false);
			reported(hub, bridge('Empty').id, true);
			const id = bridge('Busy').id;
			expect(hub.reportState(id, hub.connect(id), { up: true, players: ['Alex'], chat: false }, NOW)).toBe('kept');

			expect(await stateOf(hub)).toEqual([
				{ up: null, players: [], chat: null },
				{ up: false, players: [], chat: null },
				{ up: true, players: [], chat: null },
				{ up: true, players: ['Alex'], chat: false },
			]);
		});

		it("gives none again once the helper's session lapses", async () => {
			let time = NOW;
			const hub = new HelperHub(() => time);
			reported(hub, bridge('Survival').id, true, ['Alex']);
			time += LEASE_MS + 1;

			expect(await stateOf(hub)).toEqual([null]);
		});
	});

	it("gives only this server's bridges, names as they are, for the page to escape", async () => {
		bridge('<b>Survival</b>');
		bridge('Theirs', 'g2');

		const { bridges } = await list({ c1: '<i>chan</i>', c2: 'mc-alerts' });

		expect(bridges.map((entry) => entry['serverName'])).toEqual(['<b>Survival</b>']);
		expect(bridges[0]?.['chat']).toEqual({ id: 'c1', name: '<i>chan</i>' });
	});

	it('answers 404 in JSON to a member who is not an admin, and 401 signed out', async () => {
		const app = createApp({
			auth,
			client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u1: true, u2: false })]),
			now: () => NOW,
		});

		const member = await app.request('/api/servers/g1/minecraft', { headers: signedIn('u2') });
		const signedOut = await app.request('/api/servers/g1/minecraft');

		expect(member.status).toBe(404);
		expect(member.headers.get('Content-Type')).toContain('application/json');
		expect(signedOut.status).toBe(401);
		expect(await signedOut.json()).toEqual({ error: 'signed-out' });
	});

	it("serves no Minecraft servers page of its own any more: that is /app's", async () => {
		const app = createApp({
			auth,
			client: fakeClient([fakeGuild('g1', 'Shrimp Hall', { u1: true })]),
			now: () => NOW,
		});

		expect((await app.request('/servers/g1/minecraft', { headers: signedIn() })).status).toBe(404);
	});
});

describe("a Minecraft server's settings", () => {
	// u1 owns g1 and g2; u2 has the allowed role in g1.
	const members: Record<string, boolean | 'timed out'> = {};
	let hub: HelperHub;

	beforeEach(() => {
		hub = new HelperHub(() => NOW);
		for (const key of Object.keys(members)) delete members[key];
		Object.assign(members, { u1: false, u2: false });
		setRoles('g1', { admin: ['r-mc'] });
	});

	function settingsApp(
		cached: FakeGuildPeople['cached'] = {},
		extra: Pick<AppOptions, 'memberNames' | 'usernames'> = {},
	) {
		return createApp({
			...extra,
			auth,
			client: fakeClient([
				fakeGuild('g1', 'Shrimp Hall', members, {}, { ownerId: 'u1', roles: { u2: ['r-mc'] }, cached }),
				fakeGuild('g2', 'Other Place', { u1: false }, {}, { ownerId: 'u1' }),
			]),
			now: () => NOW,
			helpers: hub,
		});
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

	const apiPath = (bridgeId: string, guildId = 'g1') => `/api/servers/${guildId}/minecraft/bridges/${bridgeId}`;
	const playersPath = (bridgeId: string, guildId = 'g1') => `${apiPath(bridgeId, guildId)}/players`;
	const savePath = (bridgeId: string, guildId = 'g1') => `${apiPath(bridgeId, guildId)}/settings`;
	const save = (fields: Record<string, string>, userId = 'u1', origin = auth.origin) => ({
		method: 'POST',
		headers: { ...signedIn(userId), origin, 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(fields).toString(),
	});
	const filled = { serverName: 'Creative', prefix: '[DC]', colour: 'gold', defaultPicture: 'skin' };
	const saveJson = (body: Record<string, unknown> = filled, userId = 'u1', origin = auth.origin) => ({
		method: 'POST',
		headers: { ...signedIn(userId), origin, 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	const DEFAULT_DOWN = { reactions: true, notice: true, noticeGapMinutes: 10, emoji: '⛔' };
	async function settingsOf(app: ReturnType<typeof settingsApp>, bridgeId: string, userId = 'u1') {
		const response = await app.request(apiPath(bridgeId), { headers: signedIn(userId) });
		expect(response.status).toBe(200);
		return (await response.json()) as Record<string, unknown> & { settings: Record<string, unknown> };
	}
	async function playersOf(app: ReturnType<typeof settingsApp>, bridgeId: string, userId = 'u1') {
		const response = await app.request(playersPath(bridgeId), { headers: signedIn(userId) });
		expect(response.status).toBe(200);
		return (await response.json()) as Record<string, unknown> & { pictures: unknown[]; links: unknown[] };
	}

	describe('GET /api/servers/:guildId/minecraft/bridges/:bridgeId (decision 0038, P7)', () => {
		it('gives the saved settings field by field, the default picture left to the config as empty', async () => {
			const bridge = pairedBridge('g1', '<b>Survival</b>');

			const body = await settingsOf(settingsApp(), bridge.id, 'u2');

			expect(body).toEqual({
				id: bridge.id,
				settings: {
					serverName: '<b>Survival</b>',
					prefix: '[Discord]',
					colour: '#5865F2',
					defaultPicture: '',
					hiddenPosts: [],
					down: DEFAULT_DOWN,
				},
				gapMinutes: { min: 1, max: 1440 },
				missingToMark: [],
				markEmojiUnknown: false,
			});
		});

		it('gives no webhook, token or key of the bridge', async () => {
			const bridge = testBridge({ now: NOW });

			const text = JSON.stringify(await settingsOf(settingsApp(), bridge.id));

			for (const secret of ['wh-chat', 'tok-chat', 'wh-alerts', 'tok-alerts', TEST_KEYS.request.toString('base64')]) {
				expect(text).not.toContain(secret);
			}
		});

		it('gives a default picture, the kinds of post turned off and the down mark as saved', async () => {
			const bridge = pairedBridge();
			updateBridgeSettings(bridge.id, {
				defaultPicture: 'none',
				hiddenPosts: ['deaths', 'me'],
				down: { reactions: false, notice: true, noticeGapMinutes: 60, emoji: '🛑' },
			});

			const { settings } = await settingsOf(settingsApp(), bridge.id);

			expect(settings).toMatchObject({
				defaultPicture: 'none',
				hiddenPosts: ['deaths', 'me'],
				down: { reactions: false, notice: true, noticeGapMinutes: 60, emoji: '🛑' },
			});
		});

		it('answers 404 for an unknown bridge and for another server’s, though the user manages both', async () => {
			const theirs = pairedBridge('g2');
			const app = settingsApp();

			for (const bridgeId of ['nope', theirs.id]) {
				const read = await app.request(apiPath(bridgeId), { headers: signedIn() });
				const saved = await app.request(savePath(bridgeId), saveJson());
				expect([read.status, saved.status]).toEqual([404, 404]);
				expect(await saved.json()).toEqual({ error: 'not-found' });
			}
			expect(getBridge(theirs.id)?.server_name).toBe('Survival');
		});
	});

	describe('what the bot lacks to mark chat sent while the server is down (decision 0015)', () => {
		async function missing(
			botCan?: Record<string, bigint[]>,
			down?: Parameters<typeof updateBridgeSettings>[1]['down'],
		) {
			const bridge = pairedBridge();
			if (down) updateBridgeSettings(bridge.id, { down });
			const app = createApp({
				auth,
				client: fakeClient([
					fakeGuild(
						'g1',
						'Shrimp Hall',
						members,
						{ c1: 'mc-chat', c2: 'mc-alerts' },
						{ ownerId: 'u1', ...(botCan && { botCan }) },
					),
				]),
				now: () => NOW,
				helpers: hub,
			});
			return (await settingsOf(app as ReturnType<typeof settingsApp>, bridge.id))['missingToMark'];
		}

		it('names what to grant in the chat channel, for a bridge paired before pairing asked for it', async () => {
			expect(await missing({ c1: [PermissionFlagsBits.ReadMessageHistory] })).toEqual(['AddReactions']);
		});

		it('names both when it lacks both', async () => {
			expect(await missing({ c1: [] })).toEqual(['ReadMessageHistory', 'AddReactions']);
		});

		it("names nothing when the bot has them, or when it can't tell", async () => {
			expect(await missing({ c1: [PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AddReactions] })).toEqual(
				[],
			);
			expect(await missing()).toEqual([]);
		});

		it('asks for no permission to react while reactions are off', async () => {
			expect(await missing({ c1: [] }, { reactions: false, notice: true, noticeGapMinutes: 10, emoji: '⛔' })).toEqual(
				[],
			);
		});

		it('says when Discord refused the emoji chosen as unknown, so ⛔ stands in', async () => {
			__resetDownMarksForTests();
			const bridge = pairedBridge();
			updateBridgeSettings(bridge.id, { down: { reactions: true, notice: false, noticeGapMinutes: 10, emoji: '🫨' } });
			hub.reportState(bridge.id, hub.connect(bridge.id), { up: false, players: [] }, NOW);
			const react = vi.fn(async (emoji: string) => {
				if (emoji === '🫨') throw discordError(RESTJSONErrorCodes.UnknownEmoji, 400);
				return {};
			});
			markIfDown({ channelId: 'c1', react } as never, [getBridge(bridge.id)!], hub);
			await vi.waitFor(() => expect(react).toHaveBeenCalledTimes(2));

			const body = await settingsOf(settingsApp(), bridge.id);
			__resetDownMarksForTests();

			expect(body['markEmojiUnknown']).toBe(true);
			expect(body.settings['down']).toMatchObject({ emoji: '🫨' });
		});
	});

	describe('POST …/bridges/:bridgeId/settings (decision 0038, P7)', () => {
		it('saves the settings, trimmed, and answers them afresh', async () => {
			const bridge = pairedBridge();

			const response = await settingsApp().request(
				savePath(bridge.id),
				saveJson({ serverName: ' Creative ', prefix: '[DC]', colour: '#00FF00', defaultPicture: '' }, 'u2'),
			);

			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				id: bridge.id,
				settings: { serverName: 'Creative', prefix: '[DC]', colour: '#00ff00', defaultPicture: '' },
			});
			expect(getBridge(bridge.id)).toMatchObject({
				server_name: 'Creative',
				prefix: '[DC]',
				colour: '#00ff00',
				default_picture: null,
			});
		});

		it('turns off the kinds of post sent, ignoring any it doesn’t know, and tells a connected helper', async () => {
			const bridge = pairedBridge();
			const session = hub.connect(bridge.id);
			const poll = hub.poll(bridge.id, session);

			const response = await settingsApp().request(
				savePath(bridge.id),
				saveJson({ ...filled, hiddenPosts: ['me', 'deaths', 'fishing', 'advancements', 'named-deaths'] }),
			);

			expect(response.status).toBe(200);
			expect(getBridge(bridge.id)?.hidden_posts).toBe('deaths,named-deaths,advancements,me');
			expect(await poll).toMatchObject({
				messages: [{ kind: 'settings', hiddenPosts: ['deaths', 'named-deaths', 'advancements', 'me'] }],
			});
		});

		it('keeps the kinds turned off, and the down mark, as saved when a send has neither', async () => {
			const bridge = pairedBridge();
			const down = { reactions: false, notice: false, noticeGapMinutes: 60, emoji: '🛑' };
			updateBridgeSettings(bridge.id, { hiddenPosts: ['deaths'], down });

			const response = await settingsApp().request(savePath(bridge.id), saveJson());

			expect(response.status).toBe(200);
			expect(getBridge(bridge.id)).toMatchObject({
				server_name: 'Creative',
				hidden_posts: 'deaths',
				down_reactions: 0,
				down_notice: 0,
				down_notice_gap_minutes: 60,
				down_emoji: '🛑',
			});
		});

		it('saves the down mark sent (decision 0017)', async () => {
			const bridge = pairedBridge();

			const response = await settingsApp().request(
				savePath(bridge.id),
				saveJson({ ...filled, down: { reactions: false, notice: true, noticeGapMinutes: '45', emoji: '🚫' } }),
			);

			expect(response.status).toBe(200);
			expect(getBridge(bridge.id)).toMatchObject({
				down_reactions: 0,
				down_notice: 1,
				down_notice_gap_minutes: 45,
				down_emoji: '🚫',
			});
		});

		it('saves ⛔ for an empty emoji while reactions are off', async () => {
			const bridge = pairedBridge();

			await settingsApp().request(
				savePath(bridge.id),
				saveJson({ ...filled, down: { reactions: false, notice: true, noticeGapMinutes: '10', emoji: ' ' } }),
			);

			expect(getBridge(bridge.id)?.down_emoji).toBe('⛔');
		});

		it('names every field it refuses, and saves and sends nothing', async () => {
			const bridge = pairedBridge();
			const session = hub.connect(bridge.id);

			const response = await settingsApp().request(
				savePath(bridge.id),
				saveJson({
					serverName: 'Creative',
					prefix: '<b>',
					colour: 'pink',
					defaultPicture: 'skin',
					hiddenPosts: ['joins'],
					down: { reactions: true, notice: false, noticeGapMinutes: '0', emoji: '<b>x</b>' },
				}),
			);

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({
				error: 'refused',
				refused: ['prefix', 'colour', 'downNoticeGapMinutes', 'downEmoji'],
			});
			expect(getBridge(bridge.id)).toMatchObject({
				server_name: 'Survival',
				prefix: '[Discord]',
				hidden_posts: '',
				down_notice: 1,
				down_notice_gap_minutes: 10,
			});
			hub.close();
			expect(await hub.poll(bridge.id, session)).toEqual({ kind: 'messages', messages: [] });
		});

		it('refuses a field missing, or not text, as an empty one, and a default picture the helper wouldn’t take', async () => {
			const bridge = pairedBridge();

			const response = await settingsApp().request(
				savePath(bridge.id),
				saveJson({ serverName: 'Creative', prefix: 5, defaultPicture: 'https://example.com/a.png' }),
			);

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'refused', refused: ['prefix', 'colour', 'defaultPicture'] });
			expect(getBridge(bridge.id)?.server_name).toBe('Survival');
		});

		it('sends the new settings to a connected helper at once', async () => {
			const bridge = pairedBridge();
			const session = hub.connect(bridge.id);
			const poll = hub.poll(bridge.id, session);

			await settingsApp().request(savePath(bridge.id), saveJson());

			expect(await poll).toEqual({
				kind: 'messages',
				messages: [
					{
						kind: 'settings',
						serverName: 'Creative',
						prefix: '[DC]',
						colour: 'gold',
						defaultPicture: 'skin',
						pictures: [],
						hiddenPosts: [],
					},
				],
			});
		});

		// A helper backing off after a failed poll keeps its session for up to
		// LEASE_MS, and wouldn't connect again to get them.
		it('holds the settings for a connected helper that polls only after chat would have been dropped', async () => {
			let time = NOW;
			hub = new HelperHub(() => time);
			const bridge = pairedBridge();
			const session = hub.connect(bridge.id);

			await settingsApp().request(savePath(bridge.id), saveJson());
			time += LEASE_MS - 1000;

			expect(await hub.poll(bridge.id, session)).toMatchObject({
				kind: 'messages',
				messages: [{ kind: 'settings', serverName: 'Creative' }],
			});
		});

		it('logs settings saved but not queued when too many messages are waiting', async () => {
			const bridge = pairedBridge();
			for (let i = 0; i < MAX_HELD_MESSAGES; i++) hub.deliver(bridge.id, { kind: 'chat' });
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});

			const response = await settingsApp().request(savePath(bridge.id), saveJson());

			expect(response.status).toBe(200);
			expect(getBridge(bridge.id)?.server_name).toBe('Creative');
			expect(error).toHaveBeenCalledWith(
				expect.stringContaining(`bridge ${bridge.id}'s settings were saved but not queued`),
			);
		});

		it('asks Discord afresh before saving, so a member who lost the role is refused', async () => {
			const bridge = pairedBridge();
			const app = settingsApp();
			expect((await app.request(apiPath(bridge.id), { headers: signedIn('u2') })).status).toBe(200);

			members['u2'] = 'timed out';
			const response = await app.request(savePath(bridge.id), saveJson(filled, 'u2'));

			expect(response.status).toBe(404);
			expect(getBridge(bridge.id)?.server_name).toBe('Survival');
		});

		it('refuses a send from another site, one not sent as JSON, and a body far larger than the form', async () => {
			const bridge = pairedBridge();
			const app = settingsApp();

			const crossSite = await app.request(savePath(bridge.id), saveJson(filled, 'u1', 'https://evil.example'));
			const form = await app.request(savePath(bridge.id), save(filled));
			const large = await app.request(savePath(bridge.id), saveJson({ ...filled, serverName: 'x'.repeat(10_000) }));

			expect([crossSite.status, form.status, large.status]).toEqual([403, 415, 413]);
			expect(getBridge(bridge.id)?.server_name).toBe('Survival');
		});

		it("no longer takes the bot's own page's form, which /app's page replaces", async () => {
			const bridge = pairedBridge();

			const response = await settingsApp().request(playersPath(bridge.id), save(filled));

			expect(response.status).toBe(404);
			expect(getBridge(bridge.id)?.server_name).toBe('Survival');
		});
	});

	describe('GET …/bridges/:bridgeId/players (decision 0038, P8)', () => {
		const link = (bridgeId: string, name: string, userId: string, now = NOW) =>
			saveLink({ bridgeId, name, userId, uuid: `uuid-${name}`, now });

		it('gives none of either, the most pictures and how many generated pictures the helper has', async () => {
			const bridge = pairedBridge('g1', '<b>Survival</b>');

			expect(await playersOf(settingsApp(), bridge.id, 'u2')).toEqual({
				id: bridge.id,
				serverName: '<b>Survival</b>',
				pictures: [],
				maxPictures: MAX_PICTURES_PER_BRIDGE,
				generatedPictures: GENERATED_AVATARS,
				links: [],
			});
		});

		it("gives each player's picture by name, and each link with its member, named as Discord answers", async () => {
			const bridge = pairedBridge();
			setPlayerPicture(bridge.id, 'Steve', 'generated:3');
			setPlayerPicture(bridge.id, 'alex', 'skin');
			link(bridge.id, 'Steve', 'u2', Date.UTC(2026, 10, 25, 14, 30));
			link(bridge.id, 'alex', 'gone');
			const cached = { u2: { displayName: '<b>Stevie</b>', username: 'stevie_b' } };

			const { pictures, links } = await playersOf(settingsApp(cached), bridge.id);

			expect(pictures).toEqual([
				{ name: 'alex', picture: 'skin' },
				{ name: 'Steve', picture: 'generated:3' },
			]);
			expect(links).toEqual([
				{ name: 'alex', member: { left: true, username: null }, linkedAt: NOW },
				{
					name: 'Steve',
					member: { displayName: '<b>Stevie</b>', username: 'stevie_b' },
					linkedAt: Date.UTC(2026, 10, 25, 14, 30),
				},
			]);
		});

		it('gives the username of a member who left, asking Discord only about those who left', async () => {
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u2');
			link(bridge.id, 'alex', 'gone');
			const lookup = vi.fn<Usernames['lookup']>(async () => (userId) => (userId === 'gone' ? 'alex_gone' : undefined));

			const { links } = await playersOf(settingsApp({}, { usernames: { lookup } }), bridge.id);

			expect(links).toContainEqual({ name: 'alex', member: { left: true, username: 'alex_gone' }, linkedAt: NOW });
			expect(lookup).toHaveBeenCalledOnce();
			expect(lookup.mock.calls[0]![0]).toEqual(['gone']);
			expect(lookup.mock.calls[0]![1]).toBeLessThanOrEqual(LOOKUP_WAIT_MS);
		});

		it("gives a member Discord hasn't named yet as null, not as having left, and asks nothing by ID", async () => {
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u2');
			const memberNames: MemberNames = { lookup: async () => () => undefined };
			const lookup = vi.fn<Usernames['lookup']>(async () => () => undefined);

			const { links } = await playersOf(settingsApp({}, { memberNames, usernames: { lookup } }), bridge.id);

			expect(links).toEqual([{ name: 'Steve', member: null, linkedAt: NOW }]);
			expect(lookup).not.toHaveBeenCalled();
		});

		it('gives no user ID, webhook, token or key', async () => {
			const bridge = testBridge({ now: NOW });
			link(bridge.id, 'Steve', '123456789012345678');

			const text = JSON.stringify(await playersOf(settingsApp(), bridge.id));

			for (const secret of [
				'123456789012345678',
				'uuid-Steve',
				'wh-chat',
				'tok-chat',
				'wh-alerts',
				'tok-alerts',
				TEST_KEYS.request.toString('base64'),
			]) {
				expect(text).not.toContain(secret);
			}
		});

		it('answers 404 for an unknown bridge and for another server’s, though the user manages both', async () => {
			const theirs = pairedBridge('g2');
			const app = settingsApp();

			for (const bridgeId of ['nope', theirs.id]) {
				const response = await app.request(playersPath(bridgeId), { headers: signedIn() });
				expect(response.status).toBe(404);
				expect(await response.json()).toEqual({ error: 'not-found' });
			}
		});

		it("answers 404 to a member who isn't one of the server's admins", async () => {
			const bridge = pairedBridge();
			members['u3'] = false;
			setRoles('g1', { admin: [] });

			const response = await settingsApp().request(playersPath(bridge.id), { headers: signedIn('u2') });

			expect(response.status).toBe(404);
		});
	});

	describe('POST …/bridges/:bridgeId/pictures (decision 0038, P8)', () => {
		const picturesPath = (bridgeId: string, guildId = 'g1') => `${apiPath(bridgeId, guildId)}/pictures`;
		const pictures = (bridgeId: string) => getPlayerPictures(bridgeId).map(({ name, picture }) => ({ name, picture }));

		it('sets a picture, trimming the name, sends it to a connected helper, and answers the players afresh', async () => {
			const bridge = pairedBridge();
			const session = hub.connect(bridge.id);
			const poll = hub.poll(bridge.id, session);

			const response = await settingsApp().request(
				picturesPath(bridge.id),
				saveJson({ name: ' Steve ', picture: 'generated:9' }, 'u2'),
			);

			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({ pictures: [{ name: 'Steve', picture: 'generated:9' }] });
			expect(pictures(bridge.id)).toEqual([{ name: 'Steve', picture: 'generated:9' }]);
			expect(await poll).toEqual({
				kind: 'messages',
				messages: [
					{
						kind: 'settings',
						serverName: 'Survival',
						prefix: '[Discord]',
						colour: '#5865F2',
						defaultPicture: null,
						pictures: [{ name: 'Steve', picture: 'generated:9' }],
						hiddenPosts: [],
					},
				],
			});
		});

		it('changes a name’s picture whatever its case, and removes it with an empty picture, sending each', async () => {
			const bridge = pairedBridge();
			setPlayerPicture(bridge.id, 'Steve', 'skin');
			const session = hub.connect(bridge.id);
			const app = settingsApp();

			await app.request(picturesPath(bridge.id), saveJson({ name: 'STEVE', picture: 'none' }));
			expect(pictures(bridge.id)).toEqual([{ name: 'STEVE', picture: 'none' }]);
			await app.request(picturesPath(bridge.id), saveJson({ name: 'steve', picture: '' }));
			expect(pictures(bridge.id)).toEqual([]);

			expect(await hub.poll(bridge.id, session)).toMatchObject({
				messages: [
					{ kind: 'settings', pictures: [{ name: 'STEVE', picture: 'none' }] },
					{ kind: 'settings', pictures: [] },
				],
			});
		});

		it('answers every field refused, and saves and sends nothing', async () => {
			const bridge = pairedBridge();
			const session = hub.connect(bridge.id);
			const app = settingsApp();

			const both = await app.request(
				picturesPath(bridge.id),
				saveJson({ name: '<b>Steve</b>', picture: 'https://example.com/a.png' }),
			);
			const name = await app.request(picturesPath(bridge.id), saveJson({ name: 'Steve-2', picture: 'skin' }));
			const discord = await app.request(picturesPath(bridge.id), saveJson({ name: 'Steve', picture: 'discord' }));
			const tooMany = await app.request(picturesPath(bridge.id), saveJson({ name: 'Steve', picture: 'generated:10' }));

			expect([both.status, name.status, discord.status, tooMany.status]).toEqual([400, 400, 400, 400]);
			expect(await both.json()).toEqual({ error: 'refused', refused: ['name', 'picture'] });
			expect(await name.json()).toEqual({ error: 'refused', refused: ['name'] });
			expect(await discord.json()).toEqual({ error: 'refused', refused: ['picture'] });
			expect(await tooMany.json()).toEqual({ error: 'refused', refused: ['picture'] });
			expect(pictures(bridge.id)).toEqual([]);
			hub.close();
			expect(await hub.poll(bridge.id, session)).toEqual({ kind: 'messages', messages: [] });
		});

		// An empty picture removes one, so a body without it mustn't read as empty.
		it('refuses a picture left out, or not text, rather than removing the one saved', async () => {
			const bridge = pairedBridge();
			setPlayerPicture(bridge.id, 'Steve', 'skin');
			const app = settingsApp();

			const missing = await app.request(picturesPath(bridge.id), saveJson({ name: 'Steve' }));
			const number = await app.request(picturesPath(bridge.id), saveJson({ name: 'Steve', picture: 3 }));
			const neither = await app.request(picturesPath(bridge.id), saveJson({}));

			expect(await missing.json()).toEqual({ error: 'refused', refused: ['picture'] });
			expect(await number.json()).toEqual({ error: 'refused', refused: ['picture'] });
			expect(await neither.json()).toEqual({ error: 'refused', refused: ['name', 'picture'] });
			expect(pictures(bridge.id)).toEqual([{ name: 'Steve', picture: 'skin' }]);
		});

		it('refuses a new name once the bridge has the most, but still changes one it has', async () => {
			const bridge = pairedBridge();
			for (let i = 0; i < MAX_PICTURES_PER_BRIDGE; i++) setPlayerPicture(bridge.id, `player${i}`, 'skin');
			const app = settingsApp();

			const refused = await app.request(picturesPath(bridge.id), saveJson({ name: 'Steve', picture: 'skin' }));
			const changed = await app.request(picturesPath(bridge.id), saveJson({ name: 'player0', picture: 'none' }));

			expect(refused.status).toBe(400);
			expect(await refused.json()).toEqual({ error: 'refused', refused: ['limit'] });
			expect(changed.status).toBe(200);
			expect(getPlayerPictures(bridge.id)).toHaveLength(MAX_PICTURES_PER_BRIDGE);
			expect(getPlayerPictures(bridge.id).find((p) => p.name_key === 'player0')?.picture).toBe('none');
		});

		it('answers 404 for an unknown bridge and for another server’s, though the user manages both', async () => {
			const theirs = pairedBridge('g2');
			const app = settingsApp();

			for (const path of [picturesPath('nope'), picturesPath(theirs.id)]) {
				expect((await app.request(path, saveJson({ name: 'Steve', picture: 'skin' }))).status).toBe(404);
			}
			expect(pictures(theirs.id)).toEqual([]);
		});

		// The body arrives before the fresh check; a bridge removed while it's
		// read must not get a picture row that nothing would delete.
		it('saves and sends nothing for a bridge removed while the body was being read', async () => {
			const bridge = pairedBridge();
			const session = hub.connect(bridge.id);
			const json = new TextEncoder().encode(JSON.stringify({ name: 'Steve', picture: 'skin' }));
			const body = new ReadableStream<Uint8Array>(
				{
					pull(controller) {
						deleteBridge(bridge.id);
						controller.enqueue(json);
						controller.close();
					},
					// Not before it's read: by default a stream pulls once as it's made.
				},
				{ highWaterMark: 0 },
			);

			const response = await settingsApp().request(picturesPath(bridge.id), {
				method: 'POST',
				headers: {
					...signedIn(),
					origin: auth.origin,
					'content-type': 'application/json',
					// As a browser sends it: without it, bodyLimit reads the body before the route.
					'content-length': String(json.length),
				},
				body,
				duplex: 'half',
			} as RequestInit);

			expect(response.status).toBe(404);
			expect(getPlayerPictures(bridge.id)).toEqual([]);
			hub.close();
			expect(await hub.poll(bridge.id, session)).toEqual({ kind: 'messages', messages: [] });
		});

		it('asks Discord afresh before saving, so a member who lost the role is refused', async () => {
			const bridge = pairedBridge();
			members['u2'] = 'timed out';

			const response = await settingsApp().request(
				picturesPath(bridge.id),
				saveJson({ name: 'Steve', picture: 'skin' }, 'u2'),
			);

			expect(response.status).toBe(404);
			expect(pictures(bridge.id)).toEqual([]);
		});

		it('refuses a request from another site, one not in JSON, and a body far larger than it needs', async () => {
			const bridge = pairedBridge();
			const app = settingsApp();

			const crossSite = await app.request(
				picturesPath(bridge.id),
				saveJson({ name: 'Steve', picture: 'skin' }, 'u1', 'https://evil.example'),
			);
			const form = await app.request(picturesPath(bridge.id), save({ name: 'Steve', picture: 'skin' }));
			const large = await app.request(picturesPath(bridge.id), saveJson({ name: 'x'.repeat(2000), picture: 'skin' }));

			expect([crossSite.status, form.status, large.status]).toEqual([403, 415, 413]);
			expect(pictures(bridge.id)).toEqual([]);
		});
	});

	describe('POST …/bridges/:bridgeId/links/remove (decision 0038, P8)', () => {
		const removePath = (bridgeId: string, guildId = 'g1') => `${apiPath(bridgeId, guildId)}/links/remove`;
		const linked = (bridgeId: string) => getBridgeLinks(bridgeId).map(({ name, user_id }) => ({ name, user_id }));
		const link = (bridgeId: string, name: string, userId: string, now = NOW) =>
			saveLink({ bridgeId, name, userId, uuid: `uuid-${name}`, now });

		it('removes one link whatever the name’s case, keeping the rest, and answers the players afresh', async () => {
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', '111');
			link(bridge.id, 'alex', '222');
			const app = settingsApp();

			const response = await app.request(removePath(bridge.id), saveJson({ name: 'STEVE' }, 'u2'));
			const again = await app.request(removePath(bridge.id), saveJson({ name: 'STEVE' }, 'u2'));

			expect([response.status, again.status]).toEqual([200, 200]);
			expect(await response.json()).toMatchObject({ links: [{ name: 'alex', member: { left: true } }] });
			expect(linked(bridge.id)).toEqual([{ name: 'alex', user_id: '222' }]);
		});

		it("tells the bridge's helper once, so the player's chat stops showing the member's picture", async () => {
			const bridge = pairedBridge();
			const other = pairedBridge('g1', 'Creative');
			link(bridge.id, 'Steve', '111');
			const app = settingsApp();

			await app.request(removePath(bridge.id), saveJson({ name: 'STEVE' }, 'u2'));
			await app.request(removePath(bridge.id), saveJson({ name: 'STEVE' }, 'u2'));
			await app.request(removePath(other.id), saveJson({ name: 'Steve' }, 'u2'));

			const hangUp = new AbortController();
			const poll = (bridgeId: string) => hub.poll(bridgeId, hub.connect(bridgeId), hangUp.signal);
			const [told, untold] = [poll(bridge.id), poll(other.id)];
			hangUp.abort();
			expect(await told).toEqual({ kind: 'messages', messages: [{ kind: 'link-changed', name: 'STEVE' }] });
			expect(await untold).toEqual({ kind: 'messages', messages: [] });
		});

		it('changes nothing for a name not linked, a body without one, or the same name on another bridge', async () => {
			const bridge = pairedBridge();
			const other = pairedBridge('g1', 'Creative');
			link(bridge.id, 'Steve', '111');
			link(other.id, 'Steve', '222');
			link(other.id, 'alex', '333');
			const app = settingsApp();

			const unknown = await app.request(removePath(bridge.id), saveJson({ name: 'Nobody' }));
			const empty = await app.request(removePath(bridge.id), saveJson({}));
			const removed = await app.request(removePath(bridge.id), saveJson({ name: 'Steve' }));

			expect([unknown.status, empty.status, removed.status]).toEqual([200, 200, 200]);
			expect(linked(bridge.id)).toEqual([]);
			expect(linked(other.id)).toEqual([
				{ name: 'alex', user_id: '333' },
				{ name: 'Steve', user_id: '222' },
			]);
		});

		it('answers 404 for an unknown bridge and for another server’s, though the user manages both', async () => {
			const theirs = pairedBridge('g2');
			link(theirs.id, 'Steve', '111');
			const app = settingsApp();

			for (const path of [removePath('nope'), removePath(theirs.id)]) {
				expect((await app.request(path, saveJson({ name: 'Steve' }))).status).toBe(404);
			}
			expect(linked(theirs.id)).toEqual([{ name: 'Steve', user_id: '111' }]);
		});

		it('asks Discord afresh before removing, so a member who lost the role is refused', async () => {
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', '111');
			members['u2'] = 'timed out';

			const response = await settingsApp().request(removePath(bridge.id), saveJson({ name: 'Steve' }, 'u2'));

			expect(response.status).toBe(404);
			expect(linked(bridge.id)).toEqual([{ name: 'Steve', user_id: '111' }]);
		});

		it('refuses a request from another site, one not in JSON, and a body far larger than it needs', async () => {
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', '111');
			const app = settingsApp();

			const crossSite = await app.request(
				removePath(bridge.id),
				saveJson({ name: 'Steve' }, 'u1', 'https://evil.example'),
			);
			const form = await app.request(removePath(bridge.id), save({ name: 'Steve' }));
			const large = await app.request(removePath(bridge.id), saveJson({ name: 'Steve', pad: 'x'.repeat(2000) }));

			expect([crossSite.status, form.status, large.status]).toEqual([403, 415, 413]);
			expect(linked(bridge.id)).toEqual([{ name: 'Steve', user_id: '111' }]);
		});
	});

	it("leaves no page of the bot's at the bridge's old address, nor its forms' routes", async () => {
		const bridge = pairedBridge();
		const app = settingsApp();
		const old = `/servers/g1/minecraft/bridges/${bridge.id}`;

		const page = await app.request(old, { headers: signedIn() });
		const picture = await app.request(`${old}/pictures`, save({ name: 'Steve', picture: 'skin' }));
		const unlink = await app.request(`${old}/links/remove`, save({ name: 'Steve' }));

		expect([page.status, picture.status, unlink.status]).toEqual([404, 404, 404]);
	});
});
