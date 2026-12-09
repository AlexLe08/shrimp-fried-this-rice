import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Answer, TickBatch, TickResult } from '../src/collections.ts';
import { BATCH_AFTER_MS, BATCH_EVERY_MS, TickQueue } from '../src/ticks.ts';

const saved = (skipped = 0): Answer<TickResult> => ({ ok: true, value: { changed: 1, skipped } });

/** A queue whose sends the test answers, one at a time, in order. */
function queueOf() {
	const batches: TickBatch[] = [];
	const answers: ((answer: Answer<TickResult>) => void)[] = [];
	const send = vi.fn((batch: TickBatch) => {
		batches.push(batch);
		return new Promise<Answer<TickResult>>((resolve) => answers.push(resolve));
	});
	const queue = new TickQueue(send, () => Date.now());
	const answer = async (value: Answer<TickResult>) => {
		answers.shift()!(value);
		await vi.advanceTimersByTimeAsync(0);
	};
	return { queue, send, batches, answer };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('TickQueue', () => {
	it('shows a tick at once and sends a run of them as one batch a second after the first', async () => {
		const { queue, batches } = queueOf();

		queue.set(1, true);
		expect(queue.getState().overlay).toEqual(new Map([[1, true]]));
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS / 2);
		queue.set(2, false);
		queue.set(3, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS / 2);

		expect(batches).toEqual([{ obtained: [1, 3], missing: [2] }]);
	});

	it(`sends at most one batch every ${BATCH_EVERY_MS / 1000} s`, async () => {
		const { queue, batches, answer } = queueOf();
		queue.set(1, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);
		await answer(saved());

		// Ticked as the first batch was saved, the moment it was sent: 5 s from then.
		queue.set(2, true);
		await vi.advanceTimersByTimeAsync(BATCH_EVERY_MS - 1);
		expect(batches).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);

		expect(batches).toEqual([
			{ obtained: [1], missing: [] },
			{ obtained: [2], missing: [] },
		]);
	});

	it("waits for a batch under way before sending the next, which has only what's changed since", async () => {
		const { queue, batches, answer } = queueOf();
		queue.set(1, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);
		queue.set(1, false);
		await vi.advanceTimersByTimeAsync(BATCH_EVERY_MS * 2);
		expect(batches).toHaveLength(1);

		await answer(saved());
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);

		expect(batches).toEqual([
			{ obtained: [1], missing: [] },
			{ obtained: [], missing: [1] },
		]);
		expect(queue.getState().overlay.get(1)).toBe(false);
	});

	it("keeps a saved tick shown until the bot's next data, which has it", async () => {
		const { queue, answer } = queueOf();
		queue.set(1, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);
		await answer(saved());
		expect(queue.getState().overlay).toEqual(new Map([[1, true]]));

		queue.dataArrived();

		expect(queue.getState().overlay).toEqual(new Map());
	});

	it('undoes a batch that failed, says why, and tries the ticks made since', async () => {
		const { queue, batches, answer } = queueOf();
		queue.set(1, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);
		queue.set(2, true);

		await answer({ ok: false, problem: 'unreachable' });

		expect(queue.getState().overlay).toEqual(new Map([[2, true]]));
		expect(queue.getState().notice).toEqual({ problem: 'unreachable' });
		expect(queue.getState().closed).toBe(false);
		await vi.advanceTimersByTimeAsync(BATCH_EVERY_MS);
		expect(batches.at(-1)).toEqual({ obtained: [2], missing: [] });
	});

	it.each(['signed-out', 'not-found', 'timed-out'] as const)(
		'stops taking ticks once refused as %s, undoing every one not saved',
		async (problem) => {
			const { queue, send, answer } = queueOf();
			queue.set(1, true);
			await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);
			queue.set(2, true);

			await answer({ ok: false, problem });
			queue.set(3, true);
			await vi.advanceTimersByTimeAsync(BATCH_EVERY_MS * 2);

			expect(queue.getState()).toEqual({ overlay: new Map(), notice: { problem }, closed: true });
			expect(send).toHaveBeenCalledOnce();
		},
	);

	it('drops every tick waiting when the member is no longer in the collection, but keeps taking ticks', async () => {
		const { queue, send, answer } = queueOf();
		queue.set(1, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);
		queue.set(2, true);

		await answer({ ok: false, problem: 'not-joined' });
		await vi.advanceTimersByTimeAsync(BATCH_EVERY_MS * 2);

		expect(queue.getState()).toEqual({ overlay: new Map(), notice: { problem: 'not-joined' }, closed: false });
		expect(send).toHaveBeenCalledOnce();
	});

	it('says how many items had been deleted meanwhile', async () => {
		const { queue, answer } = queueOf();
		queue.set(1, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);

		await answer(saved(1));

		expect(queue.getState().notice).toEqual({ skipped: 1 });
	});

	it('sends what is waiting at once when flushed, as the page hides, even alongside a batch under way', async () => {
		const { queue, batches } = queueOf();
		queue.set(1, true);
		await vi.advanceTimersByTimeAsync(BATCH_AFTER_MS);
		queue.set(2, true);

		queue.flushNow();

		expect(batches).toEqual([
			{ obtained: [1], missing: [] },
			{ obtained: [2], missing: [] },
		]);
	});

	it('tells its subscribers of each change, with a new state object', () => {
		const { queue } = queueOf();
		const listener = vi.fn();
		const unsubscribe = queue.subscribe(listener);
		const before = queue.getState();

		queue.set(1, true);
		unsubscribe();
		queue.set(2, true);

		expect(listener).toHaveBeenCalledOnce();
		expect(queue.getState()).not.toBe(before);
	});
});
