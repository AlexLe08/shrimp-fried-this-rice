import type { Context } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { onChange } from '../core/liveUpdates.ts';

// Decision 0020's caps, in place of the per-account count for opening a
// stream, so reconnects don't use up what ticks need. A few tabs or devices
// per account; in all, enough for a busy evening in the owner's largest
// server, each stream holding a connection and re-checking its viewer with
// Discord once a minute (so at most this many member fetches a minute).
export const MAX_STREAMS_PER_ACCOUNT = 4;
export const MAX_STREAMS = 100;

// Cloudflare gives up on a response silent for 125 s (error 524).
export const KEEP_ALIVE_MS = 25_000;
export const RECHECK_MS = 60_000;
// A burst of writes (an import, a batch of ticks, a command per item) is one
// read and one event per stream, still well within the page's "about a second".
export const SEND_DELAY_MS = 250;
// EventSource's wait before reconnecting, varied per stream so the pages
// don't all reconnect in the same instant after a deploy.
export const RETRY_MIN_MS = 2_000;
export const RETRY_SPREAD_MS = 6_000;

/** Why a stream ended, sent to the page in an `end` event; the page stops reconnecting. */
export type EndReason = 'signed-out' | 'not-found';

/** What a stream shows, worked out for its viewer (decision 0020). */
export interface LiveSource {
	/** Changes to this topic (core/liveUpdates.ts) make the stream read again. */
	topic: string;
	/**
	 * What the page shows now, as JSON, or why the stream should end. `signal`
	 * aborts once the stream has ended: after an await, check it before
	 * touching the database, which shutdown closes after the streams end.
	 * `afterChange` when it reads because the topic changed, as every stream
	 * on it does together, so it may share a read made since that change
	 * (sharedReads.ts); not when the stream opens or its viewer's rights
	 * changed.
	 */
	read(signal: AbortSignal, afterChange: boolean): Promise<{ data: string } | { end: EndReason }>;
	/**
	 * Whether the viewer may still see it, once a minute: null if so, else why
	 * not; `reread` if they may but what they see has changed (usernames shown
	 * or hidden, decision 0021), which no change to the topic would tell.
	 */
	recheck(signal: AbortSignal): Promise<EndReason | 'reread' | null>;
}

interface OpenStream {
	/** Sends `restarting` and ends the stream; set once it runs. */
	restart(): void;
}

/**
 * The dashboard's open server-sent event streams (decision 0020): each sends
 * its page's data when it opens and after each change to its topic, a
 * comment every 25 s, re-checks its viewer once a minute at an offset of
 * its own, and ends with a `restarting` event at shutdown.
 */
export class LiveStreams {
	readonly #random: () => number;
	readonly #open = new Set<OpenStream>();
	readonly #perAccount = new Map<string, number>();
	#closing = false;

	constructor(random: () => number = Math.random) {
		this.#random = random;
	}

	/** How many streams are open. */
	get size(): number {
		return this.#open.size;
	}

