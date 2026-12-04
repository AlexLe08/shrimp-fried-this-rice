import { randomBytes } from 'node:crypto';
import type { ServerState } from './serverState.ts';

// What the bot holds for each paired helper between its long polls (the
// plan's A8, "The helper's connection to the bot"): who holds the bridge's
// lease, the messages waiting for it, and the poll it has open. Memory only:
// a restart drops all of it, and the helper connects again.

/**
 * How long a poll is held before it's answered with no messages: inside
 * Cloudflare's 125 s limit on an answer (error 524) and the lease below.
 */
export const POLL_HOLD_MS = 50_000;
/** A session lapses this long after its last poll ended, with none open. */
export const LEASE_MS = 60_000;
/** How long a message waits for the helper's next poll before it's dropped. */
export const MESSAGE_HOLD_MS = 30_000;
// 5 a second for 30 s, the most the relay lets into the game (A8e), with room.
export const MAX_HELD_MESSAGES = 200;
// Keeps one answer's sealed body small; the rest go with the next poll.
export const MAX_MESSAGES_PER_POLL = 50;
/**
 * How long after the bot starts a bridge with no live session counts as its
 * helper being away (decision 0018): helpers reconnect after a deploy within
 * their longest wait between tries, 60 s, so a deploy marks nothing.
 */
export const AWAY_AFTER_START_MS = 2 * 60_000;

export type PollResult =
	| { kind: 'messages'; messages: unknown[] }
	/** Another helper connected with this bridge's secret since: this one stops. */
	| { kind: 'taken-over' }
	/** The session lapsed, or the bot restarted since: the helper connects again. */
	| { kind: 'session-ended' };

interface HeldPoll {
	session: string;
	answer: (result: PollResult) => void;
}

interface BridgeState {
	session: string | null;
	leaseEndsAt: number;
	held: HeldPoll | null;
	queue: { message: unknown; expiresAt: number }[];
	/** The Minecraft server's state as its helper last reported it, since its session began (decision 0015). */
	server: ReportedState | null;
	/**
	 * When the helper first reported the server down since it last reported
	 * it up: kept across sessions, so a helper reconnecting mid-outage doesn't
	 * start a new one (decision 0016 explains the ⛔ once per outage).
	 */
	downSince: number | null;
	/**
	 * When the helper first reported chat not reaching the game with the
	 * server up, since it last reported anything else: kept across sessions
	 * like downSince (decision 0018), but a new run of the server, which
	 * starts unknown, is a new outage.
	 */
	chatOffSince: number | null;
}

/** A server's state, when the bot took it, and when the helper sealed it (to drop a report that arrives late). */
export interface ReportedState extends ServerState {
	at: number;
	sentAt: number;
}

export class HelperHub {
	readonly #now: () => number;
	readonly #startedAt: number;
	readonly #bridges = new Map<string, BridgeState>();
	#closed = false;

	constructor(now: () => number = Date.now) {
		this.#now = now;
		this.#startedAt = now();
	}

	/**
	 * Starts a session for the bridge, taking the lease over from any other: a
	 * helper restarted after a crash needn't wait for its old lease to lapse,
	 * and the older of two copies is the one that stops.
	 */
	connect(bridgeId: string): string {
		const state = this.#state(bridgeId);
		state.held?.answer({ kind: 'taken-over' });
		state.session = randomBytes(16).toString('base64url');
		state.leaseEndsAt = this.#now() + LEASE_MS;
		// Unknown until this helper reports, which it does once connected: the
		// last one's may be from another copy, or from before a gap.
		state.server = null;
		return state.session;
	}

