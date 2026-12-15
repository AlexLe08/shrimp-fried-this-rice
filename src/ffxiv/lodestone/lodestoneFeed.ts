import { TooLargeError, readCapped } from '../../core/readCapped.ts';
import { MAX_ANSWER_BYTES, USER_AGENT, refusalOf } from './lodestoneNews.ts';
import { isLocale, type Category, type Locale } from './source.ts';

// The bodies of Lodestone posts, which Lodestone News doesn't give (C0), from
// Square Enix's own Atom feeds, for `auto` mode (C5) to read an
// announcement's times in (decision 0032). Matched to the news by the post's
// URL, which is the same in both.
//
// Read by hand rather than with an XML parser, which would be a new
// dependency (the owner's call): the feed is generated, flat and the same
// every time, and the bot needs only each entry's link and content. If Square
// Enix changes it, entries go unread and their posts keep the Create event
// button, as for any post the bot can't read times in.
//
// Every search below moves forward with indexOf and stops at a missing
// closing tag, rather than a lazy regular expression, which tries again from
// each opening and takes quadratic time on a feed full of unclosed ones: one
// synchronous read of a hostile feed would stall the whole bot (decision
// 0036). The answer is capped in size too.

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

const CDATA_OPEN = '<![CDATA[';
const CDATA_CLOSE = ']]>';
const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// An element's text as XML gives it: escaped once, in CDATA sections, or
// both; each section is escaped first, so the whole is decoded once. An
// unclosed section runs to the end, as an XML reader would refuse it anyway.
function xmlText(raw: string): string {
	let escaped = '';
	let at = 0;
	for (;;) {
		const open = raw.indexOf(CDATA_OPEN, at);
		if (open === -1) break;
		const close = raw.indexOf(CDATA_CLOSE, open + CDATA_OPEN.length);
		const end = close === -1 ? raw.length : close;
		escaped += raw.slice(at, open) + escapeXml(raw.slice(open + CDATA_OPEN.length, end));
		at = close === -1 ? raw.length : close + CDATA_CLOSE.length;
	}
	return decodeEntities(escaped + raw.slice(at));
}

const BLOCKS = new Set([
	'p',
	'div',
	'li',
	'ul',
	'ol',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'tr',
	'td',
	'th',
	'table',
	'blockquote',
	'dt',
	'dd',
	'dl',
	'section',
	'hr',
	'br',
]);
// Dropped with what's inside them, up to their closing tag.
const SKIPPED = new Set(['script', 'style']);

/** A post's HTML as plain text: tags dropped, a line break for each block, spaces collapsed. */
export function htmlToText(html: string): string {
	let text = '';
	// The text not yet copied starts at `at`; the next `<` is looked for from `from`.
	let at = 0;
	let from = 0;
	for (;;) {
		const open = html.indexOf('<', from);
		if (open === -1) break;
		// As browsers read it: a `<` not followed by a letter, `/` or `!` is text ("a < b").
		if (!/[a-zA-Z/!]/.test(html[open + 1] ?? '')) {
			from = open + 1;
			continue;
		}
		const close = html.indexOf('>', open + 1);
		// No tag can end from here on: the rest is text, its `<` kept.
		if (close === -1) break;
		text += html.slice(at, open);
		at = from = close + 1;
		const name = /^\/?([a-zA-Z][a-zA-Z0-9]*)/
			.exec(html.slice(open + 1, Math.min(close, open + 16)))?.[1]
			?.toLowerCase();
		if (name && BLOCKS.has(name)) text += '\n';
		else if (name && SKIPPED.has(name) && html[open + 1] !== '/') {
			// Searched forward from here only; with no closing tag, the rest is dropped.
			const closing = new RegExp(`</${name}`, 'gi');
			closing.lastIndex = at;
			const end = closing.exec(html)?.index ?? -1;
			const after = end === -1 ? -1 : html.indexOf('>', end);
			at = from = after === -1 ? html.length : after + 1;
		}
	}
	text += html.slice(at);
	return decodeEntities(text)
		.split('\n')
		.map((line) => line.replace(/[\s ]+/g, ' ').trim())
		.filter((line) => line !== '')
		.join('\n');
}

