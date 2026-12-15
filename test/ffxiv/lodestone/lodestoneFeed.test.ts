import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { MAX_ANSWER_BYTES, USER_AGENT } from '../../../src/ffxiv/lodestone/lodestoneNews.ts';
import {
	LodestoneFeedError,
	feedOf,
	htmlToText,
	postBodies,
	postKey,
	readFeed,
} from '../../../src/ffxiv/lodestone/lodestoneFeed.ts';
import type { Locale } from '../../../src/ffxiv/lodestone/source.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

function fixture(name: string): string {
	return fs.readFileSync(path.join(FIXTURES, name), 'utf8');
}

const NA_NEWS = fixture('lodestone-atom-news-na-2026-12-12.xml');
const NA_TOPICS = fixture('lodestone-atom-topics-na-2026-12-12.xml');
const NA_API = JSON.parse(fixture('lodestonenews-all-na-2026-12-12.json')) as Record<string, { url: string }[]>;

describe('feedOf', () => {
	it('finds topics in the topics feed, the developers’ blog in none, the rest in news', () => {
		expect(feedOf('topics')).toBe('topics');
		expect(feedOf('developers')).toBeNull();
		for (const category of ['notices', 'maintenance', 'status', 'updates'] as const)
			expect(feedOf(category)).toBe('news');
	});
});

