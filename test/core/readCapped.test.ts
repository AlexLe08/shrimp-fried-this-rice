import { afterEach, describe, expect, it, vi } from 'vitest';
import { FetchFailedError, TooLargeError, causeOf, fetchCapped, readCapped } from '../../src/core/readCapped.ts';

// A response streaming `chunks`, noting whether the reader gave up on it.
function streamed(chunks: Uint8Array[], headers: Record<string, string> = {}) {
	const cancelled = vi.fn();
	let sent = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			const chunk = chunks[sent++];
			if (chunk) controller.enqueue(chunk);
			else controller.close();
		},
		cancel: cancelled,
	});
	return { response: new Response(body, { headers }), cancelled, read: () => sent };
}

const bytes = (text: string) => new TextEncoder().encode(text);

describe('readCapped', () => {
	it('reads an answer within the cap as text, a character split across chunks kept whole', async () => {
		const euro = bytes('€'); // three bytes
		const { response } = streamed([bytes('price: '), euro.slice(0, 1), euro.slice(1), bytes('5')]);
		await expect(readCapped(response, 100)).resolves.toBe('price: €5');
	});

	it('reads an answer exactly at the cap', async () => {
		await expect(readCapped(new Response('x'.repeat(10)), 10)).resolves.toBe('x'.repeat(10));
	});

	it('refuses an answer whose Content-Length is over the cap without reading it', async () => {
		const { response, cancelled, read } = streamed([bytes('x')], { 'content-length': '11' });
		await expect(readCapped(response, 10)).rejects.toThrow(TooLargeError);
		expect(read()).toBe(0);
		expect(cancelled).toHaveBeenCalled();
	});

	it('stops reading once the bytes pass the cap, whatever Content-Length said', async () => {
		const chunks = Array.from({ length: 100 }, () => bytes('x'.repeat(4)));
		const { response, cancelled, read } = streamed(chunks, { 'content-length': '8' });
		await expect(readCapped(response, 10)).rejects.toThrow('the answer is larger than 10 bytes');
		expect(read()).toBe(3);
		expect(cancelled).toHaveBeenCalled();
	});

	it('reads an empty answer as empty', async () => {
		await expect(readCapped(new Response(null), 10)).resolves.toBe('');
	});
});

describe('fetchCapped', () => {
	const options = (signal = new AbortController().signal) => ({
		headers: { 'User-Agent': 'test-agent' },
		signal,
		timeoutMs: 5_000,
		maxBytes: 10,
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('asks with the headers, following no redirect, and reads the answer', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response('ok'));
		vi.stubGlobal('fetch', fetchMock);
		await expect(fetchCapped('https://example.test/a', options())).resolves.toBe('ok');
		expect(fetchMock).toHaveBeenCalledWith(
			'https://example.test/a',
			expect.objectContaining({ headers: { 'User-Agent': 'test-agent' }, redirect: 'manual' }),
		);
	});

	it('refuses an answer that is not ok, or a redirect, without reading it, and one past the cap', async () => {
		const { response, cancelled } = streamed([bytes('down')]);
		Object.defineProperty(response, 'ok', { value: false });
		Object.defineProperty(response, 'status', { value: 503 });
		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response));
		await expect(fetchCapped('https://example.test/a', options())).rejects.toEqual(new FetchFailedError('HTTP 503'));
		expect(cancelled).toHaveBeenCalled();

		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'http://10.0.0.1/' } })),
		);
		await expect(fetchCapped('https://example.test/a', options())).rejects.toThrow(
			"redirected (HTTP 302) to 10.0.0.1, which isn't followed",
		);

		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('x'.repeat(11))));
		const tooLarge = await fetchCapped('https://example.test/a', options()).catch((error: unknown) => error);
		expect(tooLarge).toEqual(new FetchFailedError('the answer is larger than 10 bytes'));
		expect(causeOf(tooLarge as FetchFailedError)).toBeUndefined();
	});

	it('gives up after the timeout, and says a failed request failed, keeping its cause', async () => {
		vi.useFakeTimers();
		vi.stubGlobal(
			'fetch',
			vi.fn(
				(_url: string, init: RequestInit) =>
					new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
			),
		);
		const pending = fetchCapped('https://example.test/a', options()).catch((error: unknown) => error);
		await vi.advanceTimersByTimeAsync(5_000);
		const timedOut = (await pending) as FetchFailedError;
		expect(timedOut).toEqual(new FetchFailedError('no answer within 5 s'));
		expect(causeOf(timedOut)).toEqual({ cause: new Error('aborted') });

		const cause = new TypeError('fetch failed');
		vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(cause));
		const failed = (await fetchCapped('https://example.test/a', options()).catch(
			(error: unknown) => error,
		)) as FetchFailedError;
		expect(failed).toEqual(new FetchFailedError('the request failed'));
		expect(causeOf(failed)).toEqual({ cause });
	});

	it("gives the caller's own abort back as it came", async () => {
		const caller = new AbortController();
		const reason = new Error('shutting down');
		vi.stubGlobal(
			'fetch',
			vi.fn(() => {
				caller.abort(reason);
				return Promise.reject(new Error('aborted'));
			}),
		);
		await expect(fetchCapped('https://example.test/a', options(caller.signal))).rejects.toBe(reason);
	});
});
