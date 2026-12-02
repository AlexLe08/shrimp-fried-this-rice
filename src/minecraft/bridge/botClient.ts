import type { LinkReport } from './bridge.ts';
import type { ServerState } from '../serverState.ts';
import type { BotConfig } from './config.ts';
import { deriveKeys, open, parseEnvelope, seal } from './seal.ts';
import { isPlayerName } from './settings.ts';

// The helper's side of two-way chat (decision 0006; the plan's A8, "The
// helper's connection to the bot"): the Minecraft host can't be reached from
// outside, so the helper connects out and long-polls the bot's endpoint
// (src/minecraft/helperRoutes.ts) for chat to run in game. Every body is
// sealed with the bridge's keys (seal.ts), the only credential. Node's own
// fetch only, so the helper stays dependency-free.

/** Longer than the bot holds a poll (50 s), so a held poll ends on the bot's side first. */
export const REQUEST_TIMEOUT_MS = 70_000;
export const MIN_BACKOFF_MS = 1000;
export const MAX_BACKOFF_MS = 60_000;
/** The least time between polls answered with nothing, as a bot shutting down answers each at once. */
export const MIN_EMPTY_POLL_GAP_MS = 1000;
/** A report isn't held like a poll, so an answer this late means something's wrong on the way. */
export const REPORT_TIMEOUT_MS = 15_000;
/** The least time between two reports of the server's state; changes meanwhile go as one. */
export const MIN_STATE_GAP_MS = 1000;
/** How long a player waits for the bot's answer to their `!link` line before the helper answers for it. */
export const REPORT_DEADLINE_MS = 60_000;

/** Chat from Discord, for the game. */
export interface BotChat {
	kind: 'chat';
	name: string;
	text: string;
}

/** Why the helper stopped talking to the bot until it's restarted: each needs a person. */
export type StopReason =
	/** Another helper connected with this bridge's secret, and the older one stops. */
	| 'taken-over'
	/** The secret was regenerated or the bridge removed in the dashboard. */
	| 'unauthorized';

export interface BotClientOptions {
	bot: BotConfig;
	onChat: (chat: BotChat[]) => void;
	onStopped: (reason: StopReason) => void;
	/** The bridge's settings as the bot sent them, unchecked (settings.ts checks them): with each connect, and when they change. */
	onSettings?: (settings: unknown) => void;
	/** Names whose link or linked picture changed, for the helper to ask about again (linkedPictures.ts). */
	onLinkChanged?: (names: string[]) => void;
	fetch?: typeof fetch;
	now?: () => number;
	log?: (message: string) => void;
	requestTimeoutMs?: number;
}

/** What came of a `!link` report. */
export type LinkReportOutcome =
	/** The bot's answer: the text to show that player alone, and the page it sends them to, if any. */
	| { kind: 'answered'; result: string; text: string; url?: string }
	/** No answer in time, or one that can't be used: the player may try again. */
	| { kind: 'no-answer' }
	/** The bot no longer takes this helper (taken over, or its secret refused) until it's restarted. */
	| { kind: 'refused' }
	/** The helper is stopping: nothing to tell anyone. */
	| { kind: 'stopping' };

/** What came of asking for a player's linked picture. */
export type PictureLookup =
	/** The bot's answer: the picture's URL, or null for the bridge's own. */
	| { kind: 'answered'; url: string | null }
	/** No answer, for whatever reason: the helper asks again later. */
	| { kind: 'no-answer' };

export interface BotClient {
	start(): void;
	/** Sends the bot a player's `!link` line, beside the poll loop. */
	report(link: LinkReport): Promise<LinkReportOutcome>;
	/** Asks the bot for a player's linked picture as they log in, beside the poll loop. */
	lookUpPicture(join: { player: string; uuid: string }): Promise<PictureLookup>;
	/** The server's whole state for the bot (decision 0015): sent once connected, and again after each connect. */
	reportState(state: ServerState): void;
	/** Ends a poll or report under way and any wait, and resolves once the loop has ended. */
	stop(): Promise<void>;
}

type Answer =
	| { kind: 'ok'; message: unknown }
	| { kind: 'session-ended' }
	| { kind: 'clock'; botTime: number }
	| { kind: 'taken-over' }
	| { kind: 'unauthorized' }
	| { kind: 'rate-limited'; waitMs: number }
	/** `unsent` when the connection never opened, so the bot can't have acted on it. */
	| { kind: 'failed'; why: string; unsent?: true };

