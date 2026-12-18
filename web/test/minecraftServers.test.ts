import { describe, expect, it, vi } from 'vitest';
import { channelText, loadMinecraftServers, managersText, stateText, type Bridge } from '../src/minecraftServers.ts';

const GUILD = '123456789012345678';
const BRIDGE_ID = 'AbCdEfGhIjKlMnOpQrSt_-';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) => vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch;

const SURVIVAL: Bridge = {
	id: BRIDGE_ID,
	serverName: 'Survival',
	chat: { id: 'c1', name: 'mc-chat' },
	alerts: { id: 'c2', name: null },
	announced: true,
	state: { up: true, players: ['Alex'], chat: null },
};

describe('loadMinecraftServers', () => {
	it("asks for the server's Minecraft servers, uncached, and gives them", async () => {
		const answer = {
			max: 10,
			adminRoles: [{ id: 'r1', name: 'Mods' }],
			bridges: [SURVIVAL, { ...SURVIVAL, state: null }],
		};
		const fetchFn = answering(json(200, answer));

		expect(await loadMinecraftServers(GUILD, fetchFn)).toEqual({ ok: true, value: answer });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/minecraft`, { cache: 'no-store' });
	});

	it.each([
		['no limit', { adminRoles: [], bridges: [] }],
		['no admin roles', { max: 10, bridges: [] }],
		['a role with no name', { max: 10, adminRoles: [{ id: 'r1', name: null }], bridges: [] }],
		['a bridge id that is a path', { max: 10, adminRoles: [], bridges: [{ ...SURVIVAL, id: '../../../../logout' }] }],
		['a bridge with no channels', { max: 10, adminRoles: [], bridges: [{ ...SURVIVAL, chat: null }] }],
		['a state without chat', { max: 10, adminRoles: [], bridges: [{ ...SURVIVAL, state: { up: true, players: [] } }] }],
		[
			'a player that is not a name',
			{ max: 10, adminRoles: [], bridges: [{ ...SURVIVAL, state: { up: true, players: [1], chat: null } }] },
		],
	])('refuses an answer with %s', async (_, answer) => {
		expect(await loadMinecraftServers(GUILD, answering(json(200, answer)))).toEqual({ ok: false, problem: 'failed' });
	});

	it('gives 404 as not found', async () => {
		expect(await loadMinecraftServers(GUILD, answering(json(404, { error: 'not-found' })))).toEqual({
			ok: false,
			problem: 'not-found',
		});
	});
});

describe('stateText (decision 0015)', () => {
	it("says it's unknown while no helper has reported", () => {
		expect(stateText(null)).toMatch(
			/^Its state is unknown: its helper isn't connected, has only just connected, or is an older version/,
		);
	});

	it("says the helper hasn't seen the server start or stop yet", () => {
		expect(stateText({ up: null, players: [], chat: null })).toBe(
			"Its helper is connected but hasn't seen the server start or stop yet.",
		);
	});

	it('says the server is down', () => {
		expect(stateText({ up: false, players: [], chat: null })).toBe('The server is down.');
	});

	it('says the server is up with nobody on, or who is on', () => {
		expect(stateText({ up: true, players: [], chat: true })).toBe('The server is up, with nobody on.');
		expect(stateText({ up: true, players: ['Alex', 'Sam_2'], chat: null })).toBe(
			'The server is up, with 2 players on: Alex, Sam_2.',
		);
		expect(stateText({ up: true, players: ['Notch'], chat: null })).toBe('The server is up, with 1 player on: Notch.');
	});

	it("says when messages from Discord aren't reaching a server that's up (decision 0018)", () => {
		expect(stateText({ up: true, players: ['Alex'], chat: false })).toBe(
			"The server is up, with 1 player on: Alex. Messages from Discord aren't reaching the game: its alerts channel says why.",
		);
	});
});

describe('channelText and managersText', () => {
	it("names a channel, or one the bot can't see by its id", () => {
		expect(channelText({ id: 'c1', name: 'mc-chat' })).toBe('#mc-chat');
		expect(channelText({ id: 'c1', name: null })).toBe("a channel the bot can't see (ID c1)");
	});

	it('says the owner and Administrators manage them, and members with each admin role', () => {
		expect(managersText([])).toBe("The server's admins manage them: its owner, Administrators.");
		expect(managersText([{ name: 'Minecraft' }, { name: 'Mods' }])).toBe(
			"The server's admins manage them: its owner, Administrators, and members with @Minecraft, @Mods.",
		);
	});
});
