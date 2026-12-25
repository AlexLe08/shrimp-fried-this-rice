import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { __resetForTests, db } from '../../../src/core/database.ts';
import { changeCount } from '../../../src/core/liveUpdates.ts';
import type { LatestNews, NewsItem } from '../../../src/ffxiv/lodestone/source.ts';
import {
	CATCH_UP_LIMIT_MS,
	DELIVERY_WINDOW_MS,
	KEEP_MS,
	MAX_NEWS_PER_DAY,
	NEWS_MAX_AGE_MS,
	announcementModeOf,
	deliveredPost,
	eventFor,
	getNewsSettings,
	manualEventFor,
	autoEventFor,
	autoEventCounts,
	correctNewsEvent,
	dismissNewsEvent,
	getNewsSubscriptions,
	localesInUse,
	lodestoneTopic,
	pauseNewsSubscription,
	pendingDeliveries,
	pruneNews,
	recordDelivery,
	recordLatestNews,
	removeNewsSubscription,
	eventKindsOf,
	recordNewsEvent,
	setAnnouncementEvents,
	setNewsEvents,
	setNewsGeneral,
	setNewsSubscription,
	stillOwed,
} from '../../../src/ffxiv/lodestone/storage.ts';

const T = Date.UTC(2026, 11, 12, 12, 8);
const MINUTE = 60_000;
// A server's settings before anyone changes them: events off, All Worlds ticked for when they're on (C3).
const DEFAULTS = {
	guild_id: 'g1',
	locale: 'na',
	moderators_see: 0,
	events_on: 0,
	event_kinds: 'all-worlds',
	data_center: null,
	announcement_events: 'manual',
};

function item(id: string, publishedAt = T): NewsItem {
	return { id, url: `https://na.finalfantasyxiv.com/lodestone/news/detail/${id}`, title: `Post ${id}`, publishedAt };
}

function news(partial: Partial<LatestNews> = {}): LatestNews {
	return { topics: [], notices: [], maintenance: [], updates: [], status: [], developers: [], ...partial };
}

function subscribe(guildId: string, category: 'topics' | 'maintenance' = 'topics', now = T, channelId = 'c1') {
	setNewsSubscription(guildId, category, { channelId, mentionRoleId: null }, now);
}

beforeEach(() => {
	__resetForTests();
});

