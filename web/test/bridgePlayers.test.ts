import { describe, expect, it, vi } from 'vitest';
import {
	loadPlayers,
	memberText,
	pictureChoices,
	pictureRefusedText,
	removeLink,
	setPicture,
	type BridgePlayers,
} from '../src/bridgePlayers.ts';

const GUILD = '123456789012345678';
const BRIDGE = 'AbCdEfGhIjKlMnOpQr_-12';
const URL = `/api/servers/${GUILD}/minecraft/bridges/${BRIDGE}`;
const PLAYERS: BridgePlayers = {
	id: BRIDGE,
	serverName: 'Survival',
	pictures: [{ name: 'Steve', picture: 'generated:3' }],
	maxPictures: 100,
	generatedPictures: 10,
	links: [
		{ name: 'alex', member: { displayName: 'Alex', username: 'alex_b' }, linkedAt: 1 },
		{ name: 'Herobrine', member: { left: true, username: null }, linkedAt: 2 },
		{ name: 'jeb', member: { left: true, username: 'jeb_' }, linkedAt: 2 },
		{ name: 'Notch', member: null, linkedAt: 3 },
	],
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) =>
	vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("a bridge's players' client", () => {
	it('loads them uncached, and takes an answer only in their shape', async () => {
		const fetchFn = answering(json(200, PLAYERS));

		expect(await loadPlayers(GUILD, BRIDGE, fetchFn)).toEqual({ ok: true, value: PLAYERS });
		expect(fetchFn).toHaveBeenCalledWith(`${URL}/players`, { cache: 'no-store' });
		for (const wrong of [
			{ ...PLAYERS, links: [{ name: 'alex', member: 'left', linkedAt: 1 }] },
			{ ...PLAYERS, links: [{ name: 'alex', member: { left: true }, linkedAt: 1 }] },
			{ ...PLAYERS, links: [{ name: 'alex', member: { displayName: 'Alex' }, linkedAt: 1 }] },
			{ ...PLAYERS, pictures: [{ name: 'Steve' }] },
			{ ...PLAYERS, generatedPictures: '10' },
		]) {
			expect(await loadPlayers(GUILD, BRIDGE, answering(json(200, wrong)))).toEqual({ ok: false, problem: 'failed' });
		}
	});

	it("sends a player's picture as JSON, and gives the players answered", async () => {
		const fetchFn = answering(json(200, PLAYERS));

		expect(await setPicture(GUILD, BRIDGE, { name: 'Steve', picture: '' }, fetchFn)).toEqual({
			ok: true,
			players: PLAYERS,
		});
		const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(`${URL}/pictures`);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body as string)).toEqual({ name: 'Steve', picture: '' });
	});

	it('gives every field refused, keeping only those it knows, else the request problem', async () => {
		const refused = answering(json(400, { error: 'refused', refused: ['name', 'colour', 'limit'] }));
		const unknown = answering(json(400, { error: 'refused', refused: ['colour'] }));
		const gone = answering(json(404, { error: 'not-found' }));

		expect(await setPicture(GUILD, BRIDGE, { name: 'x', picture: 'skin' }, refused)).toEqual({
			ok: false,
			refused: ['name', 'limit'],
		});
		expect(await setPicture(GUILD, BRIDGE, { name: 'x', picture: 'skin' }, unknown)).toEqual({
			ok: false,
			problem: 'failed',
		});
		expect(await setPicture(GUILD, BRIDGE, { name: 'x', picture: 'skin' }, gone)).toEqual({
			ok: false,
			problem: 'not-found',
		});
	});

	it("removes a link by the player's name, and gives the players answered", async () => {
		const fetchFn = answering(json(200, PLAYERS));

		expect(await removeLink(GUILD, BRIDGE, 'alex', fetchFn)).toEqual({ ok: true, value: PLAYERS });
		const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(`${URL}/links/remove`);
		expect(JSON.parse(init.body as string)).toEqual({ name: 'alex' });
	});

	it('offers each generated picture by number between the others, as the helper names them', () => {
		const values = pictureChoices(3).map(([value]) => value);

		expect(values).toEqual(['generated', 'generated:0', 'generated:1', 'generated:2', 'skin', 'none']);
		expect(pictureChoices(3)[2]).toEqual(['generated:1', 'Generated picture 2']);
	});

	it('words each refusal, and each kind of member', () => {
		expect(pictureRefusedText('limit', 100)).toContain('at most 100 players');
		expect(pictureRefusedText('name', 100)).toContain('1 to 16 letters');
		expect(memberText({ displayName: 'Alex', username: 'alex_b' })).toBe('Alex (@alex_b)');
		expect(memberText({ left: true, username: null })).toBe('Has left the Discord server');
		expect(memberText({ left: true, username: 'alex_b' })).toBe('@alex_b, who has left the Discord server');
		expect(memberText(null)).toMatch(/^Not named by Discord yet/);
	});
});