export function createBotClient(options: BotClientOptions): BotClient {
	const { bot } = options;
	const keys = deriveKeys(bot.secret);
	const fetchFn = options.fetch ?? fetch;
	const now = options.now ?? Date.now;
	const log = options.log ?? ((message: string) => console.error(`[mcbridge] ${message}`));
	const timeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
	// Routes resolve against it, which keeps its last segment only with a slash:
	// `…/minecraft` would send them to `…/connect`.
	const base = bot.url.endsWith('/') ? bot.url : `${bot.url}/`;

	// Stopped by the helper (shutting down), apart from refused by the bot.
	let stopped = false;
	let refused = false;
	let running: Promise<void> | null = null;
	// The poll loop's and any `!link` reports': stop ends them all.
	const inFlight = new Set<AbortController>();
	const waits = new Set<() => void>();
	// The bot's clock minus ours, learnt when it refuses our time: it accepts
	// a sealed time within 5 minutes of its own.
	let clockOffset = 0;
	// The poll loop's session, which a state report must carry.
	let liveSession: string | null = null;
	// The latest state, sent one report at a time: reports share the bridge's
	// 120 requests a minute with polls, so a burst of joins is one report, not
	// one each. `stateToSend` is set while the bot hasn't the latest.
	let latestState: ServerState | null = null;
	let stateToSend = false;
	let sendingState = false;
	let lastStateSentAt = -Infinity;

	function wait(ms: number): Promise<void> {
		return new Promise((resolve) => {
			const timer = setTimeout(done, ms);
			function done() {
				clearTimeout(timer);
				waits.delete(done);
				resolve();
			}
			waits.add(done);
		});
	}

	async function request(
		route: 'connect' | 'poll' | 'link' | 'joined' | 'state',
		message: unknown,
		limitMs = timeoutMs,
	): Promise<Answer> {
		// Sealed again for each try, so each has a new IV: the bot refuses one it has seen.
		const sent = seal(keys, 'request', { bridgeId: bot.bridge, route }, message, now() + clockOffset);
		const controller = new AbortController();
		inFlight.add(controller);
		const timer = setTimeout(() => controller.abort(), limitMs);
		let response: Response;
		let body: unknown;
		try {
			response = await fetchFn(new URL(route, base), {
				method: 'POST',
				// Required: the endpoint takes JSON only, which also keeps it clear of the dashboard's CSRF check.
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(sent),
				signal: controller.signal,
			});
			// Each read or cancelled, so its connection is let go.
			if (response.status === 429) {
				await response.body?.cancel();
				return { kind: 'rate-limited', waitMs: retryAfterMs(response) };
			}
			if (response.status === 401) {
				await response.body?.cancel();
				return { kind: 'unauthorized' };
			}
			body = await response.json().catch(() => undefined);
		} catch (error) {
			if (controller.signal.aborted) return { kind: 'failed', why: 'no answer in time' };
			return { kind: 'failed', why: describe(error), ...(neverOpened(error) && { unsent: true as const }) };
		} finally {
			clearTimeout(timer);
			inFlight.delete(controller);
		}

		// Anything not sealed for this request is someone else's: Cloudflare's
		// error pages, or a reply meant for another request.
		const envelope = parseEnvelope(body);
		if (!envelope) return { kind: 'failed', why: `HTTP ${response.status}` };
		const opened = open(keys, 'response', { bridgeId: bot.bridge, route, replyTo: sent.iv }, envelope);
		if (!opened.ok) return { kind: 'failed', why: `an answer that didn't open (HTTP ${response.status})` };

		const error = isObject(opened.message) ? opened.message['error'] : undefined;
		if (response.status === 200) return { kind: 'ok', message: opened.message };
		if (response.status === 409) return { kind: 'taken-over' };
		if (response.status === 410) return { kind: 'session-ended' };
		if (response.status === 400 && error === 'clock') return { kind: 'clock', botTime: opened.sentAt };
		return { kind: 'failed', why: `HTTP ${response.status}${typeof error === 'string' ? ` ${error}` : ''}` };
	}

	async function run(): Promise<void> {
		let session: string | null = null;
		let backoffMs = 0;
		let clockFixes = 0;
		while (!stopped) {
			const askedAt = now();
			const answer = await request(session ? 'poll' : 'connect', session ? { session } : {});
			if (stopped) return;
			switch (answer.kind) {
				case 'ok': {
					clockFixes = 0;
					if (session === null) {
						const given = isObject(answer.message) ? answer.message['session'] : undefined;
						if (typeof given !== 'string') {
							// A bot of another version, or a broken one: not a reason to ask again at once.
							backoffMs = nextBackoff(backoffMs);
							log(`the bot's answer had no session; trying again in ${backoffMs / 1000} s`);
							await wait(backoffMs);
							break;
						}
						backoffMs = 0;
						session = given;
						log('connected to the bot');
						const settings = isObject(answer.message) ? answer.message['settings'] : undefined;
						if (settings !== undefined) giveSettings(settings);
						// The bot forgets the state on each connect: tell it again.
						liveSession = session;
						stateToSend = latestState !== null;
						sendState();
						break;
					}
					backoffMs = 0;
					// A report that failed is tried again here, at the pace of polls.
					sendState();
					const latest = settingsIn(answer.message);
					if (latest !== undefined) giveSettings(latest);
					const changed = linkChangesIn(answer.message);
					const onLinkChanged = options.onLinkChanged;
					if (changed.length > 0 && onLinkChanged) {
						call(() => onLinkChanged(changed), 'handling changed links');
					}
					const chat = chatIn(answer.message);
					if (chat.length > 0) {
						call(() => options.onChat(chat), 'handling chat from the bot');
					} else if (latest === undefined && changed.length === 0 && now() - askedAt < MIN_EMPTY_POLL_GAP_MS) {
						// A poll is held until there's something, so nothing at once means the bot is closing.
						await wait(MIN_EMPTY_POLL_GAP_MS - (now() - askedAt));
					}
					break;
				}
				case 'session-ended':
					// The lease lapsed, or the bot restarted: connect again at once.
					session = null;
					liveSession = null;
					break;
				case 'clock':
					clockOffset = answer.botTime - now();
					log(`this computer's clock is ${Math.round(clockOffset / 1000)} s off the bot's; correcting for it`);
					// Once is enough unless the clock is jumping: then back off rather than loop.
					if (++clockFixes > 1) {
						backoffMs = nextBackoff(backoffMs);
						await wait(backoffMs);
					}
					break;
				case 'taken-over':
				case 'unauthorized':
					refused = true;
					call(() => options.onStopped(answer.kind), 'reporting why it stopped');
					return;
				case 'rate-limited':
					log(`the bot asked to slow down; waiting ${Math.round(answer.waitMs / 1000)} s`);
					await wait(answer.waitMs);
					break;
				case 'failed':
					backoffMs = nextBackoff(backoffMs);
					log(`the bot couldn't be reached (${answer.why}); trying again in ${backoffMs / 1000} s`);
					await wait(backoffMs);
					break;
			}
		}
	}

	// The loop outlives anything a callback gets wrong: an unhandled rejection
	// would end the helper, one-way relay and all.
	function call(callback: () => void, doing: string): void {
		try {
			callback();
		} catch (error) {
			log(`${doing} failed: ${describe(error)}`);
		}
	}

	function giveSettings(settings: unknown): void {
		const onSettings = options.onSettings;
		if (onSettings) call(() => onSettings(settings), 'applying the bridge settings');
	}

	// Beside the poll loop, not through it: a report mustn't wait for a held
	// poll. The player is waiting in game, so the last try ends by
	// REPORT_DEADLINE_MS, well inside the code's 10 minutes.
	async function report(link: LinkReport): Promise<LinkReportOutcome> {
		const deadline = now() + REPORT_DEADLINE_MS;
		let backoffMs = 0;
		let clockFixed = false;
		while (!stopped) {
			// A copy taken over still reads the log: the live one reports, not both.
			if (refused) return { kind: 'refused' };
			const answer = await request('link', link, REPORT_TIMEOUT_MS);
			if (stopped) break;
			let waitMs: number;
			switch (answer.kind) {
				case 'ok': {
					const message = answer.message;
					if (isObject(message) && typeof message['result'] === 'string' && typeof message['text'] === 'string') {
						const url = linkPage(message['url']);
						return {
							kind: 'answered',
							result: message['result'],
							text: message['text'],
							...(url !== undefined && { url }),
						};
					}
					return gaveUp(link, 'an answer without text');
				}
				case 'clock':
					clockOffset = answer.botTime - now();
					// Once is enough unless the clock is jumping.
					if (clockFixed) return gaveUp(link, 'its clock keeps moving');
					clockFixed = true;
					continue;
				case 'rate-limited':
					// Polls and reports share the bridge's limit (the plan's A8): wait it out.
					waitMs = answer.waitMs;
					break;
				case 'failed':
					// Sent again only if the bot can't have seen it: it isn't idempotent,
					// so a second copy of a right code would be told "no code waiting",
					// and of a wrong one would count twice towards voiding.
					if (!answer.unsent) return gaveUp(link, answer.why);
					backoffMs = nextBackoff(backoffMs);
					waitMs = backoffMs;
					break;
				case 'unauthorized':
					log(`couldn't check ${link.player}'s !link: the bot no longer accepts this bridge's secret`);
					return { kind: 'refused' };
				default:
					// A 409 or 410, which no link answer should get.
					return gaveUp(link, answer.kind);
			}
			if (now() + waitMs + REPORT_TIMEOUT_MS > deadline) return gaveUp(link, 'no answer in time');
			await wait(waitMs);
		}
		return { kind: 'stopping' };
	}

	// Unlike a report, nobody is waiting on it and asking twice changes nothing,
	// but nothing is lost by not asking either: the player's chat keeps the
	// bridge's picture, and linkedPictures.ts asks again at their next chat
	// after a minute. So one try, beside the poll loop like a report, and one
	// more only to correct the clock.
	async function lookUpPicture(join: { player: string; uuid: string }): Promise<PictureLookup> {
		for (let tries = 0; tries < 2 && !stopped && !refused; tries++) {
			const answer = await request('joined', join, REPORT_TIMEOUT_MS);
			// Stopping aborted it: not a failure worth a log line.
			if (stopped) break;
			if (answer.kind === 'clock') {
				clockOffset = answer.botTime - now();
				continue;
			}
			if (answer.kind === 'ok') {
				const url = isObject(answer.message) ? answer.message['url'] : undefined;
				if (url === null || (typeof url === 'string' && isHttps(url))) return { kind: 'answered', url };
				log(`the bot's answer for ${join.player}'s picture had no picture in it`);
			} else if (answer.kind === 'failed') {
				log(`couldn't ask the bot for ${join.player}'s picture (${answer.why})`);
			}
			// Refusals reach the poll loop too, which alerts once; a 429 waits for the next ask.
			break;
		}
		return { kind: 'no-answer' };
	}

	// Beside the poll loop, like a report, never awaited by it. Nobody waits on
	// it, and the next state replaces it, so a failure isn't retried on its own
	// timer: the next poll answer tries again.
	function sendState(): void {
		if (sendingState || !stateToSend || latestState === null || liveSession === null || stopped || refused) return;
		sendingState = true;
		void (async () => {
			let again = false;
			try {
				// Changes further apart than a round trip would each be a request:
				// a burst of joins could use up the bridge's limit and hold up polls.
				const gap = MIN_STATE_GAP_MS - (now() - lastStateSentAt);
				if (gap > 0) await wait(gap);
				// Still wanted afterwards: the latest is read now, and what's missing
				// (a session) has it sent when it's back.
				if (stopped || refused || liveSession === null || latestState === null) return;
				const message = { session: liveSession, ...latestState };
				stateToSend = false;
				lastStateSentAt = now();
				for (let tries = 0; tries < 2; tries++) {
					const answer = await request('state', message, REPORT_TIMEOUT_MS);
					if (stopped) return;
					if (answer.kind === 'clock') {
						clockOffset = answer.botTime - now();
						continue;
					}
					if (answer.kind === 'ok') {
						// A newer state came while this one was on its way.
						again = stateToSend;
					} else {
						stateToSend = true;
						// Sent with a session that has since been replaced (the poll
						// loop reconnected meanwhile): the new one needs it now, not at
						// the next poll answer, up to 50 s away.
						again = message.session !== liveSession;
						if (answer.kind === 'failed') log(`couldn't tell the bot the server's state (${answer.why})`);
					}
					// Refusals and lapsed sessions reach the poll loop too, which handles them.
					return;
				}
				stateToSend = true;
			} finally {
				sendingState = false;
				if (again) sendState();
			}
		})().catch((error: unknown) => log(`telling the bot the server's state failed: ${describe(error)}`));
	}

	function gaveUp(link: LinkReport, why: string): LinkReportOutcome {
		log(`couldn't check ${link.player}'s !link with the bot (${why})`);
		return { kind: 'no-answer' };
	}

	return {
		start() {
			if (running || stopped || refused) return;
			running = run().catch((error: unknown) => log(`the connection to the bot stopped: ${describe(error)}`));
		},
		report,
		lookUpPicture,
		reportState(state) {
			latestState = state;
			stateToSend = true;
			sendState();
		},
		async stop() {
			stopped = true;
			for (const controller of inFlight) controller.abort();
			for (const done of waits) done();
			await running;
		},
	};
}

