import { TooLargeError, readCapped } from '../../core/readCapped.ts';
import { CATEGORIES, isLocale, type LatestNews, type Locale, type NewsItem, type NewsSource } from './source.ts';

// Lodestone News (lodestonenews.com), C0's choice of source: every category
// for a locale in one request, refreshed every 10 minutes. Its terms ask for
// non-commercial use and welcome attribution (the posts credit it, C2).

const BASE_URL = 'https://lodestonenews.com/news/all';
// The answer is about 50 kB, so 10 s is ample; a hung connection shouldn't
// hold the poller's check (and every locale after it) for long.
const TIMEOUT_MS = 10_000;
// Names the bot, never its owner: no personal details go to outside services.
export const USER_AGENT = 'shrimp-fried-this-rice (Discord bot)';
// The most either Lodestone source's answer may be (decision 0036). The
// largest seen is Square Enix's topics feed, about 113 kB, and Lodestone
// News's about 50 kB: room to grow ninefold, small enough that a source gone
// wrong can't fill the bot's memory or hold its event loop long.
export const MAX_ANSWER_BYTES = 1024 * 1024;

/** The news API couldn't be read for a locale, and why; the poller logs it and tries again next time. */
export class LodestoneNewsError extends Error {
	readonly locale: string;
	constructor(locale: string, reason: string, options?: ErrorOptions) {
		super(`Lodestone News (${locale}): ${reason}`, options);
		this.locale = locale;
	}
}

/**
 * Why an answer that isn't ok is refused. A redirect is never followed
 * (decision 0036): the source could send the bot to any host, the VM's own
 * included, and neither source redirects today (checked 2026-12-15).
 */
export function refusalOf(response: Response): string {
	if (response.status < 300 || response.status >= 400) return `HTTP ${response.status}`;
	const host = URL.parse(response.headers.get('Location') ?? '', response.url || undefined)?.host;
	return `redirected (HTTP ${response.status})${host ? ` to ${host}` : ''}, which isn't followed`;
}

// Where every post and image the Lodestone publishes lives (each locale's
// site and `img.`, checked 2026-12-15). Links and images elsewhere are left
// out (decision 0036): they reach members as the post's link, its image and
// an event's location. If the Lodestone moves domain, its posts are left out
// and the warning below counts them until this is updated.
const LODESTONE_DOMAIN = 'finalfantasyxiv.com';

/** An https URL on the Lodestone's own domain, on the default port, written as the parser reads it. */
export function isLodestoneUrl(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const url = URL.parse(value);
	// The string as given is what goes out (embeds, events' descriptions), so
	// it must be the one checked: the parser drops tabs and newlines and reads
	// `\` as `/`, which a source could use to slip text past the host check.
	// Every live link was already canonical (checked 2026-12-15).
	if (url?.href !== value || url.protocol !== 'https:' || url.port !== '') return false;
	return url.hostname === LODESTONE_DOMAIN || url.hostname.endsWith(`.${LODESTONE_DOMAIN}`);
}

function timeOf(value: unknown): number | null {
	const ms = typeof value === 'string' ? Date.parse(value) : NaN;
	return Number.isFinite(ms) ? ms : null;
}

function nonEmpty(value: unknown): value is string {
	return typeof value === 'string' && value.trim() !== '';
}

/** One item, or why it's left out: it lacks what a post needs, or links off the Lodestone. */
function normalise(raw: unknown): NewsItem | 'malformed' | 'elsewhere' {
	if (typeof raw !== 'object' || raw === null) return 'malformed';
	const item = raw as Record<string, unknown>;
	const publishedAt = timeOf(item['time']);
	if (!nonEmpty(item['id']) || !nonEmpty(item['title']) || typeof item['url'] !== 'string' || publishedAt === null) {
		return 'malformed';
	}
	if (!isLodestoneUrl(item['url'])) return URL.parse(item['url'])?.protocol === 'https:' ? 'elsewhere' : 'malformed';
	const news: NewsItem = { id: item['id'], url: item['url'], title: item['title'], publishedAt };
	if (nonEmpty(item['description'])) news.description = item['description'];
	// An image elsewhere is dropped, not the item: the post reads fine without it.
	if (isLodestoneUrl(item['image'])) news.imageUrl = item['image'];
	const start = timeOf(item['start']);
	const end = timeOf(item['end']);
	// Kept even when the end comes before the start (one `de` post does): C3's
	// rules decide what such a window is worth, so hiding it here would hide why.
	if (start !== null && end !== null) news.window = { start, end };
	return news;
}