describe('settings and subscriptions', () => {
	it('gives a server with no row the defaults, and one from its first subscription', () => {
		expect(getNewsSettings('g1')).toEqual({ ...DEFAULTS, locale: 'na', moderators_see: 0 });
		subscribe('g1');
		expect(getNewsSettings('g1')).toEqual({ ...DEFAULTS, locale: 'na', moderators_see: 0 });
		setNewsGeneral('g1', { locale: 'jp', moderatorsSee: false }, T);
		subscribe('g1', 'maintenance');
		expect(getNewsSettings('g1').locale).toBe('jp');
	});

	it('lists a server’s subscriptions in category order', () => {
		subscribe('g1', 'maintenance');
		subscribe('g1', 'topics');
		expect(getNewsSubscriptions('g1').map((s) => s.category)).toEqual(['topics', 'maintenance']);
		expect(removeNewsSubscription('g1', 'topics')).toBe(true);
		expect(removeNewsSubscription('g1', 'topics')).toBe(false);
		expect(getNewsSubscriptions('g1').map((s) => s.category)).toEqual(['maintenance']);
	});

	it('keeps a running subscription’s place when its channel changes, and restarts a paused one from now', () => {
		subscribe('g1', 'topics', T);
		setNewsSubscription('g1', 'topics', { channelId: 'c2', mentionRoleId: 'r1' }, T + MINUTE);
		expect(getNewsSubscriptions('g1')[0]).toMatchObject({ channel_id: 'c2', mention_role_id: 'r1', since: T });

		expect(pauseNewsSubscription('g1', 'topics', 'c2', 'channel-gone')).toBe(true);
		expect(getNewsSubscriptions('g1')[0]).toMatchObject({ enabled: 0, paused_reason: 'channel-gone' });

		setNewsSubscription('g1', 'topics', { channelId: 'c3', mentionRoleId: null }, T + 2 * MINUTE);
		expect(getNewsSubscriptions('g1')[0]).toMatchObject({
			channel_id: 'c3',
			since: T + 2 * MINUTE,
			enabled: 1,
			paused_reason: null,
		});
	});

	it('pauses only while the subscription still posts to the refused channel', () => {
		subscribe('g1', 'topics', T, 'c1');
		setNewsSubscription('g1', 'topics', { channelId: 'c2', mentionRoleId: null }, T);
		expect(pauseNewsSubscription('g1', 'topics', 'c1', 'missing-permissions')).toBe(false);
		expect(getNewsSubscriptions('g1')[0]!.enabled).toBe(1);
	});

	it('lists each locale a running subscription follows once', () => {
		subscribe('g1');
		subscribe('g2');
		setNewsGeneral('g3', { locale: 'jp', moderatorsSee: false }, T);
		subscribe('g3');
		setNewsGeneral('g4', { locale: 'eu', moderatorsSee: false }, T);
		subscribe('g4');
		pauseNewsSubscription('g4', 'topics', 'c1', 'missing-permissions');
		// A locale chosen without a subscription isn't read.
		setNewsGeneral('g5', { locale: 'fr', moderatorsSee: false }, T);
		expect(localesInUse()).toEqual(['jp', 'na']);
	});

	it("sets the region and the moderators' toggle together, restarting the subscriptions only for another region", () => {
		subscribe('g1', 'topics', T);
		setNewsGeneral('g1', { locale: 'na', moderatorsSee: true }, T + MINUTE);
		expect(getNewsSettings('g1')).toEqual({ ...DEFAULTS, locale: 'na', moderators_see: 1 });
		expect(getNewsSubscriptions('g1')[0]!.since).toBe(T);
		setNewsGeneral('g1', { locale: 'eu', moderatorsSee: false }, T + 2 * MINUTE);
		expect(getNewsSettings('g1')).toEqual({ ...DEFAULTS, locale: 'eu', moderators_see: 0 });
		expect(getNewsSubscriptions('g1')[0]!.since).toBe(T + 2 * MINUTE);
	});

	it("tells the server's open sections of each change, and not of one that changed nothing", () => {
		const changes = () => changeCount(lodestoneTopic('g1'));
		const otherServer = changeCount(lodestoneTopic('g2'));
		const steps: [string, () => void, number][] = [
			['subscribing', () => subscribe('g1'), 1],
			['the same locale', () => setNewsGeneral('g1', { locale: 'na', moderatorsSee: false }, T), 0],
			['another locale', () => setNewsGeneral('g1', { locale: 'eu', moderatorsSee: false }, T), 1],
			['the toggle on', () => setNewsGeneral('g1', { locale: 'eu', moderatorsSee: true }, T), 1],
			['both as they are', () => setNewsGeneral('g1', { locale: 'eu', moderatorsSee: true }, T), 0],
			['both changed', () => setNewsGeneral('g1', { locale: 'na', moderatorsSee: false }, T), 1],
			['a pause for another channel', () => pauseNewsSubscription('g1', 'topics', 'c9', 'channel-gone'), 0],
			['the poller pausing it', () => pauseNewsSubscription('g1', 'topics', 'c1', 'channel-gone'), 1],
			['removing it', () => removeNewsSubscription('g1', 'topics'), 1],
			['removing it again', () => removeNewsSubscription('g1', 'topics'), 0],
		];
		for (const [what, step, told] of steps) {
			const before = changes();
			step();
			expect([what, changes() - before]).toEqual([what, told]);
		}
		expect(changeCount(lodestoneTopic('g2'))).toBe(otherServer);
	});

	it('turns maintenance events on with their kinds and data center, keeping the kinds while off, and tells the section', () => {
		const changes = () => changeCount(lodestoneTopic('g1'));
		const before = changes();
		setNewsEvents('g1', { on: true, kinds: ['all-worlds', 'data-center'], dataCenter: 'Aether' });
		expect(getNewsSettings('g1')).toMatchObject({
			events_on: 1,
			event_kinds: 'all-worlds,data-center',
			data_center: 'Aether',
		});
		setNewsEvents('g1', { on: true, kinds: ['all-worlds', 'data-center'], dataCenter: 'Aether' });
		expect(changes() - before).toBe(1);
		setNewsEvents('g1', { on: false, kinds: ['all-worlds', 'data-center'], dataCenter: 'Aether' });
		expect(eventKindsOf(getNewsSettings('g1'))).toEqual(['all-worlds', 'data-center']);
		expect(changes() - before).toBe(2);
	});

	it('reads only the kinds it knows', () => {
		expect(eventKindsOf({ ...DEFAULTS, locale: 'na', event_kinds: 'all-worlds,someday,lodestone' })).toEqual([
			'all-worlds',
			'lodestone',
		]);
		expect(eventKindsOf({ ...DEFAULTS, locale: 'na', event_kinds: '' })).toEqual([]);
	});

	it('sets whether dated announcements carry a Create event button, an unknown value read as off', () => {
		expect(announcementModeOf(getNewsSettings('g1'))).toBe('manual');
		const before = changeCount(lodestoneTopic('g1'));
		setAnnouncementEvents('g1', 'off');
		setAnnouncementEvents('g1', 'off');
		expect(announcementModeOf(getNewsSettings('g1'))).toBe('off');
		expect(changeCount(lodestoneTopic('g1')) - before).toBe(1);
		expect(announcementModeOf({ ...DEFAULTS, locale: 'na', announcement_events: 'later' })).toBe('off');
		expect(announcementModeOf({ ...DEFAULTS, locale: 'na', announcement_events: 'auto' })).toBe('auto');
	});
});