	/**
	 * Keeps a helper's report of its server's state, replacing the last, from
	 * the session that holds the lease only: the older of two copies, or one
	 * whose session lapsed, would otherwise overwrite the live one's. A report
	 * sealed before the one kept arrived late, and is dropped (`older`).
	 */
	reportState(
		bridgeId: string,
		session: string,
		server: ServerState,
		sentAt: number,
	): 'kept' | 'older' | Exclude<PollResult['kind'], 'messages'> {
		const state = this.#bridges.get(bridgeId);
		if (!state || state.session !== session) {
			return state && this.#isLive(state) ? 'taken-over' : 'session-ended';
		}
		if (!this.#isLive(state)) return 'session-ended';
		if (state.server && sentAt < state.server.sentAt) return 'older';
		state.server = { ...server, at: this.#now(), sentAt };
		if (server.up === false) state.downSince ??= this.#now();
		else if (server.up === true) state.downSince = null;
		if (server.up === true && server.chat === false) state.chatOffSince ??= this.#now();
		else state.chatOffSince = null;
		return 'kept';
	}

	/**
	 * The server's state as last reported, or null for unknown: none reported
	 * since the session began, or no live session to vouch for it (decision
	 * 0015 marks chat only on what it knows).
	 */
	stateOf(bridgeId: string): ReportedState | null {
		const state = this.#bridges.get(bridgeId);
		return state && this.#isLive(state) ? state.server : null;
	}

	/**
	 * When the server's current outage began, as its helper reported it, or
	 * null unless it's reported down now (so never while the state is unknown).
	 */
	downSince(bridgeId: string): number | null {
		return this.stateOf(bridgeId)?.up === false ? (this.#bridges.get(bridgeId)?.downSince ?? null) : null;
	}

	/**
	 * Since when chat hasn't reached the game though the server is up, as its
	 * helper reported it (decision 0018), or null unless it's reported so now.
	 */
	chatOffSince(bridgeId: string): number | null {
		const server = this.stateOf(bridgeId);
		return server?.up === true && server.chat === false ? (this.#bridges.get(bridgeId)?.chatOffSince ?? null) : null;
	}

	/**
	 * Since when the bridge's helper has been away (decision 0018): its session
	 * lapsed, or none since the bot started, whichever came later. Null while a
	 * session is live, and for AWAY_AFTER_START_MS after the bot starts, when
	 * the bot can't tell an absent helper from one still reconnecting.
	 */
	awaySince(bridgeId: string): number | null {
		const state = this.#bridges.get(bridgeId);
		if (state && this.#isLive(state)) return null;
		if (this.#now() < this.#startedAt + AWAY_AFTER_START_MS) return null;
		// leaseEndsAt is when the last session lapsed, or 0 if there was none.
		return Math.max(this.#startedAt, state?.leaseEndsAt ?? 0);
	}

	/**
	 * Answers with the messages waiting, or holds the poll until one arrives or
	 * POLL_HOLD_MS passes. If `signal` aborts (the helper hung up), it's answered
	 * with none, leaving any message for the next poll.
	 */
	poll(bridgeId: string, session: string, signal?: AbortSignal): Promise<PollResult> {
		const state = this.#bridges.get(bridgeId);
		if (!state || state.session !== session) {
			return Promise.resolve(state && this.#isLive(state) ? { kind: 'taken-over' } : { kind: 'session-ended' });
		}
		if (!this.#isLive(state)) {
			state.session = null;
			return Promise.resolve({ kind: 'session-ended' });
		}
		// The same helper polling again while its last poll is still open here,
		// as when its connection dropped without the bot noticing.
		state.held?.answer({ kind: 'messages', messages: [] });

		// Before taking any: a helper that hung up while its request was read
		// would never get them.
		if (signal?.aborted) {
			this.#endPoll(state, session);
			return Promise.resolve({ kind: 'messages', messages: [] });
		}
		const ready = this.#take(state);
		if (ready.length > 0 || this.#closed) {
			this.#endPoll(state, session);
			return Promise.resolve({ kind: 'messages', messages: ready });
		}

		return new Promise((resolve) => {
			const timer = setTimeout(() => held.answer({ kind: 'messages', messages: [] }), POLL_HOLD_MS);
			const onAbort = () => held.answer({ kind: 'messages', messages: [] });
			const held: HeldPoll = {
				session,
				answer: (result) => {
					clearTimeout(timer);
					signal?.removeEventListener('abort', onAbort);
					if (state.held === held) state.held = null;
					this.#endPoll(state, session);
					resolve(result);
				},
			};
			signal?.addEventListener('abort', onAbort, { once: true });
			state.held = held;
		});
	}

	/**
	 * Queues a message for the bridge's helper, answering its open poll at
	 * once. False if it was dropped because too many are waiting.
	 */
	deliver(bridgeId: string, message: unknown, holdMs = MESSAGE_HOLD_MS): boolean {
		const state = this.#state(bridgeId);
		this.#dropExpired(state);
		if (state.queue.length >= MAX_HELD_MESSAGES) return false;
		state.queue.push({ message, expiresAt: this.#now() + holdMs });
		state.held?.answer({ kind: 'messages', messages: this.#take(state) });
		return true;
	}

	/**
	 * For a bridge regenerated or removed: ends its session and drops what's
	 * waiting. A held poll was opened with the old keys and would be answered
	 * with them, so without this a leaked config would get chat for up to
	 * POLL_HOLD_MS more. Answered as ended, its helper connects again and is
	 * refused.
	 */
	end(bridgeId: string): void {
		const state = this.#bridges.get(bridgeId);
		if (!state) return;
		// A fresh state, not none: the helper is away from now (decision
		// 0018), not since the bot started, or this absence could pass for one
		// already explained.
		this.#bridges.set(bridgeId, { ...this.#emptyState(), leaseEndsAt: this.#now() });
		state.session = null;
		state.queue = [];
		state.held?.answer({ kind: 'session-ended' });
	}

	/** Whether shutdown has closed it: the database may be closing too. */
	get closed(): boolean {
		return this.#closed;
	}

	/**
	 * For shutdown: answers every open poll now, and any later one at once,
	 * so the server isn't left waiting on polls held for up to 50 s.
	 */
	close(): void {
		this.#closed = true;
		for (const state of this.#bridges.values()) state.held?.answer({ kind: 'messages', messages: [] });
	}

	/** Test-only: whether the bridge has a poll held open. Not used in application code. */
	__isPollHeldForTests(bridgeId: string): boolean {
		return this.#bridges.get(bridgeId)?.held != null;
	}

	#state(bridgeId: string): BridgeState {
		let state = this.#bridges.get(bridgeId);
		if (!state) {
			state = this.#emptyState();
			this.#bridges.set(bridgeId, state);
		}
		return state;
	}

	#emptyState(): BridgeState {
		return { session: null, leaseEndsAt: 0, held: null, queue: [], server: null, downSince: null, chatOffSince: null };
	}

	// A poll held open keeps the lease, however long ago the last one ended.
	#isLive(state: BridgeState): boolean {
		return state.session !== null && (state.held?.session === state.session || this.#now() <= state.leaseEndsAt);
	}

	// The lease runs from the end of the last poll, as the plan has it.
	#endPoll(state: BridgeState, session: string): void {
		if (state.session === session) state.leaseEndsAt = this.#now() + LEASE_MS;
	}

	#take(state: BridgeState): unknown[] {
		this.#dropExpired(state);
		return state.queue.splice(0, MAX_MESSAGES_PER_POLL).map((held) => held.message);
	}

	// Not by position: a caller may hold one message longer than those before it.
	#dropExpired(state: BridgeState): void {
		const now = this.#now();
		state.queue = state.queue.filter((held) => held.expiresAt > now);
	}
}
