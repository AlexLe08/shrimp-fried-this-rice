import type { Answer, CollectionsProblem, TickBatch, TickResult } from './collections.ts';

// The account may make 30 writes a minute (USER_DISCORD_CHECKS_PER_MINUTE in
// the bot, decision 0039; its reads, the stream's reloads, are counted apart):
// a batch every 5 s at most is 12 of them, leaving room for a second tab and
// other saves.
export const BATCH_EVERY_MS = 5_000;
// A tick waits this long for the next ones, so a run of them is one batch.
export const BATCH_AFTER_MS = 1_000;

// The batch can't be saved and nothing later would be: stop taking ticks.
const FINAL: readonly CollectionsProblem[] = ['signed-out', 'not-found', 'timed-out'];

export type TickNotice = { problem: CollectionsProblem } | { skipped: number };

export interface TickState {
	/** The member's own ticks the page shows over the bot's data: item id → has it. */
	overlay: ReadonlyMap<number, boolean>;
	/** Why the last batch was undone, or how many of its items had been deleted. */
	notice: TickNotice | null;
	/** Ticking has stopped for good: signed out, the collection gone, or in timeout. */
	closed: boolean;
}

export type SendTicks = (batch: TickBatch) => Promise<Answer<TickResult>>;

/**
 * The signed-in member's ticks on their way to the bot. Each shows on the
 * page at once; they go in batches naming only what changed, so a change
 * made meanwhile elsewhere (a command, another tab) isn't undone. A batch
 * that fails is undone on the page, with the reason. One that's saved stays
 * shown until the bot's next data, which has it, so it doesn't flicker back.
 */
export class TickQueue {
	readonly #send: SendTicks;
	readonly #now: () => number;
	#pending = new Map<number, boolean>();
	#inFlight = new Map<number, boolean>();
	#saved = new Map<number, boolean>();
	#lastSentAt = -Infinity;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#state: TickState = { overlay: new Map(), notice: null, closed: false };
	readonly #listeners = new Set<() => void>();

	constructor(send: SendTicks, now: () => number = Date.now) {
		this.#send = send;
		this.#now = now;
	}

	/** For useSyncExternalStore: the same object until something changes. */
	readonly getState = (): TickState => this.#state;

	readonly subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	};

	/** The member ticks or unticks an item in their own column. */
	set(itemId: number, has: boolean): void {
		if (this.#state.closed) return;
		this.#pending.set(itemId, has);
		this.#update({ notice: null });
		this.#schedule();
	}

	/** The bot's data has arrived: saved ticks are in it now. */
	dataArrived(): void {
		if (this.#saved.size === 0) return;
		this.#saved = new Map();
		this.#update();
	}

	/**
	 * Sends what's waiting now, for a page being hidden or closed. Alongside a
	 * batch still under way if there is one: the page may not live to see it end.
	 */
	flushNow(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		void this.#sendPending();
	}

	#schedule(): void {
		if (this.#timer !== undefined || this.#inFlight.size > 0 || this.#pending.size === 0) return;
		const wait = Math.max(BATCH_AFTER_MS, this.#lastSentAt + BATCH_EVERY_MS - this.#now());
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.#sendPending();
		}, wait);
	}

	async #sendPending(): Promise<void> {
		if (this.#pending.size === 0 || this.#state.closed) return;
		const batch = this.#pending;
		this.#pending = new Map();
		for (const [id, has] of batch) this.#inFlight.set(id, has);
		this.#lastSentAt = this.#now();

		const answer = await this.#send({
			obtained: [...batch].filter(([, has]) => has).map(([id]) => id),
			missing: [...batch].filter(([, has]) => !has).map(([id]) => id),
		});

		for (const [id, has] of batch) {
			if (this.#inFlight.get(id) === has) this.#inFlight.delete(id);
		}
		if (answer.ok) {
			for (const [id, has] of batch) this.#saved.set(id, has);
			this.#update({ notice: answer.value.skipped > 0 ? { skipped: answer.value.skipped } : null });
		} else if (FINAL.includes(answer.problem)) {
			this.#pending = new Map();
			this.#inFlight = new Map();
			this.#update({ notice: { problem: answer.problem }, closed: true });
		} else if (answer.problem === 'not-joined') {
			// Taken out meanwhile: every tick waiting would be refused too. Not
			// closed, as the member may join again.
			this.#pending = new Map();
			this.#update({ notice: { problem: answer.problem } });
		} else {
			this.#update({ notice: { problem: answer.problem } });
		}
		this.#schedule();
	}

	#update(change: Partial<Omit<TickState, 'overlay'>> = {}): void {
		// Later wins: saved, then under way, then not yet sent.
		const overlay = new Map([...this.#saved, ...this.#inFlight, ...this.#pending]);
		this.#state = { ...this.#state, ...change, overlay };
		for (const listener of this.#listeners) listener();
	}
}
