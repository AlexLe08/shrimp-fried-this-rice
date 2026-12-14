import { USER_AGENT } from './lodestoneNews.ts';
import { isLocale, type Category, type Locale } from './source.ts';

// The bodies of Lodestone posts, which Lodestone News doesn't give (C0), from
// Square Enix's own Atom feeds, for `auto` mode (C5) to read an
// announcement's times in (decision 0032). Matched to the news by the post's
// URL, which is the same in both.
//
// Read with a few regular expressions rather than an XML parser, which would
// be a new dependency (the owner's call): the feed is generated, flat and the
// same every time, and the bot needs only each entry's link and content. If
// Square Enix changes it, entries go unread and their posts keep the Create
// event button, as for any post the bot can't read times in.

/** The two feeds: notices, maintenance, status and updates in `news`; topics in `topics`. */
export type Feed = 'news' | 'topics';

const TIMEOUT_MS = 10_000;

/** The feed a category's posts are in; the developers' blog is in neither. */
export function feedOf(category: Category): Feed | null {
	if (category === 'topics') return 'topics';
	if (category === 'developers') return null;
	return 'news';
}

export function feedUrl(locale: Locale, feed: Feed): string {
	return `https://${locale}.finalfantasyxiv.com/lodestone/news/${feed}.xml`;
}

/** A feed couldn't be read, and why; the caller logs it and leaves the posts their button. */
export class LodestoneFeedError extends Error {
	constructor(locale: string, feed: Feed, reason: string, options?: ErrorOptions) {
		super(`Lodestone feed (${locale} ${feed}): ${reason}`, options);
	}
}

export interface FeedEntry {
	url: string;
	title: string;
	/** The post's text, a line per paragraph, list item or line break. */
	body: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// Named entities the posts use, and numeric ones; any other is left as written.
function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
		if (name.startsWith('#')) {
			const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
			return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
		}
		return ENTITIES[name.toLowerCase()] ?? whole;
	});
}

// An element's text as XML gives it: escaped once, in CDATA sections, or
// both; each section is escaped first, so the whole is decoded once.
function xmlText(raw: string): string {
	const escaped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_whole, text: string) =>
		text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
	);
	return decodeEntities(escaped);
}

/** A post's HTML as plain text: tags dropped, a line break for each block, spaces collapsed. */
export function htmlToText(html: string): string {
	const text = html
		.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
		.replace(/<br\b[^>]*>/gi, '\n')
		.replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|table|blockquote|dt|dd|dl|section|hr)\b[^>]*>/gi, '\n')
		.replace(/<[^>]*>/g, '');
	return decodeEntities(text)
		.split('\n')
		.map((line) => line.replace(/[\s ]+/g, ' ').trim())
		.filter((line) => line !== '')
		.join('\n');
}

function attribute(tag: string, name: string): string | undefined {
	const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
	return match ? decodeEntities(match[1] ?? '') : undefined;
}

/** The feed's entries with a link and a body; one without either is left out. Pure. */
export function readFeed(xml: string): FeedEntry[] {
	const entries: FeedEntry[] = [];
	for (const [, entry = ''] of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)) {
		const link = [...entry.matchAll(/<link\b[^>]*>/g)]
			.map(([tag]) => tag)
			.find((tag) => (attribute(tag, 'rel') ?? 'alternate') === 'alternate');
		const url = link ? attribute(link, 'href') : undefined;
		const html =
			/<content\b[^>]*>([\s\S]*?)<\/content>/.exec(entry)?.[1] ??
			/<summary\b[^>]*>([\s\S]*?)<\/summary>/.exec(entry)?.[1];
		if (!url || html === undefined) continue;
		const title = /<title\b[^>]*>([\s\S]*?)<\/title>/.exec(entry)?.[1];
		entries.push({
			url,
			title: title === undefined ? '' : xmlText(title).trim(),
			body: htmlToText(xmlText(html)),
		});
	}
	return entries;
}

/** A post's URL as both sources can be compared by: no query, fragment or trailing slash. */
export function postKey(url: string): string {
	return url.replace(/[?#].*$/, '').replace(/\/+$/, '');
}

/** The feed's post bodies by `postKey`; throws `LodestoneFeedError` when it can't be read. */
export async function postBodies(locale: Locale, feed: Feed, signal: AbortSignal): Promise<Map<string, string>> {
	// The locale goes into the host name: never one the bot doesn't know.
	if (!isLocale(locale)) throw new LodestoneFeedError(String(locale), feed, 'not a Lodestone locale');
	// setTimeout rather than AbortSignal.timeout, which fake timers can't advance.
	const timeout = new AbortController();
	const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
	let xml: string;
	try {
		const response = await fetch(feedUrl(locale, feed), {
			headers: { 'User-Agent': USER_AGENT, Accept: 'application/atom+xml, application/xml' },
			signal: AbortSignal.any([signal, timeout.signal]),
		});
		if (!response.ok) {
			await response.body?.cancel();
			throw new LodestoneFeedError(locale, feed, `HTTP ${response.status}`);
		}
		xml = await response.text();
	} catch (error) {
		if (signal.aborted) throw signal.reason;
		if (error instanceof LodestoneFeedError) throw error;
		const reason = timeout.signal.aborted ? `no answer within ${TIMEOUT_MS / 1000} s` : 'the request failed';
		throw new LodestoneFeedError(locale, feed, reason, { cause: error });
	} finally {
		clearTimeout(timer);
	}
	const entries = readFeed(xml);
	// An answer with no entries read is the feed changing shape, not a quiet day: it always lists 20.
	if (entries.length === 0) throw new LodestoneFeedError(locale, feed, 'no entries could be read');
	return new Map(entries.map((entry) => [postKey(entry.url), entry.body]));
}