describe('readFeed', () => {
	it('reads every entry of both NA feeds, with its link, title and body', () => {
		const news = readFeed(NA_NEWS);
		const topics = readFeed(NA_TOPICS);
		expect(news).toHaveLength(20);
		expect(topics).toHaveLength(20);
		expect(topics[2]).toMatchObject({
			url: 'https://na.finalfantasyxiv.com/lodestone/topics/detail/' + topics[2]?.url.split('/').pop(),
			title: 'Starlight Celebration Begins December 17!',
		});
		// The entities are decoded twice over (the feed's, then the HTML's).
		expect(topics[2]?.body).toContain("it's time once more for the Starlight Celebration!");
		expect(news.map((entry) => entry.title)).toContain(
			'Actions Taken Against In-Game RMT & Other Illicit Activities (Dec. 10)',
		);
	});

	it('takes the alternate link, not the image enclosure before it', () => {
		for (const entry of readFeed(NA_TOPICS))
			expect(entry.url).toMatch(/^https:\/\/na\.finalfantasyxiv\.com\/lodestone\/topics\/detail\//);
	});

	it("matches the news API's items by URL: every topic, and the newest notices", () => {
		const bodies = new Set([...readFeed(NA_NEWS), ...readFeed(NA_TOPICS)].map((entry) => postKey(entry.url)));
		const matched = (category: string) => (NA_API[category] ?? []).filter((item) => bodies.has(postKey(item.url)));
		expect(matched('topics')).toHaveLength(20);
		// news.xml lists the newest 20 of four categories together, so older
		// notices have left it: a post is read as it comes, while it's there.
		expect(matched('notices')).toEqual(NA_API['notices']?.slice(0, 6));
	});

	it('reads a CDATA body and a summary when there is no content, and leaves out an entry without a link', () => {
		const xml = `<feed>
			<entry><title>A</title><link href="https://x.test/a"/><content type="html"><![CDATA[<p>One &amp; two</p>]]></content></entry>
			<entry><title>B</title><link rel="alternate" href="https://x.test/b"/><summary>&lt;p&gt;Three&lt;/p&gt;</summary></entry>
			<entry><title>C</title><content>no link</content></entry>
		</feed>`;
		expect(readFeed(xml)).toEqual([
			{ url: 'https://x.test/a', title: 'A', body: 'One & two' },
			{ url: 'https://x.test/b', title: 'B', body: 'Three' },
		]);
	});

	it('reads text mixed with several CDATA sections', () => {
		const xml =
			'<entry><link href="https://x.test/a"/><content>&lt;p&gt;One&lt;/p&gt;<![CDATA[<p>two &amp; </p>]]><![CDATA[<p>three</p>]]></content></entry>';
		expect(readFeed(xml)[0]?.body).toBe('One\ntwo &\nthree');
	});

	it('reads nothing from something that is not a feed', () => {
		expect(readFeed('<html><body>Not found</body></html>')).toEqual([]);
	});
});

describe('htmlToText', () => {
	it('puts blocks and breaks on their own lines, drops tags and collapses spaces', () => {
		expect(
			htmlToText('<p>One<br>two</p><ul><li>a&nbsp; b</li><li>&#8212;</li></ul><script>x()</script><b>end</b>'),
		).toBe('One\ntwo\na b\n—\nend');
	});

	it('puts table cells on their own lines', () => {
		expect(htmlToText('<table><tr><th>Start</th><td>December 4, 2026</td></tr></table>')).toBe(
			'Start\nDecember 4, 2026',
		);
	});
});

describe('postKey', () => {
	it('drops a query, fragment and trailing slash', () => {
		expect(postKey('https://na.finalfantasyxiv.com/lodestone/topics/detail/abc/?x=1#y')).toBe(
			'https://na.finalfantasyxiv.com/lodestone/topics/detail/abc',
		);
	});
});

describe('postBodies', () => {
	let fetchMock: Mock<typeof fetch>;

	beforeEach(() => {
		fetchMock = vi.fn<typeof fetch>(async () => new Response(NA_TOPICS, { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("asks the locale's feed with the bot's User-Agent and the caller's signal", async () => {
		const controller = new AbortController();
		const bodies = await postBodies('eu', 'topics', controller.signal);
		expect(bodies.size).toBe(20);
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe('https://eu.finalfantasyxiv.com/lodestone/news/topics.xml');
		expect(new Headers(init?.headers).get('User-Agent')).toBe(USER_AGENT);
		expect(init?.redirect).toBe('manual');
		controller.abort();
		expect(init?.signal?.aborted).toBe(true);
	});

	it('refuses a redirect, naming where it led, without following it (decision 0036)', async () => {
		fetchMock.mockResolvedValueOnce(
			new Response('', { status: 307, headers: { Location: 'https://elsewhere.example/feed.xml' } }),
		);
		await expect(postBodies('na', 'topics', new AbortController().signal)).rejects.toThrow(
			"Lodestone feed (na topics): redirected (HTTP 307) to elsewhere.example, which isn't followed",
		);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it('never asks for a locale it does not know', async () => {
		await expect(postBodies('uk' as Locale, 'news', new AbortController().signal)).rejects.toThrow(LodestoneFeedError);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('throws a feed error for an HTTP error, an answer with no entries, or a failed request', async () => {
		const signal = new AbortController().signal;
		fetchMock.mockResolvedValueOnce(new Response('gone', { status: 404 }));
		await expect(postBodies('na', 'news', signal)).rejects.toThrow('Lodestone feed (na news): HTTP 404');
		fetchMock.mockResolvedValueOnce(new Response('<html></html>', { status: 200 }));
		await expect(postBodies('na', 'news', signal)).rejects.toThrow('no entries could be read');
		fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
		await expect(postBodies('na', 'news', signal)).rejects.toThrow('the request failed');
	});

	it('gives up after 10 s without an answer', async () => {
		vi.useFakeTimers();
		fetchMock.mockImplementation(
			(_url, init) =>
				new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
		);
		const pending = postBodies('na', 'news', new AbortController().signal);
		const outcome = expect(pending).rejects.toThrow('no answer within 10 s');
		await vi.advanceTimersByTimeAsync(10_000);
		await outcome;
	});

	it("hands back the caller's own abort as it came", async () => {
		const controller = new AbortController();
		fetchMock.mockImplementation(
			(_url, init) =>
				new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
		);
		const pending = postBodies('na', 'news', controller.signal);
		controller.abort(new Error('shutting down'));
		await expect(pending).rejects.toThrow('shutting down');
	});

	it('gives up after 10 s on an answer that stalls after its headers', async () => {
		vi.useFakeTimers();
		fetchMock.mockImplementation(
			async (_url, init) =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(new TextEncoder().encode('<feed><entry>'));
							init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
						},
					}),
				),
		);
		const pending = postBodies('na', 'news', new AbortController().signal);
		const outcome = expect(pending).rejects.toThrow('no answer within 10 s');
		await vi.advanceTimersByTimeAsync(10_000);
		await outcome;
	});

	it('refuses an answer over the cap, saying so', async () => {
		fetchMock.mockResolvedValueOnce(new Response('x'.repeat(MAX_ANSWER_BYTES + 1), { status: 200 }));
		await expect(postBodies('na', 'news', new AbortController().signal)).rejects.toThrow(
			`Lodestone feed (na news): the answer is larger than ${MAX_ANSWER_BYTES} bytes`,
		);
	});
});

// A hostile or broken feed, at the size cap. Each of these took quadratic
// time before (decision 0036): minutes at this size, the whole bot stalled.
// The limit is loose so a slow machine passes; a regression takes seconds.
describe('the feed reader on hostile input', () => {
	const MB = MAX_ANSWER_BYTES;
	const quick = (read: () => unknown) => {
		const started = performance.now();
		read();
		expect(performance.now() - started).toBeLessThan(1000);
	};

	it.each([
		['unclosed entries', () => readFeed('<entry>'.repeat(MB / 7))],
		[
			'unclosed CDATA sections',
			() => readFeed(`<entry><link href="x"/><content>${'<![CDATA['.repeat(MB / 9)}</content></entry>`),
		],
		['unclosed links', () => readFeed(`<entry>${'<link '.repeat(MB / 6)}</entry>`)],
		[
			'an attribute without its closing quote, many times',
			() => readFeed(`<entry><link ${' href="x'.repeat(MB / 8)}></entry>`),
		],
		['many < with no >', () => htmlToText('<'.repeat(MB))],
		['many tags begun, none ended', () => htmlToText('<a'.repeat(MB / 2))],
		['many content openers in one entry', () => readFeed(`<entry>${'<content>'.repeat(MB / 9)}</entry>`)],
		[
			'many content openers closed at the end',
			() => readFeed(`<entry>${'<content>'.repeat(MB / 9)}</content></entry>`),
		],
		['an unclosed title', () => readFeed(`<entry><title>${'x'.repeat(MB)}</entry>`)],
		['nested entries', () => readFeed('<entry>'.repeat(MB / 14) + '</entry>'.repeat(MB / 16))],
		['an unclosed comment', () => htmlToText(`<!--${'x'.repeat(MB)}`)],
		['many closed scripts', () => htmlToText('<script>x</script>'.repeat(MB / 18))],
		['a script closing tag without its >', () => htmlToText(`<script>${'</script'.repeat(MB / 8)}`)],
		['unclosed scripts', () => htmlToText('<script>'.repeat(MB / 8))],
		['a run of slashes', () => postKey(`https://x${'/'.repeat(MB)}x`)],
	])('reads %s in linear time', (_, read) => {
		quick(read);
	});

	it('reads what a missing closing tag leaves as a reader would', () => {
		// A `<` with no `>` after it is text; a script never closed drops the rest.
		expect(htmlToText('<p>a < b</p>c <')).toBe('a < b\nc <');
		expect(htmlToText('<p>kept</p><script>dropped <p>too')).toBe('kept');
		expect(htmlToText('<p>kept</p><SCRIPT>x()</Script ><p>after</p>')).toBe('kept\nafter');
		// An entry never closed is left out; one closed before it is read.
		expect(readFeed('<entry><link href="https://x.test/a"/><content>A</content></entry><entry><content>B')).toEqual([
			{ url: 'https://x.test/a', title: '', body: 'A' },
		]);
		expect(postKey('https://x.test/a///')).toBe('https://x.test/a');
		// Spaces of any kind around an attribute's =, as before.
		expect(
			readFeed('<entry><link\n\trel =\n"alternate"\thref=\t"https://x.test/b"/><content>B</content></entry>'),
		).toEqual([{ url: 'https://x.test/b', title: '', body: 'B' }]);
	});
});
