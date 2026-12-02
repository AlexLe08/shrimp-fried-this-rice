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
import { hashName } from '../../src/minecraft/bridge/avatars.ts';
import {
	createBridge,
	getBridgeLinks,
	getLink,
	saveLink,
	setPlayerPicture,
	updateBridgeSettings,
} from '../../src/minecraft/storage.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';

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
	return createBridge({
		guildId,
		chat: { channelId: 'c1', webhookId: '901', token: 'tok-chat' },
		alerts: { channelId: 'c2', webhookId: '902', token: 'tok-alerts' },
		keys: { request: Buffer.alloc(32, 1), response: Buffer.alloc(32, 2) },
		serverName,
		now: NOW,
	});
}

const link = (bridgeId: string, name: string, userId: string, now = NOW) =>
	saveLink({ bridgeId, name, userId, uuid: `uuid-${name}`, now });
const linked = (bridgeId: string) => getBridgeLinks(bridgeId).map(({ name, user_id }) => ({ name, user_id }));

const PAGE = '/servers/g1/minecraft/accounts';
const post = (fields: Record<string, string>, userId = 'u1', origin = auth.origin) => ({
	method: 'POST',
	headers: { ...signedIn(userId), origin, 'content-type': 'application/x-www-form-urlencoded' },
	body: new URLSearchParams(fields).toString(),
});
/** Where a redirect sends the member, as their browser would follow it. */
const follow = (app: ReturnType<typeof setup>['app'], response: Response, userId = 'u1') =>
	app.request(response.headers.get('location')!, { headers: signedIn(userId) });

