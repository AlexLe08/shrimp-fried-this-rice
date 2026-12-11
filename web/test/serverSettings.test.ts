import { describe, expect, it, vi } from 'vitest';
import { loadServerSettings, saveServerSettings, type ServerSettings } from '../src/serverSettings.ts';

const GUILD = '123456789012345678';

const SETTINGS: ServerSettings = {
	manageServerIsAdmin: false,
	adminRoleIds: ['1'],
	moderatorRoleIds: ['2'],
	choices: [
		{ id: '1', name: 'Admins' },
		{ id: '2', name: 'Mods' },
	],
	maxRoles: 10,
	canChangeAdmins: true,
	isOwner: false,
};

function answering(response: Response | Error) {
	return vi.fn(() =>
		response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
	) as unknown as typeof fetch;
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('loadServerSettings', () => {
	it("asks the server's settings route, uncached, and gives its settings", async () => {
		const fetchFn = answering(json(SETTINGS));

		expect(await loadServerSettings(GUILD, fetchFn)).toEqual({ ok: true, settings: SETTINGS });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/settings`, { cache: 'no-store' });
	});

	it("counts a bot that doesn't say whether the viewer is the owner as not", async () => {
		const older: Partial<ServerSettings> = { ...SETTINGS };
		delete older.isOwner;

		expect(await loadServerSettings(GUILD, answering(json(older)))).toEqual({ ok: true, settings: SETTINGS });
		expect(await loadServerSettings(GUILD, answering(json({ ...older, isOwner: true })))).toEqual({
			ok: true,
			settings: { ...SETTINGS, isOwner: true },
		});
	});

	it.each([
		[401, { error: 'signed-out' }, 'signed-out'],
		[404, { error: 'not-found' }, 'not-found'],
		[429, { error: 'too-many-requests' }, 'too-many-requests'],
		[400, { error: 'unknown-role' }, 'unknown-role'],
		[400, { error: 'too-many-roles' }, 'too-many-roles'],
		[400, { error: 'role-in-both' }, 'role-in-both'],
		[403, { error: 'admins-not-yours' }, 'admins-not-yours'],
		[400, { error: 'invalid' }, 'failed'],
		[500, { error: 'whatever' }, 'failed'],
	])('names a %i answer of %o as %s', async (status, body, problem) => {
		expect(await loadServerSettings(GUILD, answering(json(body, status)))).toEqual({ ok: false, problem });
	});

	it("calls it unreachable when the answer isn't the bot's JSON, or there's none", async () => {
		expect(await loadServerSettings(GUILD, answering(new Response('<html>', { status: 502 })))).toEqual({
			ok: false,
			problem: 'unreachable',
		});
		expect(await loadServerSettings(GUILD, answering(new TypeError('Failed to fetch')))).toEqual({
			ok: false,
			problem: 'unreachable',
		});
	});

	it("calls an answer that isn't the settings a failure", async () => {
		const withoutRight: Partial<ServerSettings> = { ...SETTINGS };
		delete withoutRight.canChangeAdmins;
		expect(await loadServerSettings(GUILD, answering(json(withoutRight)))).toEqual({ ok: false, problem: 'failed' });
	});
});

describe('saveServerSettings', () => {
	it('posts the switch and both tiers as JSON, and nothing else', async () => {
		const fetchFn = answering(json(SETTINGS));

		await saveServerSettings(
			GUILD,
			{ ...SETTINGS, manageServerIsAdmin: true } as Parameters<typeof saveServerSettings>[1],
			fetchFn,
		);

		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/settings`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ manageServerIsAdmin: true, adminRoleIds: ['1'], moderatorRoleIds: ['2'] }),
		});
	});
});