function nextBackoff(previous: number): number {
	return previous === 0 ? MIN_BACKOFF_MS : Math.min(previous * 2, MAX_BACKOFF_MS);
}

// The bot sends whole seconds; without the header, wait as after a failure.
function retryAfterMs(response: Response): number {
	const seconds = Number(response.headers.get('Retry-After'));
	return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_BACKOFF_MS) : MAX_BACKOFF_MS;
}

// The last settings message in an answer: each is complete, so only the latest matters.
function settingsIn(message: unknown): unknown {
	const messages = isObject(message) ? message['messages'] : undefined;
	if (!Array.isArray(messages)) return undefined;
	return messages.findLast((m) => isObject(m) && m['kind'] === 'settings');
}

// The longest page address a `!link` answer may carry: the dashboard's is
// under 100 characters, and the command must keep room for the text.
export const MAX_LINK_URL_LENGTH = 300;

// Only a web page: Minecraft opens `open_url` in the player's browser. A
// missing or unusable one leaves the text alone, as it still reads whole.
// Measured as sent on, after parsing: percent-encoding can make an address
// several times longer, past what the command has room for.
function linkPage(url: unknown): string | undefined {
	if (typeof url !== 'string') return undefined;
	const parsed = URL.parse(url);
	if (!parsed || !(parsed.protocol === 'https:' || parsed.protocol === 'http:')) return undefined;
	return parsed.href.length <= MAX_LINK_URL_LENGTH ? parsed.href : undefined;
}

