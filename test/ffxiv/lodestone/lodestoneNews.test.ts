import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
	LodestoneNewsError,
	MAX_ANSWER_BYTES,
	USER_AGENT,
	__resetLeftOutForTests,
	isLodestoneUrl,
	lodestoneNews,
} from '../../../src/ffxiv/lodestone/lodestoneNews.ts';
import { CATEGORIES, LOCALES, type Locale } from '../../../src/ffxiv/lodestone/source.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

function fixture(name: string): string {
	return fs.readFileSync(path.join(FIXTURES, name), 'utf8');
}

const NA = fixture('lodestonenews-all-na-2026-12-12.json');
const JP = fixture('lodestonenews-all-jp-2026-12-12.json');

let fetchMock: Mock<typeof fetch>;
let warn: Mock<typeof console.warn>;

function answer(body: string, init: ResponseInit = { status: 200 }): void {
	fetchMock.mockImplementation(async () => new Response(body, init));
}

function latest(locale: Locale = 'na', signal: AbortSignal = new AbortController().signal) {
	return lodestoneNews.latest(locale, signal);
}

beforeEach(() => {
	fetchMock = vi.fn<typeof fetch>(async () => new Response(NA, { status: 200 }));
	vi.stubGlobal('fetch', fetchMock);
	warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	__resetLeftOutForTests();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('the request', () => {
	it.each(LOCALES)('asks /news/all for %s', async (locale) => {
		await latest(locale);
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(fetchMock.mock.calls[0]![0]).toBe(`https://lodestonenews.com/news/all?locale=${locale}`);
	});

	it('names the bot in its User-Agent', async () => {
		await latest();
		const headers = new Headers(fetchMock.mock.calls[0]![1]!.headers);
		expect(headers.get('User-Agent')).toBe(USER_AGENT);
		expect(USER_AGENT).toMatch(/shrimp-fried-this-rice/);
	});

	it("passes a signal that follows the caller's", async () => {
		const controller = new AbortController();
		await latest('na', controller.signal);
		const signal = fetchMock.mock.calls[0]![1]!.signal!;
		expect(signal.aborted).toBe(false);
		controller.abort();
		expect(signal.aborted).toBe(true);
	});

	it('asks fetch not to follow redirects (decision 0036)', async () => {
		await latest();
		expect(fetchMock.mock.calls[0]![1]!.redirect).toBe('manual');
	});
});

describe('NA normalised', () => {
	it('gives six categories of 20, newest first', async () => {
		const news = await latest();
		expect(Object.keys(news)).toEqual([...CATEGORIES]);
		for (const category of CATEGORIES) {
			expect(news[category]).toHaveLength(20);
			const times = news[category].map((item) => item.publishedAt);
			expect(times).toEqual([...times].sort((a, b) => b - a));
		}
		expect(warn).not.toHaveBeenCalled();
	});

	it('gives maintenance windows in ms', async () => {
		const { maintenance } = await latest();
		expect(maintenance[0]).toEqual({
			id: 'b883eb06be80ed1fec998a633b1aa0d9db4f0af2',
			url: 'https://na.finalfantasyxiv.com/lodestone/news/detail/b883eb06be80ed1fec998a633b1aa0d9db4f0af2',
			title: 'COMPANION App Maintenance (Dec. 7-8): Follow-up',
			publishedAt: Date.UTC(2026, 11, 8, 8, 40),
			window: { start: Date.UTC(2026, 11, 7, 10), end: Date.UTC(2026, 11, 8, 8, 40) },
		});
		expect(maintenance.every((item) => item.window)).toBe(true);
	});

	it("gives a topic's image and description", async () => {
		const [topic] = (await latest()).topics;
		expect(topic).toMatchObject({
			id: '0ad7c02a9d727161c52ac6ebe5de2008fbca0099',
			title: 'Evercold 7-inch Vinyl Single Pre-orders Available from Square Enix Store Plus!',
			publishedAt: Date.UTC(2026, 11, 11, 7),
			imageUrl: 'https://img.finalfantasyxiv.com/t/0ad7c02a9d727161c52ac6ebe5de2008fbca0099.jpg?1796972285',
		});
		expect(topic!.description).toMatch(/^Pr/);
		expect(topic!.window).toBeUndefined();
	});

	it("keeps a developers' blog post's tag-URI ID", async () => {
		const [post] = (await latest()).developers;
		expect(post).toMatchObject({
			id: 'tag:na.finalfantasyxiv.com,2026:/blog//6.3910',
			url: 'https://na.finalfantasyxiv.com/blog/003910.html',
			publishedAt: Date.UTC(2026, 10, 5, 18, 30),
		});
		expect(post!.description).toMatch(/^Greetings, everyone!/);
	});

	it('gives notices only what they have', async () => {
		const [notice] = (await latest()).notices;
		expect(Object.keys(notice!).sort()).toEqual(['id', 'publishedAt', 'title', 'url']);
	});
});

describe('JP normalised', () => {
	it('has the same shape, its maintenance with no window', async () => {
		answer(JP);
		const news = await latest('jp');
		for (const category of CATEGORIES) expect(news[category]).toHaveLength(20);
		expect(news.maintenance[0]).toMatchObject({
			id: '278844aeb587e7a74503ab79cc93c75a350ddf55',
			url: 'https://jp.finalfantasyxiv.com/lodestone/news/detail/278844aeb587e7a74503ab79cc93c75a350ddf55',
			publishedAt: Date.UTC(2026, 11, 8, 8, 30),
		});
		expect(news.maintenance.some((item) => item.window)).toBe(false);
		expect(warn).not.toHaveBeenCalled();
	});
});

describe('refusals', () => {
	it('never fetches an unknown locale', async () => {
		await expect(latest('us' as Locale)).rejects.toThrow(new LodestoneNewsError('us', 'not a Lodestone locale'));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([404, 500])('throws on HTTP %i, naming the locale', async (status) => {
		answer('Not here', { status });
		const error = await latest('eu').catch((thrown: unknown) => thrown);
		expect(error).toBeInstanceOf(LodestoneNewsError);
		expect(error).toMatchObject({ locale: 'eu', message: `Lodestone News (eu): HTTP ${status}` });
	});

	it('refuses a redirect, naming where it led, without following it (decision 0036)', async () => {
		answer('', { status: 302, headers: { Location: 'http://169.254.169.254/latest/meta-data/' } });
		await expect(latest('eu')).rejects.toThrow(
			new LodestoneNewsError('eu', "redirected (HTTP 302) to 169.254.169.254, which isn't followed"),
		);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("names the request's own host for a relative Location", async () => {
		fetchMock.mockImplementation(async () => {
			const response = new Response('', { status: 302, headers: { Location: '/elsewhere' } });
			Object.defineProperty(response, 'url', { value: 'https://lodestonenews.com/news/all?locale=eu' });
			return response;
		});
		await expect(latest('eu')).rejects.toThrow(
			new LodestoneNewsError('eu', "redirected (HTTP 302) to lodestonenews.com, which isn't followed"),
		);
	});

	it('refuses a redirect without a Location it can read', async () => {
		answer('', { status: 301 });
		await expect(latest('eu')).rejects.toThrow(
			new LodestoneNewsError('eu', "redirected (HTTP 301), which isn't followed"),
		);
	});

	it.each([
		['HTML', '<!DOCTYPE html><html><body>Cloudflare</body></html>', 'the answer is not JSON'],
		['an empty object', '{}', 'the answer has none of the categories'],
		['an array', JSON.stringify(JSON.parse(NA).topics), 'the answer is not an object of categories'],
		['null', 'null', 'the answer is not an object of categories'],
		['a category that is not a list', JSON.stringify({ topics: [], notices: 'none' }), '"notices" is not a list'],
	])('throws on %s, naming the locale', async (_what, body, reason) => {
		answer(body);
		await expect(latest('de')).rejects.toThrow(new LodestoneNewsError('de', reason));
	});

	it('throws when the request fails, keeping why', async () => {
		const cause = new TypeError('fetch failed');
		fetchMock.mockRejectedValue(cause);
		const error = await latest('fr').catch((thrown: unknown) => thrown);
		expect(error).toMatchObject({ message: 'Lodestone News (fr): the request failed', locale: 'fr', cause });
	});

	it('refuses an answer over the size cap, naming the locale (decision 0036)', async () => {
		answer(`[${' '.repeat(MAX_ANSWER_BYTES)}]`);
		await expect(latest('eu')).rejects.toThrow(
			new LodestoneNewsError('eu', `the answer is larger than ${MAX_ANSWER_BYTES} bytes`),
		);
	});

	it('gives up after 10 s without an answer', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		fetchMock.mockImplementation(
			(_url, init) =>
				new Promise((_resolve, reject) => {
					init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
				}),
		);
		const result = latest('na').catch((thrown: unknown) => thrown);
		await vi.advanceTimersByTimeAsync(9_999);
		expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(await result).toMatchObject({
			constructor: LodestoneNewsError,
			message: 'Lodestone News (na): no answer within 10 s',
		});
	});

	it("rethrows the caller's abort as it came, not as the source failing", async () => {
		const controller = new AbortController();
		const reason = new Error('shutting down');
		fetchMock.mockImplementation(
			(_url, init) =>
				new Promise((_resolve, reject) => {
					init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
				}),
		);
		const result = latest('na', controller.signal).catch((thrown: unknown) => thrown);
		controller.abort(reason);
		expect(await result).toBe(reason);
	});

	it('treats a missing category as empty', async () => {
		answer(JSON.stringify({ topics: JSON.parse(NA).topics }));
		const news = await latest();
		expect(news.topics).toHaveLength(20);
		expect(news.maintenance).toEqual([]);
		expect(news.developers).toEqual([]);
	});
});

describe('items one at a time', () => {
	const good = {
		id: 'abc',
		url: 'https://na.finalfantasyxiv.com/lodestone/news/detail/abc',
		title: 'All Worlds Maintenance',
		time: '2026-12-10T08:00:00Z',
	};

	it('leaves out a malformed item and keeps the rest, counted in one warning', async () => {
		const noId: Partial<typeof good> = { ...good };
		delete noId.id;
		answer(
			JSON.stringify({
				notices: [
					good,
					noId,
					{ ...good, title: '' },
					{ ...good, url: undefined },
					{ ...good, time: 'yesterday' },
					{ ...good, time: null },
					'not an item',
					null,
					{ ...good, id: 'def' },
				],
			}),
		);
		const { notices } = await latest('na');
		expect(notices.map((item) => item.id)).toEqual(['abc', 'def']);
		expect(warn).toHaveBeenCalledOnce();
		expect(warn.mock.calls[0]![0]).toMatch(/^Lodestone News \(na\): left out 7 item/);
	});

	it('warns again only when the count left out changes', async () => {
		const one = JSON.stringify({ notices: [good, { ...good, title: '' }] });
		const two = JSON.stringify({ notices: [good, { ...good, title: '' }, { ...good, url: undefined }] });
		answer(one);
		await latest('na');
		await latest('na');
		expect(warn).toHaveBeenCalledOnce();
		answer(two);
		await latest('na');
		expect(warn).toHaveBeenCalledTimes(2);
		expect(warn.mock.calls[1]![0]).toMatch(/left out 2 item/);
		// A clean answer, then the bad item back, is a change each time.
		answer(JSON.stringify({ notices: [good] }));
		await latest('na');
		answer(one);
		await latest('na');
		expect(warn).toHaveBeenCalledTimes(3);
		// Counted per locale.
		await latest('eu');
		expect(warn).toHaveBeenCalledTimes(4);
	});

	it('leaves out an item whose url is not https', async () => {
		answer(
			JSON.stringify({
				notices: [
					{ ...good, url: 'http://na.finalfantasyxiv.com/lodestone/news/detail/abc' },
					{ ...good, url: 'javascript:alert(1)' },
					{ ...good, url: 'not a url' },
					good,
				],
			}),
		);
		const { notices } = await latest();
		expect(notices).toHaveLength(1);
		expect(notices[0]!.url).toBe(good.url);
	});

	it('leaves out an item linking off the Lodestone, counting it in the warning (decision 0036)', async () => {
		answer(
			JSON.stringify({
				notices: [
					good,
					{ ...good, id: 'x1', url: 'https://elsewhere.example/lodestone/news/detail/abc' },
					{ ...good, id: 'x2', url: 'https://finalfantasyxiv.com.elsewhere.example/news' },
					{ ...good, id: 'x3', title: '' },
				],
			}),
		);
		const { notices } = await latest('eu');
		expect(notices.map((item) => item.id)).toEqual(['abc']);
		expect(warn).toHaveBeenCalledOnce();
		expect(warn.mock.calls[0]![0]).toBe(
			'Lodestone News (eu): left out 3 item(s) without an id, title, https URL or time, or linking off finalfantasyxiv.com (2 of them)',
		);
	});

	it('warns again when how many linked elsewhere changes, though the total does not', async () => {
		const malformed = { ...good, id: 'm', title: '' };
		const elsewhere = { ...good, id: 'e', url: 'https://elsewhere.example/x' };
		answer(JSON.stringify({ notices: [good, malformed] }));
		await latest('na');
		answer(JSON.stringify({ notices: [good, elsewhere] }));
		await latest('na');
		expect(warn).toHaveBeenCalledTimes(2);
		expect(warn.mock.calls[1]![0]).toMatch(/\(1 of them\)$/);
	});

	it('drops an image off the Lodestone and keeps the item', async () => {
		answer(JSON.stringify({ topics: [{ ...good, image: 'https://elsewhere.example/t/abc.jpg' }] }));
		const [topic] = (await latest()).topics;
		expect(topic?.id).toBe('abc');
		expect(topic).not.toHaveProperty('imageUrl');
	});

	it('drops an image that is not https and keeps the item', async () => {
		answer(
			JSON.stringify({ topics: [{ ...good, image: 'http://img.finalfantasyxiv.com/t/abc.jpg', description: 'Hi' }] }),
		);
		const [topic] = (await latest()).topics;
		expect(topic).toEqual({
			id: 'abc',
			url: good.url,
			title: good.title,
			publishedAt: Date.UTC(2026, 11, 10, 8),
			description: 'Hi',
		});
		expect(warn).not.toHaveBeenCalled();
	});

	it('gives no window unless both times parse', async () => {
		answer(
			JSON.stringify({
				maintenance: [
					{ ...good, start: '2026-12-10T08:00:00Z', end: null },
					{ ...good, start: null, end: '2026-12-10T08:00:00Z' },
					{ ...good, start: 'soon', end: '2026-12-10T08:00:00Z' },
				],
			}),
		);
		const { maintenance } = await latest();
		expect(maintenance).toHaveLength(3);
		expect(maintenance.some((item) => item.window)).toBe(false);
	});

	it("keeps the de window that ends before it starts, as given, for C3's rules", async () => {
		const de = JSON.parse(fixture('lodestonenews-maintenance-de-2026-12-12.json')) as unknown[];
		answer(JSON.stringify({ maintenance: de }));
		const { maintenance } = await latest('de');
		expect(maintenance).toHaveLength(20);
		expect(maintenance.filter((item) => item.window)).toHaveLength(19);
		const early = maintenance.find((item) => item.id === 'bcf25fc592bcf43c2191071e16eff9669ae805c1');
		expect(early!.window).toEqual({ start: Date.UTC(2026, 10, 9, 11), end: Date.UTC(2026, 10, 9, 9, 45) });
	});
});

describe('isLodestoneUrl', () => {
	it.each([
		'https://na.finalfantasyxiv.com/lodestone/news/detail/abc',
		'https://img.finalfantasyxiv.com/t/abc.png',
		'https://finalfantasyxiv.com/',
	])('accepts %s', (url) => {
		expect(isLodestoneUrl(url)).toBe(true);
	});

	it.each([
		'http://na.finalfantasyxiv.com/lodestone',
		'https://finalfantasyxiv.com.elsewhere.example/',
		'https://elsewherefinalfantasyxiv.com/',
		'https://na.finalfantasyxiv.com@elsewhere.example/',
		'https://elsewhere.example/#.finalfantasyxiv.com',
		'https://na.finalfantasyxiv.com:8443/lodestone',
		'https://NA.FinalFantasyXIV.com/lodestone',
		'https://na.final\tfantasyxiv.com/x',
		' https://na.finalfantasyxiv.com/x',
		'https://na.finalfantasyxiv.com/x\n[y](https://elsewhere.example)',
		'https://na.finalfantasyxiv.com\\@elsewhere.example/',
		'not a url',
		42,
		undefined,
	])('refuses %s', (url) => {
		expect(isLodestoneUrl(url)).toBe(false);
	});
});