describe('what the poller has seen', () => {
	it('records the first read of a locale without counting anything as news', () => {
		expect(recordLatestNews('na', news({ topics: [item('a')] }), T)).toBe(0);
		subscribe('g1', 'topics', T - MINUTE);
		expect(pendingDeliveries('na', T)).toEqual([]);
	});

	it('counts posts new since the last read as news, owed to subscriptions older than that read', () => {
		recordLatestNews('na', news({ topics: [item('a')] }), T);
		subscribe('g1', 'topics', T - MINUTE);
		subscribe('g2', 'topics', T + MINUTE);
		setNewsGeneral('g3', { locale: 'jp', moderatorsSee: false }, T);
		subscribe('g3', 'topics', T - MINUTE);

		const later = T + 10 * MINUTE;
		expect(recordLatestNews('na', news({ topics: [item('b'), item('a')] }), later)).toBe(1);

		// g2 subscribed after the read before b appeared, so b may predate it.
		expect(pendingDeliveries('na', later)).toEqual([
			{ guild_id: 'g1', category: 'topics', channel_id: 'c1', mention_role_id: null, news_id: 'b' },
		]);
		recordDelivery('g1', 'na', 'b', later, null);
		expect(pendingDeliveries('na', later)).toEqual([]);
	});

	describe('the cap on news a day (decision 0036)', () => {
		const posts = (prefix: string, count: number, from = T) =>
			Array.from({ length: count }, (_, i) => item(`${prefix}${String(i).padStart(2, '0')}`, from + i * MINUTE));
		let warn: MockInstance<typeof console.warn>;
		beforeEach(() => {
			warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			recordLatestNews('na', news(), T - 10 * MINUTE);
			subscribe('g1', 'topics', T - 20 * MINUTE);
		});
		afterEach(() => warn.mockRestore());

		it('counts only the oldest as news past the cap in one read, saying so', () => {
			expect(MAX_NEWS_PER_DAY).toBe(20);
			expect(recordLatestNews('na', news({ topics: posts('t', 22).reverse() }), T)).toBe(20);
			expect(pendingDeliveries('na', T).map((d) => d.news_id)).toEqual(posts('t', 20).map((p) => p.id));
			expect(warn).toHaveBeenCalledExactlyOnceWith(
				'Lodestone (na): over 20 posts a day in a category; recorded without posting: 2 topics',
			);
			// Held for good: known now, so never news on a later read.
			expect(recordLatestNews('na', news({ topics: posts('t', 22) }), T + 10 * MINUTE)).toBe(0);
		});

		it('counts the day across reads, per category, and has room again a day later', () => {
			recordLatestNews('na', news({ topics: posts('a', 18) }), T);
			expect(recordLatestNews('na', news({ topics: posts('b', 5), notices: posts('n', 5) }), T + 10 * MINUTE)).toBe(7);
			expect(warn).toHaveBeenCalledExactlyOnceWith(
				'Lodestone (na): over 20 posts a day in a category; recorded without posting: 3 topics',
			);
			const nextDay = T + 24 * 60 * MINUTE;
			recordLatestNews('na', news(), nextDay - 10 * MINUTE);
			// The window slides: a's 18 have left it, b's 2 (seen 10 minutes later) haven't.
			expect(recordLatestNews('na', news({ topics: posts('c', 19, nextDay) }), nextDay)).toBe(18);
		});

		it("doesn't count what a first read records toward the cap", () => {
			recordLatestNews('eu', news({ topics: posts('old', 20) }), T);
			expect(recordLatestNews('eu', news({ topics: posts('new', 20) }), T + 10 * MINUTE)).toBe(20);
			expect(warn).not.toHaveBeenCalled();
		});
	});

	it('reads one listed post again as it is owed now: its channel and role, or not at all', () => {
		recordLatestNews('na', news(), T);
		subscribe('g1', 'topics', T - MINUTE);
		const later = T + 10 * MINUTE;
		recordLatestNews('na', news({ topics: [item('a')] }), later);
		const [listed] = pendingDeliveries('na', later);

		setNewsSubscription('g1', 'topics', { channelId: 'c2', mentionRoleId: 'r1' }, later);
		expect(stillOwed('na', listed!, later)).toEqual({ ...listed, channel_id: 'c2', mention_role_id: 'r1' });
		recordDelivery('g1', 'na', 'a', later, null);
		expect(stillOwed('na', listed!, later)).toBeUndefined();
	});

	it('owes a post dated after the subscription even when the read before it came earlier', () => {
		recordLatestNews('na', news(), T);
		subscribe('g1', 'topics', T + MINUTE);
		const later = T + 10 * MINUTE;
		recordLatestNews('na', news({ topics: [item('dated', T + 2 * MINUTE), item('undated', T)] }), later);
		expect(pendingDeliveries('na', later).map((d) => d.news_id)).toEqual(['dated']);
	});

	it('restarts a server’s subscriptions when its locale changes, and only then', () => {
		subscribe('g1', 'topics', T);
		setNewsGeneral('g1', { locale: 'na', moderatorsSee: false }, T + MINUTE);
		expect(getNewsSubscriptions('g1')[0]!.since).toBe(T);
		setNewsGeneral('g1', { locale: 'eu', moderatorsSee: false }, T + 2 * MINUTE);
		expect(getNewsSubscriptions('g1')[0]!.since).toBe(T + 2 * MINUTE);
		expect(getNewsSettings('g1').locale).toBe('eu');
	});

	it('owes a category’s posts only to that category, oldest first', () => {
		recordLatestNews('na', news(), T);
		subscribe('g1', 'maintenance', T - MINUTE);
		const later = T + 10 * MINUTE;
		recordLatestNews('na', news({ topics: [item('t')], maintenance: [item('m2', T + 2), item('m1', T + 1)] }), later);
		expect(pendingDeliveries('na', later).map((d) => d.news_id)).toEqual(['m1', 'm2']);
	});

	it('records what appeared after a gap past the catch-up limit without counting it as news', () => {
		recordLatestNews('na', news(), T);
		subscribe('g1', 'topics', T - MINUTE);
		const later = T + CATCH_UP_LIMIT_MS + MINUTE;
		expect(recordLatestNews('na', news({ topics: [item('a', later)] }), later)).toBe(0);
		expect(pendingDeliveries('na', later)).toEqual([]);
	});

	it('never counts a post published past the news age as new, even without a row for it', () => {
		recordLatestNews('na', news(), T);
		subscribe('g1', 'topics', T - MINUTE);
		const later = T + 10 * MINUTE;
		expect(recordLatestNews('na', news({ topics: [item('old', later - NEWS_MAX_AGE_MS - 1)] }), later)).toBe(0);
		expect(pendingDeliveries('na', later)).toEqual([]);
	});

	it('stops owing a post once it was first seen past the delivery window', () => {
		recordLatestNews('na', news(), T);
		subscribe('g1', 'topics', T - MINUTE);
		recordLatestNews('na', news({ topics: [item('a')] }), T + MINUTE);
		expect(pendingDeliveries('na', T + MINUTE + DELIVERY_WINDOW_MS)).toHaveLength(1);
		expect(pendingDeliveries('na', T + MINUTE + DELIVERY_WINDOW_MS + 1)).toEqual([]);
	});

	it('owes nothing to a paused subscription', () => {
		recordLatestNews('na', news(), T);
		subscribe('g1', 'topics', T - MINUTE);
		pauseNewsSubscription('g1', 'topics', 'c1', 'missing-permissions');
		recordLatestNews('na', news({ topics: [item('a')] }), T + MINUTE);
		expect(pendingDeliveries('na', T + MINUTE)).toEqual([]);
	});

	it('prunes items, deliveries and events past keeping', () => {
		const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
		recordLatestNews('na', news(), T);
		subscribe('g1', 'topics', T - MINUTE);
		recordLatestNews('na', news({ topics: [item('a')] }), T + MINUTE);
		recordDelivery('g1', 'na', 'a', T + MINUTE, null);
		const event = { guild_id: 'g1', locale: 'na', news_id: 'a', title_stem: 'a', starts_at: T, created_at: T } as const;
		recordNewsEvent({ ...event, event_id: 'e1', ends_at: T + MINUTE });

		pruneNews(T + MINUTE + KEEP_MS);
		expect([count('news_items'), count('news_deliveries'), count('news_events')]).toEqual([1, 1, 1]);

		pruneNews(T + MINUTE + KEEP_MS + 1);
		expect([count('news_items'), count('news_deliveries'), count('news_events')]).toEqual([0, 0, 0]);
	});
	it('finds the post sent as a message, and the event a moderator made from it, apart from maintenance ones', () => {
		recordLatestNews('na', news({ topics: [item('t')] }), T);
		recordDelivery('g1', 'na', 't', T, 'msg1');
		expect(deliveredPost('g1', 'msg1')).toEqual({
			locale: 'na',
			news_id: 't',
			category: 'topics',
			title: 'Post t',
			url: item('t').url,
		});
		expect(deliveredPost('g2', 'msg1')).toBeUndefined();

		const event = {
			guild_id: 'g1',
			locale: 'na',
			news_id: 't',
			title_stem: 'post t',
			starts_at: T,
			ends_at: T + MINUTE,
		} as const;
		recordNewsEvent({ ...event, event_id: 'e1', created_at: T, origin: 'manual' });
		expect(manualEventFor('g1', 'na', 't')).toMatchObject({ event_id: 'e1', origin: 'manual' });
		// A maintenance follow-up never edits a moderator's event.
		expect(eventFor('g1', 'na', 'post t', { start: T, end: T + MINUTE })).toBeUndefined();
	});

	it("counts the server's auto events made, corrected and removed, telling its open pages", () => {
		const event = { guild_id: 'g1', locale: 'na', title_stem: 'x', starts_at: T, ends_at: T + MINUTE } as const;
		const changes = () => changeCount(lodestoneTopic('g1'));
		expect(autoEventCounts('g1')).toEqual({ made: 0, corrected: 0, removed: 0 });

		let before = changes();
		recordNewsEvent({ ...event, event_id: 'a1', news_id: 't1', created_at: T, origin: 'auto' });
		recordNewsEvent({ ...event, event_id: 'a2', news_id: 't2', created_at: T, origin: 'auto' });
		recordNewsEvent({ ...event, event_id: 'm1', news_id: 't3', created_at: T, origin: 'manual' });
		recordNewsEvent({ ...event, event_id: 'x1', news_id: 'm', created_at: T });
		expect(changes() - before).toBe(2);
		expect(autoEventFor('g1', 'na', 't1')).toMatchObject({ event_id: 'a1', corrected: 0 });
		expect(autoEventFor('g1', 'na', 't3')).toBeUndefined();

		before = changes();
		correctNewsEvent('g1', 'a1', { start: T + MINUTE, end: T + 2 * MINUTE });
		expect(autoEventFor('g1', 'na', 't1')).toMatchObject({
			starts_at: T + MINUTE,
			ends_at: T + 2 * MINUTE,
			corrected: 1,
		});
		dismissNewsEvent('g1', 'a2');
		dismissNewsEvent('g1', 'a2');
		expect(changes() - before).toBe(2);
		expect(autoEventFor('g1', 'na', 't2')).toBeUndefined();
		expect(autoEventCounts('g1')).toEqual({ made: 2, corrected: 1, removed: 1 });
		expect(autoEventCounts('g2')).toEqual({ made: 0, corrected: 0, removed: 0 });
	});
});
