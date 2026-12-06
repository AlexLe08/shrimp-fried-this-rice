import { describe, expect, it, vi } from 'vitest';
import { loadSettings, saveSettings, type UsernameSettings } from '../src/collectionSettings.ts';

const GUILD = '123456789012345678';

const SETTINGS: UsernameSettings = {
	manageServer: false,
	roleIds: ['2'],
	choices: [
		{ id: '1', name: 'Mods' },
		{ id: '2', name: 'Officers' },
	],
	maxRoles: 10,
};

function answering(response: Response | Error) {
	return vi.fn(() =>
		response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
	) as unknown as typeof fetch;
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('loadSettings', () => {
	it("asks the server's settings route, uncached, and gives its settings", async () => {
		const fetchFn = answering(json(SETTINGS));

		expect(await loadSettings(GUILD, fetchFn)).toEqual({ ok: true, settings: SETTINGS });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/collection-settings`, { cache: 'no-store' });
	});

	it.each([
		[401, { error: 'signed-out' }, 'signed-out'],
		[404, { error: 'not-found' }, 'not-found'],
		[429, { error: 'too-many-requests' }, 'too-many-requests'],
		[400, { error: 'unknown-role' }, 'unknown-role'],
		[400, { error: 'too-many-roles' }, 'too-many-roles'],
		[400, { error: 'invalid' }, 'failed'],
		[500, { error: 'whatever' }, 'failed'],
	])('names a %i %j as %s', async (status, body, problem) => {
		expect(await loadSettings(GUILD, answering(json(body, status)))).toEqual({ ok: false, problem });
	});

	it("is unreachable when the bot doesn't answer, or Cloudflare answers with its own page", async () => {
		expect(await loadSettings(GUILD, answering(new TypeError('Failed to fetch')))).toEqual({
			ok: false,
			problem: 'unreachable',
		});
		const cloudflarePage = new Response('<html>Bad gateway</html>', { status: 502 });
		expect(await loadSettings(GUILD, answering(cloudflarePage))).toEqual({ ok: false, problem: 'unreachable' });
	});

	it('fails on an answer that is not the settings', async () => {
		expect(await loadSettings(GUILD, answering(json({ manageServer: 'yes' })))).toEqual({
			ok: false,
			problem: 'failed',
		});
	});
});

describe('saveSettings', () => {
	it('posts the setting whole as JSON, nothing more', async () => {
		const fetchFn = answering(json(SETTINGS));

		const answer = await saveSettings(GUILD, { ...SETTINGS, manageServer: true }, fetchFn);

		expect(answer).toEqual({ ok: true, settings: SETTINGS });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/collection-settings`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ manageServer: true, roleIds: ['2'] }),
		});
	});
});