// How many items each locale's last answer left out, and how many of those linked elsewhere.
const lastLeftOut = new Map<Locale, string>();

/** The news API's answer as categories of items, leaving out (and counting) malformed items. */
function parse(locale: Locale, body: unknown): LatestNews {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		throw new LodestoneNewsError(locale, 'the answer is not an object of categories');
	}
	const answer = body as Record<string, unknown>;
	if (!CATEGORIES.some((category) => category in answer)) {
		throw new LodestoneNewsError(locale, 'the answer has none of the categories');
	}
	let leftOut = 0;
	let elsewhere = 0;
	const news = {} as LatestNews;
	for (const category of CATEGORIES) {
		const items = answer[category] ?? [];
		if (!Array.isArray(items)) throw new LodestoneNewsError(locale, `"${category}" is not a list`);
		news[category] = [];
		for (const raw of items) {
			const item = normalise(raw);
			if (typeof item === 'object') news[category].push(item);
			else {
				leftOut++;
				if (item === 'elsewhere') elsewhere++;
			}
		}
	}
	// Logged when the count changes, not on every read: a bad item stays in
	// the answer until it ages out, which would log it every 10 minutes.
	const counts = `${leftOut}/${elsewhere}`;
	if (leftOut > 0 && counts !== lastLeftOut.get(locale)) {
		console.warn(
			`Lodestone News (${locale}): left out ${leftOut} item(s) without an id, title, https URL or time,` +
				` or linking off ${LODESTONE_DOMAIN} (${elsewhere} of them)`,
		);
	}
	lastLeftOut.set(locale, counts);
	return news;
}

async function latest(locale: Locale, signal: AbortSignal): Promise<LatestNews> {
	// Locales come from the database too, where the type doesn't reach.
	if (!isLocale(locale)) throw new LodestoneNewsError(String(locale), 'not a Lodestone locale');
	// setTimeout rather than AbortSignal.timeout, which fake timers can't advance.
	const timeout = new AbortController();
	const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
	let text: string;
	try {
		const response = await fetch(`${BASE_URL}?locale=${locale}`, {
			headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
			redirect: 'manual',
			signal: AbortSignal.any([signal, timeout.signal]),
		});
		if (!response.ok) {
			// Unread, it holds the connection until garbage collection.
			await response.body?.cancel();
			throw new LodestoneNewsError(locale, refusalOf(response));
		}
		text = await readCapped(response, MAX_ANSWER_BYTES);
	} catch (error) {
		// The caller's own abort (shutdown) isn't the source failing: it goes back as it came.
		if (signal.aborted) throw signal.reason;
		if (error instanceof LodestoneNewsError) throw error;
		if (error instanceof TooLargeError) throw new LodestoneNewsError(locale, error.message);
		const reason = timeout.signal.aborted ? `no answer within ${TIMEOUT_MS / 1000} s` : 'the request failed';
		throw new LodestoneNewsError(locale, reason, { cause: error });
	} finally {
		clearTimeout(timer);
	}
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch (error) {
		throw new LodestoneNewsError(locale, 'the answer is not JSON', { cause: error });
	}
	return parse(locale, body);
}

export const lodestoneNews: NewsSource = { latest };

/** Test-only: forgets how many items each locale's last answer left out. Not used in application code. */
export function __resetLeftOutForTests(): void {
	lastLeftOut.clear();
}
