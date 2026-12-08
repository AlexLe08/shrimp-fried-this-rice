import { describe, expect, it, vi } from 'vitest';
import { loadNoticesChannel, saveNoticesChannel, type NoticesChannel } from '../src/noticesChannel.ts';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/settings/notices-channel`;

const SETTING: NoticesChannel = {
	current: { state: 'set', id: '10', name: 'bot-notices', botCanPost: false },
	choices: [
		{ id: '10', name: 'bot-notices', botCanPost: false },
		{ id: '11', name: 'general', botCanPost: true },
	],
};

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('loadNoticesChannel', () => {
	it('asks the notices channel route, uncached, and gives the setting', async () => {
		const fetchFn = answering(200, SETTING);

		const answer = await loadNoticesChannel(GUILD, fetchFn as unknown as typeof fetch);

		expect(answer).toEqual({ ok: true, setting: SETTING });
		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
	});

	it.each([{ state: 'unset' }, { state: 'missing' }, { state: 'hidden' }])('reads a setting of %j', async (current) => {
		const answer = await loadNoticesChannel(GUILD, answering(200, { current, choices: [] }) as unknown as typeof fetch);

		expect(answer).toEqual({ ok: true, setting: { current, choices: [] } });
	});

	it.each([
		[401, { error: 'signed-out' }, 'signed-out'],
		[404, { error: 'not-found' }, 'not-found'],
		[429, { error: 'too-many-requests' }, 'too-many-requests'],
		[400, { error: 'unusable-channel' }, 'unusable-channel'],
		[400, { error: 'invalid' }, 'failed'],
		[500, { error: 'boom' }, 'failed'],
	])('calls a %i answer of %j %s', async (status, body, problem) => {
		expect(await loadNoticesChannel(GUILD, answering(status, body) as unknown as typeof fetch)).toEqual({
			ok: false,
			problem,
		});
	});

	it.each([
		{ current: { state: 'set' }, choices: [] },
		{ current: { state: 'other' }, choices: [] },
		{ current: { state: 'unset' }, choices: [{ id: '1', name: 'general' }] },
		{ choices: [] },
	])('calls a 200 of %j failed, as it is not the setting', async (body) => {
		expect(await loadNoticesChannel(GUILD, answering(200, body) as unknown as typeof fetch)).toEqual({
			ok: false,
			problem: 'failed',
		});
	});

	it("calls it unreachable when the bot doesn't answer, or answers other than JSON", async () => {
		const down = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
		const page = vi.fn(() => Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 })));

		expect(await loadNoticesChannel(GUILD, down as unknown as typeof fetch)).toEqual({
			ok: false,
			problem: 'unreachable',
		});
		expect(await loadNoticesChannel(GUILD, page as unknown as typeof fetch)).toEqual({
			ok: false,
			problem: 'unreachable',
		});
	});
});

describe('saveNoticesChannel', () => {
	it('posts the channel as JSON, or null for none', async () => {
		const fetchFn = answering(200, SETTING);

		await saveNoticesChannel(GUILD, '10', fetchFn as unknown as typeof fetch);
		await saveNoticesChannel(GUILD, null, fetchFn as unknown as typeof fetch);

		expect(fetchFn).toHaveBeenNthCalledWith(1, URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"channelId":"10"}',
		});
		expect(fetchFn).toHaveBeenNthCalledWith(2, URL, expect.objectContaining({ body: '{"channelId":null}' }));
	});
});
