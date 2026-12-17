import { describe, expect, it, vi } from 'vitest';
import { choosePicture, getLinkCode, loadAccounts, unlink, type Accounts } from '../src/minecraftAccounts.ts';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/minecraft/accounts`;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) => vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch;

const PREVIEWS = { skin: 'https://mc-heads.net/avatar/abc/128', generated: '/pictures/generated/3.png', server: null };

const ACCOUNTS: Accounts = {
	bridges: [{ id: 'b1', serverName: 'Survival' }],
	links: [
		{
			bridgeId: 'b1',
			serverName: 'Survival',
			name: 'Steve',
			linkedAt: 5,
			picture: 'default',
			serverPicture: null,
			previews: PREVIEWS,
		},
		{
			bridgeId: 'b1',
			serverName: 'Survival',
			name: 'Alt',
			linkedAt: 6,
			picture: 'skin',
			serverPicture: 'generated:7',
			previews: { ...PREVIEWS, server: '/pictures/generated/7.png' },
		},
	],
	discordPicture: 'https://cdn.discordapp.com/avatars/1/a.webp?size=128',
};

const posted = (fetchFn: typeof fetch) => {
	const [url, init] = vi.mocked(fetchFn).mock.calls[0]!;
	return { url, method: init?.method, body: JSON.parse(String(init?.body)) as unknown };
};

describe('loadAccounts', () => {
	it("asks for the member's accounts, uncached, and gives them", async () => {
		const fetchFn = answering(json(200, ACCOUNTS));

		expect(await loadAccounts(GUILD, fetchFn)).toEqual({ ok: true, value: ACCOUNTS });
		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
	});

	it.each([
		['no bridges', { links: [] }],
		['a picture it does not offer', { ...ACCOUNTS, links: [{ ...ACCOUNTS.links[0], picture: 'none' }] }],
		['a link without its date', { ...ACCOUNTS, links: [{ ...ACCOUNTS.links[0], linkedAt: undefined }] }],
		['a bridge without its name', { ...ACCOUNTS, bridges: [{ id: 'b1' }] }],
		['a Discord picture from elsewhere', { ...ACCOUNTS, discordPicture: 'https://example.com/a.png' }],
		[
			'a preview from elsewhere',
			{ ...ACCOUNTS, links: [{ ...ACCOUNTS.links[0], previews: { ...PREVIEWS, skin: 'https://example.com/s.png' } }] },
		],
		['a link without previews', { ...ACCOUNTS, links: [{ ...ACCOUNTS.links[0], previews: undefined }] }],
		[
			'a generated picture from mc-heads.net',
			{
				...ACCOUNTS,
				links: [{ ...ACCOUNTS.links[0], previews: { ...PREVIEWS, generated: 'https://mc-heads.net/avatar/abc/128' } }],
			},
		],
		['a Discord picture from mc-heads.net', { ...ACCOUNTS, discordPicture: 'https://mc-heads.net/avatar/abc/128' }],
	])('fails on an answer with %s', async (_case, answer) => {
		expect(await loadAccounts(GUILD, answering(json(200, answer)))).toEqual({ ok: false, problem: 'failed' });
	});
});

describe('getLinkCode', () => {
	it('posts the bridge and name as JSON, and gives the code', async () => {
		const code = { code: '123456', player: 'Steve', serverName: 'Survival', minutes: 10 };
		const fetchFn = answering(json(200, code));

		expect(await getLinkCode(GUILD, { bridge: 'b1', name: 'Steve' }, fetchFn)).toEqual({ ok: true, value: code });
		expect(posted(fetchFn)).toEqual({ url: `${URL}/code`, method: 'POST', body: { bridge: 'b1', name: 'Steve' } });
	});

	it.each(['bridge', 'name'] as const)('names a refused %s', async (error) => {
		expect(await getLinkCode(GUILD, { bridge: 'b1', name: 'x' }, answering(json(400, { error })))).toEqual({
			ok: false,
			problem: error,
		});
	});

	it('reads the code limit as too many requests', async () => {
		expect(
			await getLinkCode(GUILD, { bridge: 'b1', name: 'x' }, answering(json(429, { error: 'too-many-codes' }))),
		).toEqual({ ok: false, problem: 'too-many-requests' });
	});
});

describe('unlink and choosePicture', () => {
	it('unlinks by bridge and name, giving the accounts afresh', async () => {
		const fetchFn = answering(json(200, ACCOUNTS));

		expect(await unlink(GUILD, { bridge: 'b1', name: 'Steve' }, fetchFn)).toEqual({ ok: true, value: ACCOUNTS });
		expect(posted(fetchFn)).toEqual({ url: `${URL}/unlink`, method: 'POST', body: { bridge: 'b1', name: 'Steve' } });
	});

	it('saves a picture, giving the accounts afresh, and names a refusal', async () => {
		const fetchFn = answering(json(200, ACCOUNTS));

		expect(await choosePicture(GUILD, { bridge: 'b1', name: 'Steve', picture: 'skin' }, fetchFn)).toEqual({
			ok: true,
			value: ACCOUNTS,
		});
		expect(posted(fetchFn)).toEqual({
			url: `${URL}/picture`,
			method: 'POST',
			body: { bridge: 'b1', name: 'Steve', picture: 'skin' },
		});
		expect(
			await choosePicture(
				GUILD,
				{ bridge: 'b1', name: 'Steve', picture: 'skin' },
				answering(json(400, { error: 'link' })),
			),
		).toEqual({ ok: false, problem: 'link' });
	});
});
