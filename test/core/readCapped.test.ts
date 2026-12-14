import { describe, expect, it, vi } from 'vitest';
import { TooLargeError, readCapped } from '../../src/core/readCapped.ts';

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