// Names only Minecraft allows, as they're looked up again by name.
function linkChangesIn(message: unknown): string[] {
	const messages = isObject(message) ? message['messages'] : undefined;
	if (!Array.isArray(messages)) return [];
	return messages
		.filter((m) => isObject(m) && m['kind'] === 'link-changed' && isPlayerName(m['name']))
		.map((m) => (m as { name: string }).name);
}

// A webhook's avatar_url from the bot, which only ever sends https ones
// (Discord's CDN, mc-heads.net, the bundled pictures).
function isHttps(url: string): boolean {
	try {
		return new URL(url).protocol === 'https:';
	} catch {
		return false;
	}
}

// Kinds the helper doesn't know (a newer bot) are skipped, not fatal.
function chatIn(message: unknown): BotChat[] {
	const messages = isObject(message) ? message['messages'] : undefined;
	if (!Array.isArray(messages)) return [];
	return messages.filter(
		(m): m is BotChat =>
			isObject(m) && m['kind'] === 'chat' && typeof m['name'] === 'string' && typeof m['text'] === 'string',
	);
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Errors from before a connection opened: the address didn't resolve, or
// nothing took the connection. Anything later (a reset, a timeout) may come
// after the bot read the request.
const NEVER_OPENED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH']);

function neverOpened(error: unknown): boolean {
	return NEVER_OPENED.has((error as { cause?: { code?: unknown } } | null)?.cause?.code as string);
}

// The error's own words: Node's fetch errors name the cause, not the body sent.
function describe(error: unknown): string {
	const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
	const message = (error as { message?: unknown } | null)?.message;
	return [typeof message === 'string' ? message : 'error', typeof cause === 'string' ? cause : '']
		.filter(Boolean)
		.join(': ');
}