// An attribute's value in a tag, written `name="value"` as the feed writes them.
function attribute(tag: string, name: string): string | undefined {
	let at = 0;
	for (;;) {
		const found = tag.indexOf(name, at);
		if (found === -1) return undefined;
		at = found + name.length;
		if (!/\s/.test(tag[found - 1] ?? '')) continue;
		let i = at;
		while (/\s/.test(tag[i] ?? '')) i++;
		if (tag[i] !== '=') continue;
		i++;
		while (/\s/.test(tag[i] ?? '')) i++;
		if (tag[i] !== '"') continue;
		const end = tag.indexOf('"', i + 1);
		return end === -1 ? undefined : decodeEntities(tag.slice(i + 1, end));
	}
}

interface Element {
	/** The opening tag, attributes and all. */
	tag: string;
	inner: string;
}

const isNameEnd = (char: string | undefined) => char === undefined || /[\s/>]/.test(char);

// Each `<name …>…</name>` in order, not nested. A missing `>` or closing tag
// ends the search: none can come after, so nothing is scanned twice.
function* elements(xml: string, name: string): Generator<Element> {
	const close = `</${name}>`;
	let at = 0;
	for (;;) {
		const open = xml.indexOf(`<${name}`, at);
		if (open === -1) return;
		at = open + name.length + 1;
		if (!isNameEnd(xml[at])) continue;
		const tagEnd = xml.indexOf('>', at);
		if (tagEnd === -1) return;
		const end = xml.indexOf(close, tagEnd + 1);
		if (end === -1) return;
		yield { tag: xml.slice(open, tagEnd + 1), inner: xml.slice(tagEnd + 1, end) };
		at = end + close.length;
	}
}

// Each `<name …>` opening tag (Atom's links close themselves).
function* tags(xml: string, name: string): Generator<string> {
	let at = 0;
	for (;;) {
		const open = xml.indexOf(`<${name}`, at);
		if (open === -1) return;
		at = open + name.length + 1;
		if (!isNameEnd(xml[at])) continue;
		const tagEnd = xml.indexOf('>', at);
		if (tagEnd === -1) return;
		yield xml.slice(open, tagEnd + 1);
		at = tagEnd + 1;
	}
}

const first = <T>(items: Iterable<T>): T | undefined => {
	for (const item of items) return item;
	return undefined;
};

/** The feed's entries with a link and a body; one without either is left out. Pure. */
export function readFeed(xml: string): FeedEntry[] {
	const entries: FeedEntry[] = [];
	for (const { inner: entry } of elements(xml, 'entry')) {
		let link: string | undefined;
		for (const tag of tags(entry, 'link')) {
			if ((attribute(tag, 'rel') ?? 'alternate') === 'alternate') {
				link = tag;
				break;
			}
		}
		const url = link ? attribute(link, 'href') : undefined;
		const html = first(elements(entry, 'content'))?.inner ?? first(elements(entry, 'summary'))?.inner;
		if (!url || html === undefined) continue;
		const title = first(elements(entry, 'title'))?.inner;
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
	const query = url.search(/[?#]/);
	let end = query === -1 ? url.length : query;
	while (end > 0 && url[end - 1] === '/') end--;
	return url.slice(0, end);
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
			redirect: 'manual',
			signal: AbortSignal.any([signal, timeout.signal]),
		});
		if (!response.ok) {
			await response.body?.cancel();
			throw new LodestoneFeedError(locale, feed, refusalOf(response));
		}
		xml = await readCapped(response, MAX_ANSWER_BYTES);
	} catch (error) {
		if (signal.aborted) throw signal.reason;
		if (error instanceof LodestoneFeedError) throw error;
		if (error instanceof TooLargeError) throw new LodestoneFeedError(locale, feed, error.message);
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
