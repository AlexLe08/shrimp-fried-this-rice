import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	FAILURES_BEFORE_POLLING,
	FIRST_PAGE_WITHIN_MS,
	POLL_EVERY_MS,
	REOPEN_DELAYS_MS,
	openLiveData,
	type LiveStatus,
} from '../src/liveData.ts';
import { FakeEventSource } from './fakeEventSource.ts';

const latest = () => FakeEventSource.opened.at(-1)!;

// Most cases here are about the stream, not its data: it takes any.
const anything = (body: unknown): body is unknown => typeof body !== 'symbol';

function start(
	fetchFn: typeof fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))) as never,
	isData: (body: unknown) => body is unknown = anything,
) {
	const data: unknown[] = [];
	const statuses: LiveStatus[] = [];
	const stop = openLiveData(
		'/api/servers/g1/collections/7',
		{ isData, onData: (value) => data.push(value), onStatus: (status) => statuses.push(status) },
		{ fetchFn, EventSourceImpl: FakeEventSource as unknown as typeof EventSource },
	);
	return { data, statuses, stop };
}

const answering = (status: number, body: unknown = {}) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;

beforeEach(() => {
	FakeEventSource.opened = [];
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('openLiveData', () => {
	it("opens the data's stream and is live with each page it sends", () => {
		const { data, statuses } = start();
		expect(latest().url).toBe('/api/servers/g1/collections/7/events');

		latest().send('page', { members: 1 });
		latest().send('page', { members: 2 });

		expect(data).toEqual([{ members: 1 }, { members: 2 }]);
		expect(statuses).toEqual(['connecting', 'live']);
	});

	it('says the bot is restarting while the stream reconnects, and is live again with the next page', () => {
		const { statuses } = start();
		latest().send('page', {});

		latest().send('restarting');
		latest().fail();
		latest().fail();
		latest().fail();
		latest().send('page', {});

		expect(statuses).toEqual(['connecting', 'live', 'restarting', 'live']);
		expect(FakeEventSource.opened).toHaveLength(1);
	});

	it('says it is reconnecting while the browser retries the stream', () => {
		const { statuses } = start();
		latest().send('page', {});

		latest().fail();

		expect(statuses).toEqual(['connecting', 'live', 'reconnecting']);
	});

	it('opens a new stream, after a wait, once one has closed for good', async () => {
		start();
		latest().fail(true);

		await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS[0] - 1);
		expect(FakeEventSource.opened).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(FakeEventSource.opened).toHaveLength(2);
	});

	it(`loads the data every 30 s after ${FAILURES_BEFORE_POLLING} failures running, and keeps trying the stream`, async () => {
		const fetchFn = answering(200, { members: 'polled' });
		const { data, statuses } = start(fetchFn);
		for (let i = 0; i < FAILURES_BEFORE_POLLING; i++) {
			latest().fail(true);
			await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS[i]!);
		}

		expect(statuses.at(-1)).toBe('polling');
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/g1/collections/7', { cache: 'no-store' });
		expect(data).toEqual([{ members: 'polled' }]);
		await vi.advanceTimersByTimeAsync(POLL_EVERY_MS);
		expect(fetchFn).toHaveBeenCalledTimes(2);
		// Tried again meanwhile, at most a minute apart.
		const opened = FakeEventSource.opened.length;
		let waited = 0;
		while (FakeEventSource.opened.length === opened) {
			await vi.advanceTimersByTimeAsync(1000);
			waited += 1000;
		}
		expect(waited).toBeLessThanOrEqual(REOPEN_DELAYS_MS.at(-1)!);

		latest().send('page', { members: 'live' });
		const polls = vi.mocked(fetchFn).mock.calls.length;
		await vi.advanceTimersByTimeAsync(POLL_EVERY_MS * 2);

		expect(statuses.at(-1)).toBe('live');
		expect(data.at(-1)).toEqual({ members: 'live' });
		expect(fetchFn).toHaveBeenCalledTimes(polls);
	});

	it('counts a stream that opens but sends nothing as failed, as when its events are held back', async () => {
		const { statuses } = start();

		await vi.advanceTimersByTimeAsync(FIRST_PAGE_WITHIN_MS);

		expect(latest().readyState).toBe(FakeEventSource.CLOSED);
		expect(statuses).toEqual(['connecting', 'reconnecting']);
		await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS[0]);
		expect(FakeEventSource.opened).toHaveLength(2);
	});

	it.each([
		['signed-out', 'signed-out'],
		['not-found', 'not-found'],
	] as const)('stops for good on the bot ending the stream with `%s`', async (reason, status) => {
		const { statuses } = start();
		latest().send('page', {});

		latest().send('end', { reason });
		await vi.advanceTimersByTimeAsync(POLL_EVERY_MS * 4);

		expect(statuses.at(-1)).toBe(status);
		expect(latest().readyState).toBe(FakeEventSource.CLOSED);
		expect(FakeEventSource.opened).toHaveLength(1);
	});

	it.each([
		[401, 'signed-out'],
		[404, 'not-found'],
	] as const)('stops for good when polling is answered %i', async (code, status) => {
		const fetchFn = answering(code);
		const { statuses } = start(fetchFn);
		for (let i = 0; i < FAILURES_BEFORE_POLLING; i++) {
			latest().fail(true);
			await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS[i]!);
		}

		expect(statuses.at(-1)).toBe(status);
		const opened = FakeEventSource.opened.length;
		await vi.advanceTimersByTimeAsync(POLL_EVERY_MS * 4);
		expect(fetchFn).toHaveBeenCalledOnce();
		expect(FakeEventSource.opened).toHaveLength(opened);
	});

	it('stops everything when stopped', async () => {
		const fetchFn = answering(200);
		const { data, stop } = start(fetchFn);
		const first = latest();

		stop();
		first.send('page', {});
		await vi.advanceTimersByTimeAsync(POLL_EVERY_MS * 4);

		expect(first.readyState).toBe(FakeEventSource.CLOSED);
		expect(data).toEqual([]);
		expect(FakeEventSource.opened).toHaveLength(1);
		expect(fetchFn).not.toHaveBeenCalled();
	});

	describe("data this page can't show (a bot deployed since it loaded)", () => {
		const hasMembers = (body: unknown): body is { members: number } =>
			typeof body === 'object' && body !== null && typeof (body as { members?: unknown }).members === 'number';

		it('keeps what it showed, drops the stream and opens another, as for a failure', async () => {
			const { data, statuses } = start(undefined, hasMembers);
			const first = latest();
			first.send('page', { members: 1 });

			first.send('page', { rows: [] });
			first.send('page', 'not json');

			expect(data).toEqual([{ members: 1 }]);
			expect(first.readyState).toBe(FakeEventSource.CLOSED);
			expect(statuses).toEqual(['connecting', 'live', 'reconnecting']);
			await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS[0]);
			expect(FakeEventSource.opened).toHaveLength(2);
		});

		it(`stops saying it's live after ${FAILURES_BEFORE_POLLING} such pages, polling instead`, async () => {
			const { data, statuses } = start(answering(200, { rows: [] }), hasMembers);
			for (let i = 0; i < FAILURES_BEFORE_POLLING; i++) {
				latest().send('page', { rows: [] });
				await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS.at(-1)!);
			}

			expect(data).toEqual([]);
			expect(statuses).toContain('polling');
			expect(statuses).not.toContain('live');
		});

		it('ignores a poll that answers with one, and shows the next that it can', async () => {
			const fetchFn = vi
				.fn()
				.mockResolvedValueOnce(new Response(JSON.stringify({ rows: [] })))
				.mockResolvedValueOnce(new Response('<html>'))
				.mockImplementation(() =>
					Promise.resolve(new Response(JSON.stringify({ members: 3 }))),
				) as unknown as typeof fetch;
			const { data } = start(fetchFn, hasMembers);
			for (let i = 0; i < FAILURES_BEFORE_POLLING; i++) {
				latest().fail(true);
				await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS.at(-1)!);
			}
			await vi.advanceTimersByTimeAsync(POLL_EVERY_MS * 2);

			const polls = vi.mocked(fetchFn).mock.calls.length;
			expect(polls).toBeGreaterThan(2);
			expect(data).toEqual(Array.from({ length: polls - 2 }, () => ({ members: 3 })));
		});

		it("counts the next stream's errors after a restart whose new bot sent one", async () => {
			const { statuses } = start(undefined, hasMembers);
			latest().send('page', { members: 1 });
			latest().send('restarting');
			latest().send('page', { rows: [] });
			await vi.advanceTimersByTimeAsync(REOPEN_DELAYS_MS[0]);

			latest().fail();
			latest().fail();

			expect(statuses.at(-1)).toBe('polling');
		});

		it("ends as not found on an end event it can't read", () => {
			const { statuses } = start(undefined, hasMembers);
			latest().send('end', 'not json');
			expect(statuses.at(-1)).toBe('not-found');
		});
	});
});
