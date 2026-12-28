import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBotLoad } from '../src/useBotLoad.ts';

afterEach(cleanup);

/** A load whose answers the test gives, one per call, in the order asked. */
function answers() {
	const pending: ((value: string) => void)[] = [];
	const load = vi.fn<(guild?: string) => Promise<string>>(() => new Promise((resolve) => pending.push(resolve)));
	const answer = async (call: number, value: string) => {
		await act(async () => pending[call]!(value));
	};
	return { load, answer };
}

describe('useBotLoad', () => {
	it('shows loading, then the answer', async () => {
		const { load, answer } = answers();
		const { result } = renderHook(() => useBotLoad(load, []));
		expect(result.current.loaded).toEqual({ state: 'loading' });
		await answer(0, 'ready');
		expect(result.current.loaded).toBe('ready');
		expect(load).toHaveBeenCalledTimes(1);
	});

	it('loads again when its deps change, dropping the earlier answer if it comes last', async () => {
		const { load, answer } = answers();
		const { result, rerender } = renderHook(({ guild }) => useBotLoad(() => load(guild), [guild]), {
			initialProps: { guild: 'g1' },
		});
		rerender({ guild: 'g2' });
		expect(load).toHaveBeenLastCalledWith('g2');
		await answer(1, 'g2’s');
		await answer(0, 'g1’s');
		expect(result.current.loaded).toBe('g2’s');
	});

	it('drops an answer that comes after it has gone', async () => {
		const { load, answer } = answers();
		const onLoad = vi.fn();
		const { unmount } = renderHook(() => useBotLoad(load, [], onLoad));
		unmount();
		await answer(0, 'late');
		expect(onLoad).not.toHaveBeenCalled();
	});

	it('shows loading again on retry, then loads once more', async () => {
		const { load, answer } = answers();
		const { result } = renderHook(() => useBotLoad(load, []));
		await answer(0, 'failed');
		act(() => result.current.retry());
		expect(result.current.loaded).toEqual({ state: 'loading' });
		expect(load).toHaveBeenCalledTimes(2);
		await answer(1, 'ready');
		expect(result.current.loaded).toBe('ready');
	});

	it('puts in what a save answered', async () => {
		const { load, answer } = answers();
		const { result } = renderHook(() => useBotLoad(load, []));
		await answer(0, 'loaded');
		act(() => result.current.replace('saved'));
		expect(result.current.loaded).toBe('saved');
	});

	it('runs onLoad with each answer kept, the latest render’s', async () => {
		const { load, answer } = answers();
		const first = vi.fn();
		const latest = vi.fn();
		const { rerender } = renderHook(({ onLoad }) => useBotLoad(load, [], onLoad), {
			initialProps: { onLoad: first },
		});
		rerender({ onLoad: latest });
		await answer(0, 'ready');
		expect(first).not.toHaveBeenCalled();
		expect(latest).toHaveBeenCalledWith('ready');
	});
});
