import { afterEach, describe, expect, it, vi } from 'vitest';
import { __listenerCountForTests, changeCount, notifyChange, onChange } from '../../src/core/liveUpdates.ts';

const stops: (() => void)[] = [];
const listen = (topic: string, listener: () => void) => {
	const stop = onChange(topic, listener);
	stops.push(stop);
	return stop;
};

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	vi.restoreAllMocks();
});

describe('live updates', () => {
	it("tells a topic's listeners, and only that topic's", () => {
		const first = vi.fn();
		const second = vi.fn();
		const other = vi.fn();
		listen('collection:1', first);
		listen('collection:1', second);
		listen('collection:2', other);

		notifyChange('collection:1');

		expect(first).toHaveBeenCalledOnce();
		expect(second).toHaveBeenCalledOnce();
		expect(other).not.toHaveBeenCalled();
	});

	it('stops telling a listener once it stops listening, and forgets an empty topic', () => {
		const listener = vi.fn();
		const stop = listen('collection:1', listener);

		stop();
		stop();
		notifyChange('collection:1');

		expect(listener).not.toHaveBeenCalled();
		expect(__listenerCountForTests('collection:1')).toBe(0);
	});

	it('tells the rest when one listener throws, and logs it', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const after = vi.fn();
		listen('collection:1', () => {
			throw new Error('closed');
		});
		listen('collection:1', after);

		expect(() => notifyChange('collection:1')).not.toThrow();

		expect(after).toHaveBeenCalledOnce();
		expect(error).toHaveBeenCalledWith('Live updates: a listener to collection:1 failed:', expect.any(Error));
	});

	it('lets a listener stop listening while being told', () => {
		const later = vi.fn();
		const stop = listen('collection:1', () => stop());
		listen('collection:1', later);

		notifyChange('collection:1');

		expect(later).toHaveBeenCalledOnce();
		expect(__listenerCountForTests('collection:1')).toBe(1);
	});
});

describe('changeCount', () => {
	it('counts each change to a topic, whether anyone listens or not, and no other topic', () => {
		const before = changeCount('collection:counted');
		const other = changeCount('collection:other');

		notifyChange('collection:counted');
		listen('collection:counted', () => {});
		notifyChange('collection:counted');

		expect(changeCount('collection:counted')).toBe(before + 2);
		expect(changeCount('collection:other')).toBe(other);
	});
});
