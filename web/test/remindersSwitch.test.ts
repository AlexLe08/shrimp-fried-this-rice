import { describe, expect, it, vi } from 'vitest';
import { loadRemindersSwitch, saveRemindersSwitch } from '../src/remindersSwitch.ts';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/settings/reminders`;

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('loadRemindersSwitch', () => {
	it("asks the reminders' switch route, uncached, and gives whether they're on", async () => {
		const fetchFn = answering(200, { enabled: false });

		expect(await loadRemindersSwitch(GUILD, fetchFn as unknown as typeof fetch)).toEqual({
			ok: true,
			setting: { enabled: false },
		});
		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
	});

	it.each([
		[401, 'signed-out'],
		[404, 'not-found'],
		[429, 'too-many-requests'],
		[400, 'failed'],
	])('reads %i as %s', async (status, problem) => {
		const answer = await loadRemindersSwitch(GUILD, answering(status, { error: 'x' }) as unknown as typeof fetch);

		expect(answer).toEqual({ ok: false, problem });
	});

	it('fails an answer without the switch', async () => {
		const answer = await loadRemindersSwitch(GUILD, answering(200, { enabled: 'yes' }) as unknown as typeof fetch);

		expect(answer).toEqual({ ok: false, problem: 'failed' });
	});
});

describe('saveRemindersSwitch', () => {
	it('posts the switch as JSON', async () => {
		const fetchFn = answering(200, { enabled: true });

		expect(await saveRemindersSwitch(GUILD, true, fetchFn as unknown as typeof fetch)).toEqual({
			ok: true,
			setting: { enabled: true },
		});
		expect(fetchFn).toHaveBeenCalledWith(URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"enabled":true}',
		});
	});
});
