import { changeCount } from '../core/liveUpdates.ts';

interface Entry<T> {
	value: Promise<T>;
	/** The topic's `changeCount` when it was read. */
	at: number;
}

/**
 * One read shared by the streams that read after the same change. Every
 * stream on a topic hears a change at once and reads together, and each
 * otherwise rebuilds the whole page for itself on the event loop the gateway
 * and reminders share: 100 streams, 100 builds a burst. A read is reused
 * only by one that asks to (`reuse`), and only while its topic hasn't
 * changed since (core/liveUpdates.ts), so it never stands in for a page
 * load or a stream's opening read: those read afresh, names and usernames
 * Discord has answered since included. A read that fails isn't kept.
 */
export class SharedReads<T> {
	readonly #entries = new Map<string, Entry<T>>();

	/**
	 * `key` must name everything `build` depends on: the server, the
	 * collection, what the viewer may see. The last read of each key is kept,
	 * so at most one a key.
	 */
	read(topic: string, key: string, build: () => Promise<T>, { reuse }: { reuse: boolean }): Promise<T> {
		const at = changeCount(topic);
		const existing = this.#entries.get(key);
		if (reuse && existing?.at === at) return existing.value;

		const entry: Entry<T> = { value: build(), at };
		this.#entries.set(key, entry);
		entry.value.catch(() => {
			if (this.#entries.get(key) === entry) this.#entries.delete(key);
		});
		return entry.value;
	}

	/** How many reads are kept. */
	get size(): number {
		return this.#entries.size;
	}
}
