import { describe, expect, it, vi } from 'vitest';
import { loadCommandAccess, type CommandAccessReport } from '../src/commandAccess.ts';

const GUILD = '123456789012345678';

const REPORT: CommandAccessReport = {
	botName: 'Shrimp',
	commands: [
		{
			name: 'reminder',
			tier: 'admin',
			registered: true,
			blocked: [{ id: '1', name: 'Admins', reason: 'not-allowed' }],
			limitedToChannels: false,
		},
	],
};

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('loadCommandAccess', () => {
	it('asks the command access route, uncached, and gives its report', async () => {
		const fetchFn = answering(200, REPORT);

		const answer = await loadCommandAccess(GUILD, fetchFn as unknown as typeof fetch);

		expect(answer).toEqual({ ok: true, report: REPORT });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/settings/command-access`, { cache: 'no-store' });
	});

	it.each([
		[401, { error: 'signed-out' }, 'signed-out'],
		[404, { error: 'not-found' }, 'not-found'],
		[429, { error: 'too-many-requests' }, 'too-many-requests'],
		[503, { error: 'unavailable' }, 'unavailable'],
		[503, { error: 'something-else' }, 'failed'],
		[500, { error: 'boom' }, 'failed'],
	])('calls a %i answer of %j %s', async (status, body, problem) => {
		expect(await loadCommandAccess(GUILD, answering(status, body) as unknown as typeof fetch)).toEqual({
			ok: false,
			problem,
		});
	});

	it("calls it unreachable when the answer isn't the bot's JSON, or there's none", async () => {
		const page = vi.fn(() => Promise.resolve(new Response('<html>', { status: 502 })));
		const down = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));

		expect(await loadCommandAccess(GUILD, page as unknown as typeof fetch)).toEqual({
			ok: false,
			problem: 'unreachable',
		});
		expect(await loadCommandAccess(GUILD, down as unknown as typeof fetch)).toEqual({
			ok: false,
			problem: 'unreachable',
		});
	});

	it("calls an answer that isn't the report a failure", async () => {
		const wrong = { ...REPORT, commands: [{ ...REPORT.commands[0], tier: 'owner' }] };

		expect(await loadCommandAccess(GUILD, answering(200, wrong) as unknown as typeof fetch)).toEqual({
			ok: false,
			problem: 'failed',
		});
	});
});
