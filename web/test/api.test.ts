import { describe, expect, it, vi } from 'vitest';
import { askBot, namedErrors, postJson } from '../src/api.ts';

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

const isName = (body: unknown): body is { name: string } =>
	typeof body === 'object' && body !== null && typeof (body as { name?: unknown }).name === 'string';

describe('askBot', () => {
	it('gives an answer its check takes', async () => {
		const fetchFn = answering(200, { name: 'Mounts' });

		expect(await askBot(fetchFn, '/api/x', { cache: 'no-store' }, isName)).toEqual({
			ok: true,
			value: { name: 'Mounts' },
		});
		expect(fetchFn).toHaveBeenCalledWith('/api/x', { cache: 'no-store' });
	});

	it("fails an answer its check doesn't take", async () => {
		expect(await askBot(answering(200, { other: 1 }), '/api/x', {}, isName)).toEqual({ ok: false, problem: 'failed' });
	});

	it.each([
		[401, 'signed-out'],
		[404, 'not-found'],
		[429, 'too-many-requests'],
	])('reads %i as %s, before the refusal is asked', async (status, problem) => {
		const refusal = vi.fn(() => 'named' as const);

		expect(await askBot(answering(status, { error: 'named' }), '/api/x', {}, isName, refusal)).toEqual({
			ok: false,
			problem,
		});
		expect(refusal).not.toHaveBeenCalled();
	});

	it("gives the refusal's problem, with the status and body, else failed", async () => {
		const refusal = vi.fn((status: number, body: Record<string, unknown>) =>
			status === 409 && body['error'] === 'duplicate' ? ('duplicate' as const) : undefined,
		);

		expect(await askBot(answering(409, { error: 'duplicate' }), '/api/x', {}, isName, refusal)).toEqual({
			ok: false,
			problem: 'duplicate',
		});
		expect(await askBot(answering(400, { error: 'duplicate' }), '/api/x', {}, isName, refusal)).toEqual({
			ok: false,
			problem: 'failed',
		});
		expect(await askBot(answering(400, 'text'), '/api/x', {}, isName, refusal)).toEqual({
			ok: false,
			problem: 'failed',
		});
		expect(refusal).toHaveBeenLastCalledWith(400, {});
	});

	it("is unreachable when the bot doesn't answer, or not with JSON", async () => {
		const down = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
		const cloudflare = vi.fn(() => Promise.resolve(new Response('<html>502</html>', { status: 502 })));

		expect(await askBot(down, '/api/x', {}, isName)).toEqual({ ok: false, problem: 'unreachable' });
		expect(await askBot(cloudflare, '/api/x', {}, isName)).toEqual({ ok: false, problem: 'unreachable' });
	});
});

describe('namedErrors', () => {
	it("gives the body's error when it's one of the names, whatever the status", () => {
		const refusal = namedErrors(['duplicate', 'limit']);

		expect(refusal(409, { error: 'limit' })).toBe('limit');
		expect(refusal(400, { error: 'duplicate' })).toBe('duplicate');
		expect(refusal(400, { error: 'other' })).toBeUndefined();
		expect(refusal(400, {})).toBeUndefined();
	});
});

describe('postJson', () => {
	it('posts the body as JSON, keeping what else is asked', () => {
		expect(postJson({ a: 1 }, { keepalive: true })).toEqual({
			keepalive: true,
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"a":1}',
		});
	});
});
