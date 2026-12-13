import { describe, expect, it, vi } from 'vitest';
import { notifyNewsPosted, onNewsPosted, type NewsPosted } from '../../../src/ffxiv/lodestone/newsEvents.ts';

const POSTED: NewsPosted = {
	guildId: 'g1',
	channelId: 'c1',
	messageId: 'm1',
	locale: 'na',
	category: 'topics',
	item: { id: 'a', url: 'https://na.finalfantasyxiv.com/a', title: 'A', publishedAt: 1 },
};

describe('news events', () => {
	it('tells each listener until it stops listening', () => {
		const listener = vi.fn();
		const stop = onNewsPosted(listener);
		notifyNewsPosted(POSTED);
		stop();
		notifyNewsPosted(POSTED);
		expect(listener).toHaveBeenCalledOnce();
		expect(listener).toHaveBeenCalledWith(POSTED);
	});

	it('logs a listener that throws and still tells the others', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const after = vi.fn();
		const stops = [
			onNewsPosted(() => {
				throw new Error('boom');
			}),
			onNewsPosted(after),
		];
		expect(() => notifyNewsPosted(POSTED)).not.toThrow();
		expect(after).toHaveBeenCalledOnce();
		expect(error).toHaveBeenCalledWith('Lodestone: a news listener failed:', expect.any(Error));
		for (const stop of stops) stop();
		error.mockRestore();
	});
});
