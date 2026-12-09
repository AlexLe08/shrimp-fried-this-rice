import { describe, expect, it, vi } from 'vitest';
import { notifyChange } from '../../src/core/liveUpdates.ts';
import { SharedReads } from '../../src/dashboard/sharedReads.ts';

// Topics persist their counts across tests, so each test uses its own.
describe('SharedReads', () => {
	it('shares a read with one that asks to reuse it, until the topic changes', async () => {
		const reads = new SharedReads<number>();
		const build = vi.fn(async () => build.mock.calls.length);

		const first = await reads.read('t:share', 'k', build, { reuse: false });
		const again = await reads.read('t:share', 'k', build, { reuse: true });
		notifyChange('t:share');
		const afterChange = await reads.read('t:share', 'k', build, { reuse: true });
		const sameChange = await reads.read('t:share', 'k', build, { reuse: true });

		expect([first, again, afterChange, sameChange]).toEqual([1, 1, 2, 2]);
	});

	it('reads afresh for one that does not ask to reuse, and keeps that read for the rest', async () => {
		const reads = new SharedReads<number>();
		const build = vi.fn(async () => build.mock.calls.length);

		await reads.read('t:fresh', 'k', build, { reuse: true });
		const fresh = await reads.read('t:fresh', 'k', build, { reuse: false });
		const shared = await reads.read('t:fresh', 'k', build, { reuse: true });

		expect([fresh, shared]).toEqual([2, 2]);
	});

	it('shares a read still under way', async () => {
		const reads = new SharedReads<string>();
		let answer!: (value: string) => void;
		const build = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));

		const first = reads.read('t:pending', 'k', build, { reuse: true });
		const second = reads.read('t:pending', 'k', build, { reuse: true });
		answer('page');

		expect(await Promise.all([first, second])).toEqual(['page', 'page']);
		expect(build).toHaveBeenCalledOnce();
	});

	it('keeps keys apart', async () => {
		const reads = new SharedReads<string>();

		const a = await reads.read('t:keys', 'g1/1/false', async () => 'a', { reuse: true });
		const b = await reads.read('t:keys', 'g1/1/true', async () => 'b', { reuse: true });

		expect([a, b]).toEqual(['a', 'b']);
		expect(reads.size).toBe(2);
	});

	it("doesn't keep a read that failed", async () => {
		const reads = new SharedReads<string>();
		const failed = reads.read('t:fails', 'k', () => Promise.reject(new Error('Discord')), { reuse: true });
		await expect(failed).rejects.toThrow('Discord');

		const next = await reads.read('t:fails', 'k', async () => 'page', { reuse: true });

		expect(next).toBe('page');
	});
});