	/** A stream for `account`'s page, or a JSON refusal past the caps or while shutting down. */
	open(c: Context, account: string, source: LiveSource): Response {
		if (this.#closing) return c.json({ error: 'restarting' }, 503);
		const count = this.#perAccount.get(account) ?? 0;
		// No Retry-After: one opens again only once one of theirs, or someone's, has closed.
		if (count >= MAX_STREAMS_PER_ACCOUNT) return c.json({ error: 'too-many-streams' }, 429);
		if (this.#open.size >= MAX_STREAMS) return c.json({ error: 'busy' }, 503);
		this.#perAccount.set(account, count + 1);
		const retry = Math.round(RETRY_MIN_MS + this.#random() * RETRY_SPREAD_MS);
		const firstCheck = this.#random() * RECHECK_MS;

		const entry: OpenStream = { restart: () => {} };
		this.#open.add(entry);
		const left = () => {
			this.#open.delete(entry);
			const remaining = (this.#perAccount.get(account) ?? 1) - 1;
			if (remaining > 0) this.#perAccount.set(account, remaining);
			else this.#perAccount.delete(account);
		};
		return streamSSE(c, (stream) => run(stream, source, { retry, firstCheck }, entry).finally(left));
	}

	/**
	 * Tells every open page the bot is restarting and ends its stream, so
	 * none holds the dashboard's shutdown grace; refuses new ones from now on.
	 */
	closeAll(): void {
		this.#closing = true;
		for (const entry of [...this.#open]) entry.restart();
	}
}

async function run(
	stream: SSEStreamingApi,
	source: LiveSource,
	timing: { retry: number; firstCheck: number },
	entry: OpenStream,
): Promise<void> {
	const ended = new AbortController();
	let finished!: () => void;
	const done = new Promise<void>((resolve) => (finished = resolve));
	// A count, as a comment and a page may be under way at once.
	let writing = 0;
	let reading = false;
	// Null unless something asked for a read while one was under way; then
	// whether that next read may share (LiveSource.read's `afterChange`).
	let readAgain: boolean | null = null;
	let first = true;
	let sendTimer: ReturnType<typeof setTimeout> | undefined;
	let checkTimer: ReturnType<typeof setTimeout> | undefined;

	const write = async (message: Parameters<SSEStreamingApi['writeSSE']>[0] | string) => {
		writing++;
		try {
			await (typeof message === 'string' ? stream.write(message) : stream.writeSSE(message));
		} finally {
			writing--;
		}
	};

	// The one way out: stops listening and its timers, then, unless the page
	// has gone, sends a last event before the stream closes.
	const finish = (last?: { event: 'end'; reason: EndReason } | { event: 'restarting' }) => {
		if (ended.signal.aborted) return;
		ended.abort();
		stopListening();
		clearTimeout(sendTimer);
		clearTimeout(checkTimer);
		clearInterval(keepAlive);
		if (!last || stream.aborted) return finished();
		const data = last.event === 'end' ? JSON.stringify({ reason: last.reason }) : '';
		void write({ event: last.event, data }).finally(finished);
	};

	const send = async (afterChange: boolean) => {
		if (reading) {
			// Read again after this one, sharing only if everything that asked
			// was a change: a viewer's changed rights no other stream reflects.
			readAgain = (readAgain ?? true) && afterChange;
			return;
		}
		reading = true;
		let shared = afterChange;
		try {
			for (;;) {
				const snapshot = await source.read(ended.signal, shared);
				if (ended.signal.aborted) return;
				if ('end' in snapshot) return finish({ event: 'end', reason: snapshot.end });
				await write({ event: 'page', data: snapshot.data, ...(first && { retry: timing.retry }) });
				first = false;
				if (readAgain === null || ended.signal.aborted) break;
				shared = readAgain;
				readAgain = null;
			}
		} catch (error) {
			console.error('Dashboard: a live stream failed to read its page; ending it:', error);
			// No event: the page reconnects after its retry and reads afresh.
			finish();
		} finally {
			reading = false;
		}
	};

	const stopListening = onChange(source.topic, () => {
		sendTimer ??= setTimeout(() => {
			sendTimer = undefined;
			void send(true);
		}, SEND_DELAY_MS);
	});

	// Skipped while a page is being written: that write is no silence, and a
	// slow browser's comments would otherwise queue up behind it.
	const keepAlive = setInterval(() => {
		if (writing === 0) void write(': keep-alive\n\n');
	}, KEEP_ALIVE_MS);

	const recheck = async () => {
		checkTimer = undefined;
		try {
			const reason = await source.recheck(ended.signal);
			if (reason === 'reread') void send(false);
			else if (reason) return finish({ event: 'end', reason });
		} catch (error) {
			console.error('Dashboard: a live stream failed to re-check its viewer:', error);
		}
		if (!ended.signal.aborted) checkTimer = setTimeout(() => void recheck(), RECHECK_MS);
	};
	checkTimer = setTimeout(() => void recheck(), timing.firstCheck);

	stream.onAbort(() => finish());
	entry.restart = () => finish({ event: 'restarting' });

	await send(false);
	await done;
}
