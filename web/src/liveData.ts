import { isRecord } from './api.ts';

/**
 * Where a page's live data stands, for it to show (decision 0020): a member
 * can tell a quiet page from a stale one.
 * - `connecting`: waiting for the first data.
 * - `live`: the bot's stream is sending changes.
 * - `restarting`: the bot said it's restarting (a deploy); the stream reconnects by itself.
 * - `reconnecting`: the stream failed and is being tried again.
 * - `polling`: it failed several times running; the data is loaded every 30 s
 *   and the stream tried again now and then. Not live.
 * - `signed-out` / `not-found`: final; nothing more is loaded.
 * - `outdated`: final; the bot sent data this page can't show, as after a
 *   deploy that changed it (decision 0022), which only a reload fixes.
 */
export type LiveStatus =
	'connecting' | 'live' | 'restarting' | 'reconnecting' | 'polling' | 'signed-out' | 'not-found' | 'outdated';

type FinalStatus = 'signed-out' | 'not-found' | 'outdated';

/** The states after which nothing more is loaded, so what's shown is as it was then. */
export function isFinal(status: LiveStatus): status is FinalStatus {
	return status === 'signed-out' || status === 'not-found' || status === 'outdated';
}

export const FAILURES_BEFORE_POLLING = 3;
export const POLL_EVERY_MS = 30_000;
// A stream that opens but sends nothing, as when something between holds its
// events back, counts as failed: the bot sends the page's data at once.
export const FIRST_PAGE_WITHIN_MS = 15_000;
// When the stream has closed for good (refused, or the bot unreachable), the
// waits before opening another, the last repeated. Each counts against the
// visitor's limit, not the account's (decision 0020).
export const REOPEN_DELAYS_MS = [2_000, 5_000, 10_000, 30_000, 60_000] as const;

export interface LiveDataHandlers<T> {
	/**
	 * Whether the stream's or a poll's data is a page this code can show, as
	 * `askBot` checks an answer: a bot deployed since this page loaded may send
	 * another shape. Data that isn't ends it as `outdated`.
	 */
	isData(body: unknown): body is T;
	onData(data: T): void;
	onStatus(status: LiveStatus): void;
}

export interface LiveDataDeps {
	fetchFn?: typeof fetch;
	EventSourceImpl?: typeof EventSource;
}

/**
 * Keeps a page's data current from `dataUrl`'s stream (`<dataUrl>/events`),
 * which sends the data when it opens, so every reconnect reads afresh, and
 * again after each change. Falls back to loading `dataUrl` every 30 s when
 * the stream keeps failing. Returns a function that stops it.
 */
export function openLiveData<T>(dataUrl: string, handlers: LiveDataHandlers<T>, deps: LiveDataDeps = {}): () => void {
	const fetchFn = deps.fetchFn ?? fetch;
	const Source = deps.EventSourceImpl ?? EventSource;
	let source: EventSource | null = null;
	let status: LiveStatus | null = null;
	let failures = 0;
	let stopped = false;
	let restarting = false;
	let watchdog: ReturnType<typeof setTimeout> | undefined;
	let reopenTimer: ReturnType<typeof setTimeout> | undefined;
	let pollTimer: ReturnType<typeof setInterval> | undefined;

	const setStatus = (next: LiveStatus) => {
		if (next === status) return;
		status = next;
		handlers.onStatus(next);
	};

	const stop = () => {
		stopped = true;
		source?.close();
		source = null;
		clearTimeout(watchdog);
		clearTimeout(reopenTimer);
		clearInterval(pollTimer);
	};

	const finish = (final: FinalStatus) => {
		stop();
		setStatus(final);
	};

	const poll = async () => {
		try {
			const response = await fetchFn(dataUrl, { cache: 'no-store' });
			if (stopped) return;
			if (response.status === 401) return finish('signed-out');
			if (response.status === 404) return finish('not-found');
			if (!response.ok) return;
			const data: unknown = await response.json();
			if (stopped) return;
			if (!handlers.isData(data)) return finish('outdated');
			handlers.onData(data);
		} catch {
			// The bot or the network is down, or its answer isn't JSON: the next poll tries again.
		}
	};

	const startPolling = () => {
		setStatus('polling');
		if (pollTimer !== undefined) return;
		void poll();
		pollTimer = setInterval(() => void poll(), POLL_EVERY_MS);
	};

	const failed = () => {
		failures++;
		if (failures >= FAILURES_BEFORE_POLLING) startPolling();
		else if (status !== 'restarting') setStatus('reconnecting');
	};

	const reopenLater = () => {
		const delay = REOPEN_DELAYS_MS[Math.min(failures, REOPEN_DELAYS_MS.length) - 1] ?? REOPEN_DELAYS_MS[0];
		reopenTimer = setTimeout(open, delay);
	};

	// Drops this stream, counts the failure, and opens another later.
	const giveUp = (es: EventSource) => {
		es.close();
		source = null;
		// A restart announced on this stream is over with it: the next one's errors count.
		restarting = false;
		clearTimeout(watchdog);
		failed();
		reopenLater();
	};

	const watch = (es: EventSource) => {
		clearTimeout(watchdog);
		watchdog = setTimeout(() => {
			if (source === es) giveUp(es);
		}, FIRST_PAGE_WITHIN_MS);
	};

	function open() {
		if (stopped) return;
		const es = new Source(`${dataUrl}/events`);
		source = es;
		watch(es);
		es.addEventListener('page', (event) => {
			if (source !== es) return;
			// The bot's own data in a shape this page can't show means the bot
			// changed under it: every retry and poll would fetch the same, so it
			// stops, keeping what it showed, until a reload brings the new site.
			const data = parsed((event as MessageEvent<string>).data);
			if (!handlers.isData(data)) return finish('outdated');
			clearTimeout(watchdog);
			failures = 0;
			restarting = false;
			clearInterval(pollTimer);
			pollTimer = undefined;
			setStatus('live');
			handlers.onData(data);
		});
		es.addEventListener('restarting', () => {
			if (source !== es) return;
			restarting = true;
			setStatus('restarting');
		});
		es.addEventListener('end', (event) => {
			if (source !== es) return;
			const end = parsed((event as MessageEvent<string>).data);
			finish(isRecord(end) && end['reason'] === 'signed-out' ? 'signed-out' : 'not-found');
		});
		es.addEventListener('error', () => {
			if (source !== es) return;
			if (es.readyState === Source.CLOSED) return giveUp(es);
			// The browser reconnects by itself, after the bot's retry delay. The
			// close after `restarting` was announced, so it isn't a failure.
			if (restarting) restarting = false;
			else failed();
			watch(es);
		});
	}

	setStatus('connecting');
	open();
	return stop;
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}