describe('My Minecraft accounts', () => {
	it("lists only the member's own links on this server's bridges, each with its server and a button to unlink", async () => {
		const survival = pairedBridge('g1', '<b>Survival</b>');
		const creative = pairedBridge('g1', 'Creative');
		const elsewhere = pairedBridge('g2', 'Elsewhere');
		link(survival.id, 'Steve', 'u1', Date.UTC(2026, 10, 25));
		link(creative.id, 'Alt_1', 'u1');
		link(survival.id, 'Alex', 'u2');
		link(elsewhere.id, 'Other', 'u1');

		const response = await setup().app.request(PAGE, { headers: signedIn() });
		const text = await response.text();

		expect(response.status).toBe(200);
		expect(text).toContain('<h1>Shrimp Hall: My Minecraft accounts</h1>');
		expect(text).toMatch(
			/<td>Steve<\/td>\s*<td>&lt;b&gt;Survival&lt;\/b&gt;<\/td>\s*<td><time datetime="2026-11-25T00:00:00.000Z"/,
		);
		expect(text).toMatch(/<td>Alt_1<\/td>\s*<td>Creative<\/td>/);
		expect(text).toContain(`<input type="hidden" name="bridge" value="${survival.id}" />`);
		expect(text).toContain(`<form method="post" action="${PAGE}/unlink">`);
		expect(text).not.toContain('Alex');
		expect(text).not.toContain('Other');
		expect(text).not.toContain('<b>Survival');
	});

	it('offers a choice of Minecraft server only when there are several', async () => {
		const { app } = setup();

		const none = await (await app.request(PAGE, { headers: signedIn() })).text();
		expect(none).toContain("You haven't linked a Minecraft account here yet.");
		expect(none).toContain('This server has no Minecraft servers paired with the bot.');
		expect(none).not.toContain(`action="${PAGE}/code"`);

		const survival = pairedBridge();
		const one = await (await app.request(PAGE, { headers: signedIn() })).text();
		expect(one).toContain('On <strong>Survival</strong>');
		expect(one).toContain(`<input type="hidden" name="bridge" value="${survival.id}" />`);
		expect(one).not.toContain('<select');

		pairedBridge('g1', 'Creative');
		const two = await (await app.request(PAGE, { headers: signedIn() })).text();
		expect(two).toContain('<select name="bridge">');
		expect(two).toContain('Creative');
	});

	describe('getting a code', () => {
		it("gives a code for the name on that bridge, the member's own, shown once on the page", async () => {
			const { app, linkCodes } = setup();
			const bridge = pairedBridge();

			const response = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: ' Steve ' }));
			const page = await follow(app, response);
			const text = await page.text();

			expect(response.status).toBe(303);
			expect(response.headers.get('location')).toMatch(new RegExp(`^${PAGE}\\?code=[\\w-]{24}$`));
			expect(page.status).toBe(200);
			const code = /<code>!link (\d{6})<\/code>/.exec(text)?.[1];
			expect(code).toBeDefined();
			expect(text).toMatch(/in chat on <strong>Survival<\/strong>, logged in\s+as Steve, within 10 minutes/);
			expect(linkCodes.check(bridge.id, 'steve', code!, false)).toEqual({ kind: 'right', userId: 'u1' });
		});

		it('refuses a name Minecraft wouldn’t allow, or a bridge of another server, giving no code', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const elsewhere = pairedBridge('g2');

			const badName = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve Two' }));
			const otherBridge = await app.request(`${PAGE}/code`, post({ bridge: elsewhere.id, name: 'Steve' }));
			const noBridge = await app.request(`${PAGE}/code`, post({ name: 'Steve' }));

			expect(badName.status).toBe(400);
			const badText = await badName.text();
			expect(badText).toContain('A Minecraft name is 1 to 16 letters');
			expect(badText).toContain('value="Steve Two"');
			expect(badText).not.toContain('!link');
			expect(otherBridge.status).toBe(400);
			expect(await otherBridge.text()).toContain('Pick one of the Minecraft servers listed.');
			expect(noBridge.status).toBe(400);
		});

		it(`gives one account at most ${LINK_CODES_PER_WINDOW} codes per ${LINK_CODE_WINDOW_MS / 60_000} minutes, across servers`, async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			for (let i = 0; i < LINK_CODES_PER_WINDOW; i++) {
				const ok = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: `Steve${i}` }));
				expect(ok.status).toBe(303);
			}

			const limited = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }));
			const someoneElse = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Alex' }, 'u2'));

			expect(limited.status).toBe(429);
			expect(limited.headers.get('retry-after')).toBe(String(LINK_CODE_WINDOW_MS / 1000));
			const text = await limited.text();
			expect(text).toContain('Wait a few minutes, then try again.');
			expect(text).not.toContain('!link');
			expect(someoneElse.status).toBe(303);
			time += LINK_CODE_WINDOW_MS;
			expect((await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }))).status).toBe(303);
		});

		it('shows a code once: a refresh says so, giving no new code and counting nothing', async () => {
			const { app, linkCodes } = setup();
			const bridge = pairedBridge();
			const response = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }));
			const code = /<code>!link (\d{6})<\/code>/.exec(await (await follow(app, response)).text())![1]!;

			const refreshed = await follow(app, response);
			const text = await refreshed.text();

			expect(refreshed.status).toBe(200);
			expect(text).not.toContain('!link');
			expect(text).toContain("That code was shown once and isn't shown again.");
			expect(linkCodes.check(bridge.id, 'Steve', code, false)).toEqual({ kind: 'right', userId: 'u1' });
			for (let i = 1; i < LINK_CODES_PER_WINDOW; i++) {
				expect((await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: `Alt${i}` }))).status).toBe(303);
			}
		});

		it('shows a code only to the member it was given to, leaving it for them', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const response = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }));

			const someoneElse = await (await follow(app, response, 'u2')).text();
			const theirs = await (await follow(app, response)).text();

			expect(someoneElse).not.toContain('!link');
			expect(someoneElse).toContain("That code was shown once and isn't shown again.");
			expect(theirs).toContain('<code>!link ');
		});

		it('shows nothing of a code once it has run out', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const response = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }));
			time += 10 * 60_000;

			const text = await (await follow(app, response)).text();

			expect(text).not.toContain('!link');
			expect(text).toContain("That code was shown once and isn't shown again.");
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

			const limited = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }));

			expect(limited.status).toBe(429);
		});

		it('asks Discord afresh, so a member who left within the last 30 s gets no code', async () => {
			const { app, linkCodes } = setup();
			const bridge = pairedBridge();
			await app.request(PAGE, { headers: signedIn() });
			delete members['u1'];

			const response = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }));

			expect(response.status).toBe(404);
			expect(linkCodes.check(bridge.id, 'Steve', '000000', false)).toEqual({ kind: 'none' });
		});

		it('refuses a form from another site', async () => {
			const { app } = setup();
			const bridge = pairedBridge();

			const response = await app.request(
				`${PAGE}/code`,
				post({ bridge: bridge.id, name: 'Steve' }, 'u1', 'https://evil.example'),
			);

			expect(response.status).toBe(403);
		});
	});

	describe('unlinking', () => {
		it("removes the member's own link whatever the name's case, then goes back to the page", async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');
			link(bridge.id, 'Alt_1', 'u1');

			const response = await app.request(`${PAGE}/unlink`, post({ bridge: bridge.id, name: 'STEVE' }));
			const again = await app.request(`${PAGE}/unlink`, post({ bridge: bridge.id, name: 'STEVE' }));

			expect(response.status).toBe(303);
			expect(response.headers.get('location')).toBe(PAGE);
			expect(again.status).toBe(303);
			expect(linked(bridge.id)).toEqual([{ name: 'Alt_1', user_id: 'u1' }]);
		});

		it("tells the bridge's helper once, so the player's chat stops showing the member's picture", async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');

			await app.request(`${PAGE}/unlink`, post({ bridge: bridge.id, name: 'Steve' }));
			// Unlinking twice finds nothing, so it isn't told twice.
			await app.request(`${PAGE}/unlink`, post({ bridge: bridge.id, name: 'Steve' }));

			expect(await queued(hub, bridge.id)).toEqual([{ kind: 'link-changed', name: 'Steve' }]);
		});

		it("leaves someone else's link, and a bridge of another server, alone", async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			const elsewhere = pairedBridge('g2');
			link(bridge.id, 'Alex', 'u2');
			link(elsewhere.id, 'Steve', 'u1');

			await app.request(`${PAGE}/unlink`, post({ bridge: bridge.id, name: 'Alex' }));
			await app.request(`${PAGE}/unlink`, post({ bridge: elsewhere.id, name: 'Steve' }));

			expect(linked(bridge.id)).toEqual([{ name: 'Alex', user_id: 'u2' }]);
			expect(linked(elsewhere.id)).toEqual([{ name: 'Steve', user_id: 'u1' }]);
			expect(await queued(hub, bridge.id)).toEqual([]);
			expect(await queued(hub, elsewhere.id)).toEqual([]);
		});

		it('asks Discord afresh, so a member who left keeps nothing to change', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			link(bridge.id, 'Steve', 'u1');
			await app.request(PAGE, { headers: signedIn() });
			delete members['u1'];

			const response = await app.request(`${PAGE}/unlink`, post({ bridge: bridge.id, name: 'Steve' }));

			expect(response.status).toBe(404);
			expect(linked(bridge.id)).toEqual([{ name: 'Steve', user_id: 'u1' }]);
		});
	});

	// Decision 0014: it's about the member themselves, so timeout, which keeps
	// them from managing anything, doesn't keep them from it.
	it('lets a member in timeout see the page and get a code', async () => {
		members['u1'] = 'timed out';
		const { app } = setup();
		const bridge = pairedBridge();

		const page = await app.request(PAGE, { headers: signedIn() });
		const code = await app.request(`${PAGE}/code`, post({ bridge: bridge.id, name: 'Steve' }));

		expect(page.status).toBe(200);
		expect(code.status).toBe(303);
		expect(await (await follow(app, code)).text()).toContain('<code>!link ');
	});

	it('answers 404 to someone not in the server, as for any server page', async () => {
		pairedBridge();

		const response = await setup().app.request(PAGE, { headers: signedIn('u3') });

		expect(response.status).toBe(404);
	});

	describe('choosing a picture', () => {
		// A real Mojang UUID's form, so the skin preview is by UUID as the helper's would be.
		const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
		const linkSteve = (bridgeId: string, userId = 'u1') =>
			saveLink({ bridgeId, name: 'Steve', userId, uuid: UUID, now: NOW });
		const csp = (response: Response) => response.headers.get('content-security-policy') ?? '';
		const checked = (text: string) => /value="(\w+)"\s+checked/.exec(text)?.[1];
		const picture = (bridgeId: string) => getLink(bridgeId, 'Steve')?.picture;

		it("offers each linked name's choices with previews, the saved one checked, and loads nothing from mc-heads.net", async () => {
			const bridge = pairedBridge();
			linkSteve(bridge.id);

			const response = await setup().app.request(PAGE, { headers: signedIn() });
			const text = await response.text();

			expect(text).toMatch(/<td>Steve<\/td>[\s\S]*<td>The Minecraft server’s choice<\/td>/);
			expect(text).toContain(`<form method="post" action="${PAGE}/picture">`);
			expect(text).toContain('<legend>Steve on Survival</legend>');
			expect(checked(text)).toBe('default');
			expect(text).toContain('src="https://cdn.discordapp.com/avatars/u1/a.webp?size=128"');
			expect(text).toContain(`src="/pictures/generated/${hashName('Steve')}.png"`);
			expect(text).toContain('(preview not loaded)');
			expect(text).toContain(`<a href="${PAGE}?skins=show#pictures">Show skin previews</a>`);
			expect(text).not.toContain('mc-heads.net/avatar');
			expect(csp(response)).toContain("img-src 'self' https://cdn.discordapp.com;");
			expect(csp(response)).not.toContain('mc-heads.net');
		});

		it("shows skin previews by the link's UUID, and allows mc-heads.net, only when asked", async () => {
			const bridge = pairedBridge();
			linkSteve(bridge.id);

			const response = await setup().app.request(`${PAGE}?skins=show`, { headers: signedIn() });
			const text = await response.text();

			expect(text).toContain('src="https://mc-heads.net/avatar/069a79f444e94726a5befca90e38aaf5/128"');
			expect(text).toContain('<input type="hidden" name="skins" value="show" />');
			expect(text).toContain(`<a href="${PAGE}#pictures">Hide skin previews</a>`);
			expect(csp(response)).toContain("img-src 'self' https://cdn.discordapp.com https://mc-heads.net;");
		});

		it("says what the server's choice gives: its picture for the player, else its default, else the helper's config", async () => {
			const bridge = pairedBridge();
			linkSteve(bridge.id);
			const { app } = setup();
			const page = async () => (await app.request(PAGE, { headers: signedIn() })).text();

			expect(await page()).toContain('(set in the Minecraft server’s own config)');
			updateBridgeSettings(bridge.id, { defaultPicture: 'none' });
			expect(await page()).toContain('(no picture (the webhook’s own))');
			updateBridgeSettings(bridge.id, { defaultPicture: 'skin' });
			expect(await page()).toMatch(/\(your skin’s face \(preview not loaded\)\)/);
			setPlayerPicture(bridge.id, 'STEVE', 'generated:7');
			expect(await page()).toMatch(/\(a generated picture <img src="\/pictures\/generated\/7\.png"/);
		});

		it("saves the member's choice for their own link, keeping skin previews if shown", async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			linkSteve(bridge.id);

			const response = await app.request(
				`${PAGE}/picture`,
				post({ bridge: bridge.id, name: 'steve', picture: 'skin' }),
			);
			const shown = await app.request(
				`${PAGE}/picture`,
				post({ bridge: bridge.id, name: 'Steve', picture: 'discord', skins: 'show' }),
			);

			expect(response.status).toBe(303);
			expect(response.headers.get('location')).toBe(`${PAGE}#pictures`);
			expect(shown.headers.get('location')).toBe(`${PAGE}?skins=show#pictures`);
			expect(picture(bridge.id)).toBe('discord');
			expect(checked(await (await app.request(PAGE, { headers: signedIn() })).text())).toBe('discord');
		});

		it("tells the bridge's helper each saved choice, so it applies while they're on", async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			linkSteve(bridge.id);

			await app.request(`${PAGE}/picture`, post({ bridge: bridge.id, name: 'Steve', picture: 'skin' }));

			expect(await queued(hub, bridge.id)).toEqual([{ kind: 'link-changed', name: 'Steve' }]);
		});

		it('tells the helper nothing of a choice refused', async () => {
			const { app, hub } = setup();
			const bridge = pairedBridge();
			linkSteve(bridge.id, 'u2');

			await app.request(`${PAGE}/picture`, post({ bridge: bridge.id, name: 'Steve', picture: 'skin' }));
			await app.request(`${PAGE}/picture`, post({ bridge: bridge.id, name: 'Steve', picture: 'none' }));

			expect(await queued(hub, bridge.id)).toEqual([]);
		});

		it("refuses a picture not offered, someone else's link, and another server's bridge, changing nothing", async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			const elsewhere = pairedBridge('g2');
			linkSteve(bridge.id, 'u2');
			linkSteve(elsewhere.id);
			linkSteve(pairedBridge('g1', 'Creative').id);

			const notOffered = await app.request(
				`${PAGE}/picture`,
				post({ bridge: bridge.id, name: 'Steve', picture: 'https://example.com/a.png' }),
			);
			const theirs = await app.request(`${PAGE}/picture`, post({ bridge: bridge.id, name: 'Steve', picture: 'skin' }));
			const otherServer = await app.request(
				`${PAGE}/picture`,
				post({ bridge: elsewhere.id, name: 'Steve', picture: 'skin' }),
			);

			expect(notOffered.status).toBe(400);
			expect(await notOffered.text()).toContain('Pick one of the pictures listed.');
			expect(theirs.status).toBe(400);
			expect(await theirs.text()).toContain('That Minecraft account isn’t linked to you here any more.');
			expect(otherServer.status).toBe(400);
			expect(picture(bridge.id)).toBe('default');
			expect(picture(elsewhere.id)).toBe('default');
		});

		it('asks Discord afresh, so a member who left changes nothing', async () => {
			const { app } = setup();
			const bridge = pairedBridge();
			linkSteve(bridge.id);
			await app.request(PAGE, { headers: signedIn() });
			delete members['u1'];

			const response = await app.request(
				`${PAGE}/picture`,
				post({ bridge: bridge.id, name: 'Steve', picture: 'skin' }),
			);

			expect(response.status).toBe(404);
			expect(picture(bridge.id)).toBe('default');
		});

		it('allows no images on other pages', async () => {
			members['u1'] = true;
			const response = await setup().app.request('/servers/g1', { headers: signedIn() });

			expect(csp(response)).toContain("img-src 'none';");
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

		it("shows a plain member no tabs, the managers' one being hidden rather than greyed out", async () => {
			pairedBridge();

			const text = await (await setup().app.request(PAGE, { headers: signedIn() })).text();

			expect(text).not.toContain(TABS);
			expect(text).not.toContain('href="/servers/g1/minecraft"');
		});

		it('shows a manager both tabs on both pages, marking the one they are on', async () => {
			pairedBridge();
			const { app } = setup('u1');

			const accounts = await (await app.request(PAGE, { headers: signedIn() })).text();
			const manage = await (await app.request('/servers/g1/minecraft', { headers: signedIn() })).text();

			expect(accounts).toContain(TABS);
			expect(accounts).toContain('<li><a href="/servers/g1/minecraft">Minecraft servers</a></li>');
			expect(accounts).toContain('<li><strong aria-current="page">My Minecraft accounts</strong></li>');
			expect(manage).toContain(TABS);
			expect(manage).toContain('<li><strong aria-current="page">Minecraft servers</strong></li>');
			expect(manage).toContain(`<li><a href="${PAGE}">My Minecraft accounts</a></li>`);
		});
	});

	describe('in the server list', () => {
		it('lists a server with a Minecraft server to a plain member, linking only their accounts', async () => {
			pairedBridge();

			const text = await (await setup().app.request('/servers', { headers: signedIn() })).text();

			expect(text).toContain(`<a href="${PAGE}">Shrimp Hall</a> (My Minecraft accounts)`);
			expect(text).not.toContain('href="/servers/g1"');
			expect(text).not.toContain('Other Place');
		});

		it('leaves out a server without one, where a plain member has nothing to do', async () => {
			const text = await (await setup().app.request('/servers', { headers: signedIn() })).text();

			expect(text).toContain('No servers to show');
		});

		it('adds the link beside the pages of a member who manages the server', async () => {
			members['u1'] = true;
			pairedBridge();

			const text = await (await setup().app.request('/servers', { headers: signedIn() })).text();

			expect(text).toContain('<a href="/servers/g1">Shrimp Hall</a>');
			expect(text).toContain(`<a href="${PAGE}">My Minecraft accounts</a>`);
		});
	});
});
