import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	LINK_CODES_PER_WINDOW,
	LINK_CODE_WINDOW_MS,
	createApp,
	createLinkCodeRequests,
} from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { HelperHub } from '../../src/minecraft/helperHub.ts';
import { LinkCodes } from '../../src/minecraft/linking.ts';
import { readFileSync } from 'node:fs';
import {
	getBridgeLinks,
	getLink,
	saveLink,
	setPlayerPicture,
	updateBridgeSettings,
} from '../../src/minecraft/storage.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { testBridge } from '../minecraft/testBridge.ts';
import { hashName } from '../../src/minecraft/bridge/avatars.ts';

// My Minecraft accounts: any member's page for their own links (decision
// 0007), the third access level decision 0013 foresaw.
const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;
let time = NOW;

// u1 and u2 are plain members of g1 (no Manage Server, not the owner); u3 is in g2 only.
const members: Record<string, boolean | 'timed out'> = {};

beforeEach(() => {
	__resetForTests();
	time = NOW;
	for (const key of Object.keys(members)) delete members[key];
	Object.assign(members, { u1: false, u2: false });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function signedIn(userId = 'u1'): { Cookie: string } {
	return { Cookie: `__Host-session=${startSession({ id: userId, username: 'Alex' }, NOW).token}` };
}

function setup(ownerId?: string) {
	const linkCodes = new LinkCodes(() => time);
	const hub = new HelperHub(() => time);
	const app = createApp({
		auth,
		client: fakeClient([
			fakeGuild('g1', 'Shrimp Hall', members, {}, ownerId ? { ownerId } : {}),
			fakeGuild('g2', 'Other Place', { u3: false }),
		]),
		now: () => time,
		linkCodes,
		helpers: hub,
	});
	return { app, linkCodes, hub };
}

/** What the bridge's helper would get at its next poll: taken at once, nothing held. */
async function queued(hub: HelperHub, bridgeId: string): Promise<unknown[]> {
	const hangUp = new AbortController();
	const poll = hub.poll(bridgeId, hub.connect(bridgeId), hangUp.signal);
	hangUp.abort();
	const result = await poll;
	return result.kind === 'messages' ? result.messages : [];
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

const link = (bridgeId: string, name: string, userId: string, now = NOW) =>
	saveLink({ bridgeId, name, userId, uuid: `uuid-${name}`, now });
const linked = (bridgeId: string) => getBridgeLinks(bridgeId).map(({ name, user_id }) => ({ name, user_id }));

const API = '/api/servers/g1/minecraft/accounts';
const send = (body: unknown, userId = 'u1', origin = auth.origin) => ({
	method: 'POST',
	headers: { ...signedIn(userId), origin, 'content-type': 'application/json' },
	body: JSON.stringify(body),
});

interface Accounts {
	bridges: { id: string; serverName: string }[];
	links: {
		bridgeId: string;
		serverName: string;
		name: string;
		linkedAt: number;
		picture: string;
		serverPicture: string | null;
		previews: { skin: string; generated: string; server: string | null };
	}[];
	discordPicture: string;
}

async function accounts(app: ReturnType<typeof setup>['app'], userId = 'u1'): Promise<Accounts> {
	const response = await app.request(API, { headers: signedIn(userId) });
	expect(response.status).toBe(200);
	return (await response.json()) as Accounts;
}

describe('My Minecraft accounts (decision 0038, P4)', () => {
	it("gives only the member's own links on this server's bridges, each with its server, and the bridges to link on", async () => {
		const survival = pairedBridge('g1', '<b>Survival</b>');
		const creative = pairedBridge('g1', 'Creative');
		const elsewhere = pairedBridge('g2', 'Elsewhere');
		link(survival.id, 'Steve', 'u1', Date.UTC(2026, 10, 25));
		link(creative.id, 'Alt_1', 'u1');
		link(survival.id, 'Alex', 'u2');
		link(elsewhere.id, 'Other', 'u1');

		// Both paired at NOW, so in no set order.
		const { bridges, links } = await accounts(setup().app);
		expect(bridges).toHaveLength(2);
		expect(bridges).toEqual(
			expect.arrayContaining([
				{ id: survival.id, serverName: '<b>Survival</b>' },
				{ id: creative.id, serverName: 'Creative' },
			]),
		);
		expect(links).toHaveLength(2);
		expect(links).toEqual(
			expect.arrayContaining([
				{
					bridgeId: survival.id,
					serverName: '<b>Survival</b>',
					name: 'Steve',
					linkedAt: Date.UTC(2026, 10, 25),
					picture: 'default',
					serverPicture: null,
					previews: expect.any(Object),
				},
				{
					bridgeId: creative.id,
					serverName: 'Creative',
					name: 'Alt_1',
					linkedAt: NOW,
					picture: 'default',
					serverPicture: null,
					previews: expect.any(Object),
				},
			]),
		);
	});

	it("gives a link's UUID only inside its skin preview's address, and none of a bridge's keys and webhooks", async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve', 'u1');

		const answer = await accounts(setup().app);
		const { skin, ...others } = answer.links[0]!.previews;

		expect(skin).toBe('https://mc-heads.net/avatar/uuid-Steve/128');
		expect(JSON.stringify({ ...answer, links: [{ ...answer.links[0], previews: others }] })).not.toContain(
			'uuid-Steve',
		);
		expect(JSON.stringify(answer)).not.toMatch(/key|secret|token|webhook|901|902/i);
	});

	it('gives no bridges and no links on a server with none', async () => {
		expect(await accounts(setup().app)).toEqual({
			bridges: [],
			links: [],
			discordPicture: 'https://cdn.discordapp.com/avatars/u1/a.webp?size=128',
		});
	});

	it("says what the server's choice gives: its picture for the player, else its default, else the helper's config", async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve', 'u1');
		const { app } = setup();
		const server = async () => {
			const [first] = (await accounts(app)).links;
			return [first?.serverPicture, first?.previews.server];
		};

		expect(await server()).toEqual([null, null]);
		updateBridgeSettings(bridge.id, { defaultPicture: 'none' });
		expect(await server()).toEqual(['none', null]);
		updateBridgeSettings(bridge.id, { defaultPicture: 'skin' });
		expect(await server()).toEqual(['skin', 'https://mc-heads.net/avatar/uuid-Steve/128']);
		updateBridgeSettings(bridge.id, { defaultPicture: 'generated' });
		expect(await server()).toEqual(['generated', `/pictures/generated/${hashName('Steve')}.png`]);
		setPlayerPicture(bridge.id, 'STEVE', 'generated:7');
		expect(await server()).toEqual(['generated:7', '/pictures/generated/7.png']);
	});

	it("previews each choice as the helper would post it: the member's picture here, the name's generated one, the skin by UUID", async () => {
		// A real Mojang UUID's form, so the skin preview is by UUID as the helper's would be.
		const bridge = pairedBridge();
		saveLink({
			bridgeId: bridge.id,
			name: 'Steve',
			userId: 'u1',
			uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5',
			now: NOW,
		});

		const answer = await accounts(setup().app);

		expect(answer.discordPicture).toBe('https://cdn.discordapp.com/avatars/u1/a.webp?size=128');
		expect(answer.links[0]?.previews).toEqual({
			skin: 'https://mc-heads.net/avatar/069a79f444e94726a5befca90e38aaf5/128',
			generated: `/pictures/generated/${hashName('Steve')}.png`,
			server: null,
		});
	});

	describe('getting a code', () => {
		it("gives a code for the name on that bridge, the member's own, in the answer alone", async () => {
			const { app, linkCodes } = setup();
			const bridge = pairedBridge();

			const response = await app.request(`${API}/code`, send({ bridge: bridge.id, name: ' Steve ' }));
			const answer = (await response.json()) as { code: string };

			expect(response.status).toBe(200);
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(answer).toEqual({
				code: expect.stringMatching(/^\d{6}$/),
				player: 'Steve',
				serverName: 'Survival',
				minutes: 10,
			});
			expect(linkCodes.check(bridge.id, 'steve', answer.code, false)).toEqual({ kind: 'right', userId: 'u1' });
			// Nothing of it is kept for the page to show again.
			expect(JSON.stringify(await accounts(app))).not.toContain(answer.code);
		});

		it('refuses a name Minecraft wouldn’t allow, or a bridge of another server, giving no code', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const elsewhere = pairedBridge('g2');

			const badName = await app.request(`${API}/code`, send({ bridge: bridge.id, name: 'Steve Two' }));
			const otherBridge = await app.request(`${API}/code`, send({ bridge: elsewhere.id, name: 'Steve' }));
			const noBridge = await app.request(`${API}/code`, send({ name: 'Steve' }));
			const noName = await app.request(`${API}/code`, send({ bridge: bridge.id, name: 7 }));

			expect(badName.status).toBe(400);
			expect(await badName.json()).toEqual({ error: 'name' });
			expect(otherBridge.status).toBe(400);
			expect(await otherBridge.json()).toEqual({ error: 'bridge' });
			expect(await noBridge.json()).toEqual({ error: 'bridge' });
			expect(await noName.json()).toEqual({ error: 'name' });
		});

		it(`gives one account at most ${LINK_CODES_PER_WINDOW} codes per ${LINK_CODE_WINDOW_MS / 60_000} minutes, across servers`, async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			for (let i = 0; i < LINK_CODES_PER_WINDOW; i++) {
				const ok = await app.request(`${API}/code`, send({ bridge: bridge.id, name: `Steve${i}` }));
				expect(ok.status).toBe(200);
			}

			const limited = await app.request(`${API}/code`, send({ bridge: bridge.id, name: 'Steve' }));
			const someoneElse = await app.request(`${API}/code`, send({ bridge: bridge.id, name: 'Alex' }, 'u2'));

			expect(limited.status).toBe(429);
			expect(limited.headers.get('retry-after')).toBe(String(LINK_CODE_WINDOW_MS / 1000));
			expect(await limited.json()).toEqual({ error: 'too-many-codes' });
			expect(someoneElse.status).toBe(200);
			time += LINK_CODE_WINDOW_MS;
			expect((await app.request(`${API}/code`, send({ bridge: bridge.id, name: 'Steve' }))).status).toBe(200);
		});

		it('counts codes against the limit it is given, which /minecraft link shares', async () => {
			const linkCodeRequests = createLinkCodeRequests(() => time);
			const app = createApp({
				auth,
				client: fakeClient([fakeGuild('g1', 'Shrimp Hall', members)]),
				now: () => time,
				linkCodeRequests,
			});
			const bridge = pairedBridge();
			for (let i = 0; i < LINK_CODES_PER_WINDOW; i++) expect(linkCodeRequests.take('u1')).toBe(0);

			const limited = await app.request(`${API}/code`, send({ bridge: bridge.id, name: 'Steve' }));

			expect(limited.status).toBe(429);
		});

		it('asks Discord afresh, so a member who left within the last 30 s gets no code', async () => {
			const { app, linkCodes } = setup();
			const bridge = pairedBridge();
			await accounts(app);
			delete members['u1'];

			const response = await app.request(`${API}/code`, send({ bridge: bridge.id, name: 'Steve' }));

			expect(response.status).toBe(404);
			expect(linkCodes.check(bridge.id, 'Steve', '000000', false)).toEqual({ kind: 'none' });
		});

		it('refuses a request from another site, and one not sent as JSON', async () => {
			const { app } = setup();
			const bridge = pairedBridge();

			const otherSite = await app.request(
				`${API}/code`,
				send({ bridge: bridge.id, name: 'Steve' }, 'u1', 'https://evil.example'),
			);
			const form = await app.request(`${API}/code`, {
				method: 'POST',
				headers: { ...signedIn(), origin: auth.origin, 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({ bridge: bridge.id, name: 'Steve' }).toString(),
			});

			expect(otherSite.status).toBe(403);
			expect(form.status).toBe(415);
		});
	});

	describe('unlinking', () => {
		it("removes the member's own link whatever the name's case, answering the page afresh", async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');
			link(bridge.id, 'Alt_1', 'u1');

			const response = await app.request(`${API}/unlink`, send({ bridge: bridge.id, name: 'STEVE' }));
			const again = await app.request(`${API}/unlink`, send({ bridge: bridge.id, name: 'STEVE' }));

			expect(response.status).toBe(200);
			expect(((await response.json()) as Accounts).links.map((link) => link.name)).toEqual(['Alt_1']);
			expect(again.status).toBe(200);
			expect(linked(bridge.id)).toEqual([{ name: 'Alt_1', user_id: 'u1' }]);
		});

		it("tells the bridge's helper once, so the player's chat stops showing the member's picture", async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');

			await app.request(`${API}/unlink`, send({ bridge: bridge.id, name: 'Steve' }));
			// Unlinking twice finds nothing, so it isn't told twice.
			await app.request(`${API}/unlink`, send({ bridge: bridge.id, name: 'Steve' }));

			expect(await queued(hub, bridge.id)).toEqual([{ kind: 'link-changed', name: 'Steve' }]);
		});

		it("leaves someone else's link, and a bridge of another server, alone", async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			const elsewhere = pairedBridge('g2');
			link(bridge.id, 'Alex', 'u2');
			link(elsewhere.id, 'Steve', 'u1');

			await app.request(`${API}/unlink`, send({ bridge: bridge.id, name: 'Alex' }));
			await app.request(`${API}/unlink`, send({ bridge: elsewhere.id, name: 'Steve' }));

			expect(linked(bridge.id)).toEqual([{ name: 'Alex', user_id: 'u2' }]);
			expect(linked(elsewhere.id)).toEqual([{ name: 'Steve', user_id: 'u1' }]);
			expect(await queued(hub, bridge.id)).toEqual([]);
			expect(await queued(hub, elsewhere.id)).toEqual([]);
		});

		it('asks Discord afresh, so a member who left keeps nothing to change', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');
			await accounts(app);
			delete members['u1'];

			const response = await app.request(`${API}/unlink`, send({ bridge: bridge.id, name: 'Steve' }));

			expect(response.status).toBe(404);
			expect(linked(bridge.id)).toEqual([{ name: 'Steve', user_id: 'u1' }]);
		});
	});

	// Decision 0014: it's about the member themselves, so timeout, which keeps
	// them from managing anything, doesn't keep them from it.
	it('lets a member in timeout see their accounts and get a code', async () => {
		members['u1'] = 'timed out';
		const { app } = setup();
		const bridge = pairedBridge();

		await accounts(app);
		const code = await app.request(`${API}/code`, send({ bridge: bridge.id, name: 'Steve' }));

		expect(code.status).toBe(200);
	});

	it('answers 404 in JSON to someone not in the server, and 401 signed out', async () => {
		pairedBridge();
		const { app } = setup();

		const outsider = await app.request(API, { headers: signedIn('u3') });
		const signedOut = await app.request(API);

		expect(outsider.status).toBe(404);
		expect(outsider.headers.get('content-type')).toContain('application/json');
		expect(signedOut.status).toBe(401);
	});

	it("serves no page of its own any more: that is /app's", async () => {
		pairedBridge();

		expect((await setup().app.request('/servers/g1/minecraft/accounts', { headers: signedIn() })).status).toBe(404);
	});

	describe('choosing a picture', () => {
		const picture = (bridgeId: string) => getLink(bridgeId, 'Steve')?.picture;

		it("saves the member's choice for their own link, whatever the name's case, answering the page afresh", async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');

			const response = await app.request(`${API}/picture`, send({ bridge: bridge.id, name: 'steve', picture: 'skin' }));

			expect(response.status).toBe(200);
			expect(((await response.json()) as Accounts).links[0]?.picture).toBe('skin');
			expect(picture(bridge.id)).toBe('skin');
		});

		it("tells the bridge's helper each saved choice, so it applies while they're on", async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');

			await app.request(`${API}/picture`, send({ bridge: bridge.id, name: 'Steve', picture: 'skin' }));

			expect(await queued(hub, bridge.id)).toEqual([{ kind: 'link-changed', name: 'Steve' }]);
		});

		it('tells the helper nothing of a choice refused', async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u2');

			await app.request(`${API}/picture`, send({ bridge: bridge.id, name: 'Steve', picture: 'skin' }));
			await app.request(`${API}/picture`, send({ bridge: bridge.id, name: 'Steve', picture: 'none' }));

			expect(await queued(hub, bridge.id)).toEqual([]);
		});

		it("refuses a picture not offered, someone else's link, and another server's bridge, changing nothing", async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const elsewhere = pairedBridge('g2');
			link(bridge.id, 'Steve', 'u2');
			link(elsewhere.id, 'Steve', 'u1');
			link(pairedBridge('g1', 'Creative').id, 'Steve', 'u1');

			const notOffered = await app.request(
				`${API}/picture`,
				send({ bridge: bridge.id, name: 'Steve', picture: 'https://example.com/a.png' }),
			);
			const theirs = await app.request(`${API}/picture`, send({ bridge: bridge.id, name: 'Steve', picture: 'skin' }));
			const otherServer = await app.request(
				`${API}/picture`,
				send({ bridge: elsewhere.id, name: 'Steve', picture: 'skin' }),
			);

			expect(notOffered.status).toBe(400);
			expect(await notOffered.json()).toEqual({ error: 'picture' });
			expect(theirs.status).toBe(400);
			expect(await theirs.json()).toEqual({ error: 'link' });
			expect(otherServer.status).toBe(400);
			expect(picture(bridge.id)).toBe('default');
			expect(picture(elsewhere.id)).toBe('default');
		});

		it('asks Discord afresh, so a member who left changes nothing', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');
			await accounts(app);
			delete members['u1'];

			const response = await app.request(`${API}/picture`, send({ bridge: bridge.id, name: 'Steve', picture: 'skin' }));

			expect(response.status).toBe(404);
			expect(picture(bridge.id)).toBe('default');
		});

		it("allows no images on the bot's own pages", async () => {
			members['u1'] = true;
			const response = await setup().app.request('/servers/g1/minecraft', { headers: signedIn() });

			expect(response.headers.get('content-security-policy')).toContain("img-src 'none';");
		});
	});

	describe('the generated pictures', () => {
		it('serves each bundled picture to anyone, cacheable, as the helper posts the same files', async () => {
			const { app } = setup();

			const response = await app.request('/pictures/generated/3.png');

			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toBe('image/png');
			expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
			expect(Buffer.from(await response.arrayBuffer())).toEqual(
				readFileSync(new URL('../../assets/mcbridge-avatars/3.png', import.meta.url)),
			);
		});

		it('answers 404 for anything else', async () => {
			const { app } = setup();

			for (const file of ['10.png', '3', '3.png.png', '..%2F..%2Fbot.db', '-1.png']) {
				expect((await app.request(`/pictures/generated/${file}`)).status).toBe(404);
			}
		});
	});

	describe('tabs', () => {
		const TABS = '<nav aria-label="Minecraft">';

		it("shows a manager the Minecraft page's tabs, linking My Minecraft accounts in /app", async () => {
			pairedBridge();
			const { app } = setup('u1');

			const manage = await (await app.request('/servers/g1/minecraft', { headers: signedIn() })).text();

			expect(manage).toContain(TABS);
			expect(manage).toContain('<li><strong aria-current="page">Minecraft servers</strong></li>');
			expect(manage).toContain('<li><a href="/app/servers/g1/minecraft/accounts">My Minecraft accounts</a></li>');
		});
	});

	describe('in the server list', () => {
		const listed = async () =>
			(
				(await (await setup().app.request('/api/servers', { headers: signedIn() })).json()) as {
					servers: { id: string; pages: Record<string, boolean> }[];
				}
			).servers;

		it('lists a server with a Minecraft server to a plain member, with only their accounts', async () => {
			pairedBridge();

			const servers = await listed();

			expect(servers.map((server) => server.id)).toEqual(['g1']);
			expect(Object.entries(servers[0]!.pages).filter(([, open]) => open)).toEqual([['minecraftAccounts', true]]);
		});

		it('leaves out a server without one, where a plain member has nothing to do', async () => {
			expect(await listed()).toEqual([]);
		});

		it('adds their accounts beside the pages of a member who manages the server', async () => {
			members['u1'] = true;
			pairedBridge();

			const [server] = await listed();

			expect(server?.pages).toMatchObject({ reminders: true, minecraft: true, minecraftAccounts: true });
		});
	});
});
