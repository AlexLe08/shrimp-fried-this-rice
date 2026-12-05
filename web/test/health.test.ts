import { describe, expect, it, vi } from 'vitest';
import { checkBot } from '../src/health.ts';

const answering = (response: Response) => vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch;

describe('checkBot', () => {
	it("reports the bot's version", async () => {
		const fetchFn = answering(new Response('ok', { headers: { 'Bot-Version': 'abc123' } }));

		expect(await checkBot(fetchFn)).toEqual({ reachable: true, version: 'abc123' });
		expect(fetchFn).toHaveBeenCalledWith('/health', { cache: 'no-store' });
	});

	it('reports no version when the bot names none', async () => {
		expect(await checkBot(answering(new Response('ok')))).toEqual({ reachable: true, version: null });
	});

	it('is not reachable when the request fails', async () => {
		const fetchFn = vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;

		expect(await checkBot(fetchFn)).toEqual({ reachable: false });
	});

	it("is not reachable on Cloudflare's error page", async () => {
		const fetchFn = answering(new Response('<html>Bad gateway</html>', { status: 502 }));

		expect(await checkBot(fetchFn)).toEqual({ reachable: false });
	});

	it('is not reachable on an answer that is not the bot', async () => {
		expect(await checkBot(answering(new Response('<html></html>')))).toEqual({ reachable: false });
	});
});
