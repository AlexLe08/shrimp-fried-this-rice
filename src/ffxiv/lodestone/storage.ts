import { db } from '../../core/database.ts';
import { notifyChange } from '../../core/liveUpdates.ts';
import { DEFAULT_EVENT_KINDS, isEventKind, type DataCenter, type EventKind } from './maintenance.ts';
import { CATEGORIES, type Category, type LatestNews, type Locale, type NewsWindow } from './source.ts';

// Row shapes, written by hand: query results are cast to these unchecked,
// so a column change updates its interface in the same commit.
export interface NewsGuildSettings {
	guild_id: string;
	locale: Locale;
	moderators_see: number;
	/** Maintenance events (C3): 1 once an admin turns them on. */
	events_on: number;
	/** The kinds of maintenance that get an event, comma-separated: `eventKindsOf` reads them. */
	event_kinds: string;
	data_center: DataCenter | null;
	/** Read by `announcementModeOf`, an unknown value (from a later version) as `off`. */
	announcement_events: string;
}

/** A Discord scheduled event the bot made from a maintenance post. */
export interface NewsEvent {
	guild_id: string;
	event_id: string;
	locale: Locale;
	news_id: string;
	title_stem: string;
	starts_at: number;
	ends_at: number;
	/** 1 once Discord said it's gone (a human deleted it): never made again. */
	dismissed: number;
	created_at: number;
	/**
	 * A maintenance post's (C3), one a moderator made from an announcement's
	 * button (C4), or one the bot made from the times in an announcement (C5).
	 */
	origin: EventOrigin;
	/** 1 once a member fixed an `auto` event's times with the post's button. */
	corrected: number;
}

export type EventOrigin = 'maintenance' | 'manual' | 'auto';

/**
 * What a post that looks like a dated announcement gets: nothing, a Create
 * event button (C4), or an event the bot makes from the times in the post,
 * with the button where it can't (C5).
 */
export const ANNOUNCEMENT_MODES = ['off', 'manual', 'auto'] as const;
export type AnnouncementMode = (typeof ANNOUNCEMENT_MODES)[number];

/** A post the bot sent a server, by its message there: what a Create event button is about. */
export interface DeliveredPost {
	locale: Locale;
	news_id: string;
	category: Category;
	title: string;
	url: string;
}

export interface NewsSubscription {
	guild_id: string;
	category: Category;
	channel_id: string;
	mention_role_id: string | null;
	since: number;
	enabled: number;
	paused_reason: PauseReason | null;
}

/**
 * Why the poller paused a subscription, as the FFXIV page explains it:
 * the channel is gone (deleted, or no longer one the bot can send to), or
 * Discord refused the post for the bot's access or permissions there.
 */
export type PauseReason = 'channel-gone' | 'missing-access' | 'missing-permissions';

/** A post the poller still owes a subscription, by id: the post itself comes from the fetch. */
export interface PendingDelivery {
	guild_id: string;
	category: Category;
	channel_id: string;
	mention_role_id: string | null;
	news_id: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_LOCALE: Locale = 'na';
// Past this since the locale was last read (a long outage, or no server
// following it for a while), what's there now is recorded without posting:
// news from a day ago would arrive as a flood, not news. A restart for a
// deploy is well inside it, so its posts are caught up.
export const CATCH_UP_LIMIT_MS = DAY_MS;
// A post first seen longer ago than this is no longer owed to anyone: one
// Discord keeps failing for with a network error stops being tried.
export const DELIVERY_WINDOW_MS = DAY_MS;
// A post published longer ago than this is never news, even if the bot
// hasn't a row for it (pruned, while the slow developers' blog still lists it).
export const NEWS_MAX_AGE_MS = 7 * DAY_MS;
// The most posts in one category of a locale that count as news in a day
// (decision 0036): past it, the rest are recorded without posting, so a
// source gone wrong (many new or rotating ids) posts a few rather than every
// one in every subscribed channel, and makes no events from the rest. The
// busiest day seen was 5 in a category (C0's and 2026-12-15's lists, about
// 140 lists of 20, no outage among them), and 3 within one read. 20 is one
// whole list, so a real burst in one read (an outage's status updates, a
// maintenance's follow-ups) is never cut, and the last posts of a day are
// held only past four times the busiest day seen.
export const MAX_NEWS_PER_DAY = 20;
// How long items and deliveries are kept, well past both windows above.
export const KEEP_MS = 90 * DAY_MS;

// --- Settings and subscriptions ---

/** What a server's open Lodestone section listens to (core/liveUpdates.ts, decision 0020). */
export function lodestoneTopic(guildId: string): string {
	return `lodestone:${guildId}`;
}

// Every write that changes what the section shows tells its open pages,
// after the transaction and only when something changed, whoever made it:
// the page, or the poller pausing a subscription (decision 0020).
function told<T>(guildId: string, changed: boolean, result: T): T {
	if (changed) notifyChange(lodestoneTopic(guildId));
	return result;
}

/** A server's settings, with the defaults where it has no row yet. */
export function getNewsSettings(guildId: string): NewsGuildSettings {
	const row = db.prepare('SELECT * FROM news_guild_settings WHERE guild_id = ?').get(guildId) as
		NewsGuildSettings | undefined;
	return (
		row ?? {
			guild_id: guildId,
			locale: DEFAULT_LOCALE,
			moderators_see: 0,
			events_on: 0,
			// As migration 15's column default.
			event_kinds: DEFAULT_EVENT_KINDS.join(','),
			data_center: null,
			// As migration 16's column default (Track C's).
			announcement_events: 'manual',
		}
	);
}

export function announcementModeOf(settings: NewsGuildSettings): AnnouncementMode {
	return (ANNOUNCEMENT_MODES as readonly string[]).includes(settings.announcement_events)
		? (settings.announcement_events as AnnouncementMode)
		: 'off';
}

/** What announcements that look dated get: nothing, the Create event button, or an event read from the post. */
export function setAnnouncementEvents(guildId: string, mode: AnnouncementMode): void {
	const changed = getNewsSettings(guildId).announcement_events !== mode;
	db.prepare(
		`INSERT INTO news_guild_settings (guild_id, announcement_events) VALUES (?, ?)
		 ON CONFLICT(guild_id) DO UPDATE SET announcement_events = excluded.announcement_events`,
	).run(guildId, mode);
	told(guildId, changed, undefined);
}

/** The kinds ticked, any unknown one (from a later version) left out. */
export function eventKindsOf(settings: NewsGuildSettings): EventKind[] {
	return settings.event_kinds.split(',').filter(isEventKind);
}

const ensureSettings = db.prepare('INSERT OR IGNORE INTO news_guild_settings (guild_id) VALUES (?)');

/**
 * Sets the server's locale. A change restarts its subscriptions from `now`:
 * posts are recorded per locale, so the new one's last day would otherwise
 * be owed, and posts already received come again in the other language.
 */
export function setNewsLocale(guildId: string, locale: Locale, now: number): void {
	const changed = getNewsSettings(guildId).locale !== locale;
	db.transaction(() => {
		if (getNewsSettings(guildId).locale !== locale) {
			db.prepare('UPDATE news_subscriptions SET since = ? WHERE guild_id = ?').run(now, guildId);
		}
		db.prepare(
			`INSERT INTO news_guild_settings (guild_id, locale) VALUES (?, ?)
			 ON CONFLICT(guild_id) DO UPDATE SET locale = excluded.locale`,
		).run(guildId, locale);
	})();
	told(guildId, changed, undefined);
}

/**
 * The section's region and whether the server's moderators see it,
 * read-only (the admins' toggle), as the page sends them: in one
 * transaction, so a failure saves neither, and its open pages are told once.
 * A locale change restarts the subscriptions, as `setNewsLocale` says.
 */
export function setNewsGeneral(guildId: string, change: { locale: Locale; moderatorsSee: boolean }, now: number): void {
	const before = getNewsSettings(guildId);
	const changed = before.locale !== change.locale || before.moderators_see !== Number(change.moderatorsSee);
	db.transaction(() => {
		if (before.locale !== change.locale) {
			db.prepare('UPDATE news_subscriptions SET since = ? WHERE guild_id = ?').run(now, guildId);
		}
		db.prepare(
			`INSERT INTO news_guild_settings (guild_id, locale, moderators_see) VALUES (?, ?, ?)
			 ON CONFLICT(guild_id) DO UPDATE SET locale = excluded.locale, moderators_see = excluded.moderators_see`,
		).run(guildId, change.locale, Number(change.moderatorsSee));
	})();
	told(guildId, changed, undefined);
}

/**
 * Maintenance events on or off, the kinds that get one, and the server's
 * data center (for the kind naming it). Kinds are kept while events are off,
 * so turning them on again brings back the admin's choice.
 */
export function setNewsEvents(
	guildId: string,
	change: { on: boolean; kinds: readonly EventKind[]; dataCenter: DataCenter | null },
): void {
	const before = getNewsSettings(guildId);
	const kinds = change.kinds.join(',');
	const changed =
		before.events_on !== Number(change.on) || before.event_kinds !== kinds || before.data_center !== change.dataCenter;
	db.prepare(
		`INSERT INTO news_guild_settings (guild_id, events_on, event_kinds, data_center) VALUES (?, ?, ?, ?)
		 ON CONFLICT(guild_id) DO UPDATE SET
			events_on = excluded.events_on, event_kinds = excluded.event_kinds, data_center = excluded.data_center`,
	).run(guildId, Number(change.on), kinds, change.dataCenter);
	told(guildId, changed, undefined);
}

export function getNewsSubscriptions(guildId: string): NewsSubscription[] {
	const rows = db.prepare('SELECT * FROM news_subscriptions WHERE guild_id = ?').all(guildId) as NewsSubscription[];
	return rows.sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
}

/**
 * Sends a category's new posts to a channel, pinging `mentionRoleId` if set.
 * A new subscription, or a paused one saved again, receives only posts that
 * appear from `now`; changing a running one's channel or role keeps its place.
 */
export function setNewsSubscription(
	guildId: string,
	category: Category,
	target: { channelId: string; mentionRoleId: string | null },
	now: number,
): void {
	db.transaction(() => {
		ensureSettings.run(guildId);
		db.prepare(
			`INSERT INTO news_subscriptions (guild_id, category, channel_id, mention_role_id, since)
			 VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(guild_id, category) DO UPDATE SET
				channel_id = excluded.channel_id,
				mention_role_id = excluded.mention_role_id,
				since = CASE WHEN enabled = 1 THEN since ELSE excluded.since END,
				enabled = 1,
				paused_reason = NULL`,
		).run(guildId, category, target.channelId, target.mentionRoleId, now);
	})();
	told(guildId, true, undefined);
}

export function removeNewsSubscription(guildId: string, category: Category): boolean {
	const removed =
		db.prepare('DELETE FROM news_subscriptions WHERE guild_id = ? AND category = ?').run(guildId, category).changes > 0;
	return told(guildId, removed, removed);
}

/**
 * Pauses a subscription Discord refused, only while it still posts to
 * `channelId`: an admin who chose another channel during the failed send
 * has already fixed it.
 */
export function pauseNewsSubscription(
	guildId: string,
	category: Category,
	channelId: string,
	reason: PauseReason,
): boolean {
	const paused =
		db
			.prepare(
				`UPDATE news_subscriptions SET enabled = 0, paused_reason = ?
				 WHERE guild_id = ? AND category = ? AND channel_id = ? AND enabled = 1`,
			)
			.run(reason, guildId, category, channelId).changes > 0;
	return told(guildId, paused, paused);
}

/** The locales some server follows with a running subscription: the poller reads each once, never per server. */
export function localesInUse(): Locale[] {
	const rows = db
		.prepare(
			`SELECT DISTINCT g.locale FROM news_guild_settings g
			 JOIN news_subscriptions s ON s.guild_id = g.guild_id
			 WHERE s.enabled = 1
			 ORDER BY g.locale`,
		)
		.all() as { locale: Locale }[];
	return rows.map((row) => row.locale);
}

// --- What the poller has seen and posted ---

const lastFetch = db.prepare('SELECT fetched_at FROM news_locales WHERE locale = ?');
const saveFetch = db.prepare(
	`INSERT INTO news_locales (locale, fetched_at) VALUES (?, ?)
	 ON CONFLICT(locale) DO UPDATE SET fetched_at = excluded.fetched_at`,
);
const knownItem = db.prepare('SELECT 1 FROM news_items WHERE locale = ? AND id = ?');
const insertItem = db.prepare(
	`INSERT INTO news_items (locale, id, category, title, url, published_at, first_seen_at, seen_after)
	 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);

const newsToday = db.prepare(
	`SELECT COUNT(*) AS count FROM news_items
	 WHERE locale = ? AND category = ? AND seen_after IS NOT NULL AND first_seen_at > ?`,
);

/**
 * Records a locale's latest posts as seen, and returns how many are news:
 * new since the locale was last read, within the catch-up limit, and within
 * `MAX_NEWS_PER_DAY` for their category, oldest first. On the bot's first
 * read of a locale, or after a longer gap, what's there is recorded without
 * counting as news, so nothing old is posted; so is what's past the cap.
 */
export function recordLatestNews(locale: Locale, news: LatestNews, now: number): number {
	const held: string[] = [];
	const fresh = db.transaction(() => {
		const previous = (lastFetch.get(locale) as { fetched_at: number } | undefined)?.fetched_at;
		const seenAfter = previous !== undefined && now - previous <= CATCH_UP_LIMIT_MS ? previous : null;
		let fresh = 0;
		for (const category of CATEGORIES) {
			let room = MAX_NEWS_PER_DAY - (newsToday.get(locale, category, now - DAY_MS) as { count: number }).count;
			let over = 0;
			const oldestFirst = news[category].toSorted((a, b) => a.publishedAt - b.publishedAt || a.id.localeCompare(b.id));
			for (const item of oldestFirst) {
				if (knownItem.get(locale, item.id)) continue;
				// Not recorded either: it's skipped again each read, which costs a lookup.
				if (item.publishedAt < now - NEWS_MAX_AGE_MS) continue;
				const isNews = seenAfter !== null && room > 0;
				insertItem.run(
					locale,
					item.id,
					category,
					item.title,
					item.url,
					item.publishedAt,
					now,
					isNews ? seenAfter : null,
				);
				if (isNews) {
					fresh++;
					room--;
				} else if (seenAfter !== null) over++;
			}
			if (over > 0) held.push(`${over} ${category}`);
		}
		saveFetch.run(locale, now);
		return fresh;
	})();
	if (held.length > 0) {
		console.warn(
			`Lodestone (${locale}): over ${MAX_NEWS_PER_DAY} posts a day in a category; recorded without posting: ${held.join(', ')}`,
		);
	}
	return fresh;
}

const OWED = `SELECT s.guild_id, s.category, s.channel_id, s.mention_role_id, i.id AS news_id
	FROM news_subscriptions s
	JOIN news_guild_settings g ON g.guild_id = s.guild_id
	JOIN news_items i ON i.locale = g.locale AND i.category = s.category
	WHERE g.locale = ? AND s.enabled = 1
		AND i.seen_after IS NOT NULL AND (i.seen_after >= s.since OR i.published_at >= s.since)
		AND i.first_seen_at >= ?
		AND NOT EXISTS (
			SELECT 1 FROM news_deliveries d
			WHERE d.guild_id = s.guild_id AND d.locale = i.locale AND d.news_id = i.id
		)`;

/**
 * What each running subscription in `locale` is owed: posts that appeared
 * after it started (the locale's read before the post came after `since`,
 * or the post is dated after it; one dated earlier that the read after
 * subscribing finds may predate the subscription, so it isn't owed),
 * not yet delivered, first seen within the delivery window. In order per
 * subscription, oldest first.
 */
export function pendingDeliveries(locale: Locale, now: number): PendingDelivery[] {
	return db
		.prepare(`${OWED} ORDER BY s.guild_id, s.category, i.published_at, i.id`)
		.all(locale, now - DELIVERY_WINDOW_MS) as PendingDelivery[];
}

/**
 * One post `pendingDeliveries` listed, read again just before it's sent:
 * still owed, with the subscription's channel and role as they are now, or
 * undefined. The list is read once per locale, so an admin's change during
 * a batch (another channel, the category off, another locale) would
 * otherwise post once more as it was.
 */
export function stillOwed(locale: Locale, delivery: PendingDelivery, now: number): PendingDelivery | undefined {
	return db
		.prepare(`${OWED} AND s.guild_id = ? AND s.category = ? AND i.id = ?`)
		.get(locale, now - DELIVERY_WINDOW_MS, delivery.guild_id, delivery.category, delivery.news_id) as
		PendingDelivery | undefined;
}

/** `messageId` is the post as sent, null for one Discord refused and that was skipped. */
export function recordDelivery(
	guildId: string,
	locale: Locale,
	newsId: string,
	now: number,
	messageId: string | null,
): void {
	db.prepare(
		`INSERT OR IGNORE INTO news_deliveries (guild_id, locale, news_id, delivered_at, message_id)
		 VALUES (?, ?, ?, ?, ?)`,
	).run(guildId, locale, newsId, now, messageId);
}

/** The post the bot sent as this message in the server, while its item is kept (90 days), or undefined. */
export function deliveredPost(guildId: string, messageId: string): DeliveredPost | undefined {
	return db
		.prepare(
			`SELECT d.locale, d.news_id, i.category, i.title, i.url
			 FROM news_deliveries d
			 JOIN news_items i ON i.locale = d.locale AND i.id = d.news_id
			 WHERE d.guild_id = ? AND d.message_id = ?`,
		)
		.get(guildId, messageId) as DeliveredPost | undefined;
}

/**
 * Everything the bot keeps about a server's Lodestone section, for when it
 * leaves the server (ffxiv/events/guildDelete.ts): its settings,
 * subscriptions, deliveries and the events it made. Items are per locale,
 * not per server, so they stay for the other servers. Open pages are told,
 * when there was anything.
 */
export function deleteGuildNews(guildId: string): void {
	const deleted = db.transaction(() =>
		['news_subscriptions', 'news_deliveries', 'news_events', 'news_guild_settings'].reduce(
			(sum, table) => sum + db.prepare(`DELETE FROM ${table} WHERE guild_id = ?`).run(guildId).changes,
			0,
		),
	)();
	told(guildId, deleted > 0, undefined);
}

/** Drops items, deliveries and events past keeping, so the tables stay small. */
export function pruneNews(now: number): void {
	const before = now - KEEP_MS;
	db.transaction(() => {
		db.prepare('DELETE FROM news_items WHERE first_seen_at < ? AND published_at < ?').run(before, before);
		db.prepare('DELETE FROM news_deliveries WHERE delivered_at < ?').run(before);
		// Long over: no follow-up comes for a maintenance months ago.
		db.prepare('DELETE FROM news_events WHERE ends_at < ?').run(before);
	})();
}

// --- Maintenance events ---

/**
 * The event a follow-up post is about: the server's, from the same locale,
 * with the same title stem and a window that overlaps or only touches this
 * one's (C0: NA's "Completed Early" starts where its post ended), the newest
 * if more than one. Dismissed ones count, so a follow-up never remakes one
 * a human deleted.
 */
export function eventFor(guildId: string, locale: Locale, stem: string, window: NewsWindow): NewsEvent | undefined {
	return db
		.prepare(
			`SELECT * FROM news_events
			 WHERE guild_id = ? AND locale = ? AND title_stem = ? AND starts_at <= ? AND ? <= ends_at
				AND origin = 'maintenance'
			 ORDER BY created_at DESC LIMIT 1`,
		)
		.get(guildId, locale, stem, window.end, window.start) as NewsEvent | undefined;
}

/** The event a member made from this post's button, unless the button found it deleted in Discord since (`dismissed`). */
export function manualEventFor(guildId: string, locale: Locale, newsId: string): NewsEvent | undefined {
	return buttonEventFor(guildId, locale, newsId, 'manual');
}

/** The event the bot made from this post's times, unless it was removed or found deleted in Discord (`dismissed`). */
export function autoEventFor(guildId: string, locale: Locale, newsId: string): NewsEvent | undefined {
	return buttonEventFor(guildId, locale, newsId, 'auto');
}

function buttonEventFor(
	guildId: string,
	locale: Locale,
	newsId: string,
	origin: 'manual' | 'auto',
): NewsEvent | undefined {
	return db
		.prepare(
			`SELECT * FROM news_events
			 WHERE guild_id = ? AND locale = ? AND news_id = ? AND origin = ? AND dismissed = 0`,
		)
		.get(guildId, locale, newsId, origin) as NewsEvent | undefined;
}

/**
 * An `auto` event's times as a member fixed them: `corrected` for the
 * page's counts, which tell how often the bot's readings were wrong.
 */
export function correctNewsEvent(guildId: string, eventId: string, window: NewsWindow): void {
	const changed =
		db
			.prepare('UPDATE news_events SET starts_at = ?, ends_at = ?, corrected = 1 WHERE guild_id = ? AND event_id = ?')
			.run(window.start, window.end, guildId, eventId).changes > 0;
	told(guildId, changed, undefined);
}

/**
 * How the server's `auto` events fared: made, later corrected by a member,
 * and removed (or found deleted). Over the events `pruneNews` keeps: those
 * that ended within the last 90 days.
 */
export interface AutoEventCounts {
	made: number;
	corrected: number;
	removed: number;
}

export function autoEventCounts(guildId: string): AutoEventCounts {
	const row = db
		.prepare(
			`SELECT COUNT(*) AS made, COALESCE(SUM(corrected), 0) AS corrected, COALESCE(SUM(dismissed), 0) AS removed
			 FROM news_events WHERE guild_id = ? AND origin = 'auto'`,
		)
		.get(guildId) as AutoEventCounts;
	return row;
}

export function recordNewsEvent(
	event: Omit<NewsEvent, 'dismissed' | 'origin' | 'corrected'> & { origin?: EventOrigin },
): void {
	db.prepare(
		`INSERT OR REPLACE INTO news_events
		 (guild_id, event_id, locale, news_id, title_stem, starts_at, ends_at, dismissed, created_at, origin)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
	).run(
		event.guild_id,
		event.event_id,
		event.locale,
		event.news_id,
		event.title_stem,
		event.starts_at,
		event.ends_at,
		event.created_at,
		event.origin ?? 'maintenance',
	);
	// The page counts `auto` events, and they're made outside its routes.
	told(event.guild_id, event.origin === 'auto', undefined);
}

/** The event's window after a follow-up edited it, so the next follow-up matches it. */
export function moveNewsEvent(guildId: string, eventId: string, window: NewsWindow): void {
	db.prepare('UPDATE news_events SET starts_at = ?, ends_at = ? WHERE guild_id = ? AND event_id = ?').run(
		window.start,
		window.end,
		guildId,
		eventId,
	);
}

/**
 * An event Discord says was deleted, marked only while it hadn't ended: a
 * deletion after its end is Discord's housekeeping, not a member removing
 * it, and mustn't count as removed on the FFXIV page.
 */
export function dismissDeletedNewsEvent(guildId: string, eventId: string, now: number): void {
	const changed =
		db
			.prepare(
				'UPDATE news_events SET dismissed = 1 WHERE guild_id = ? AND event_id = ? AND dismissed = 0 AND ends_at > ?',
			)
			.run(guildId, eventId, now).changes > 0;
	told(guildId, changed, undefined);
}

export function dismissNewsEvent(guildId: string, eventId: string): void {
	const changed =
		db
			.prepare('UPDATE news_events SET dismissed = 1 WHERE guild_id = ? AND event_id = ? AND dismissed = 0')
			.run(guildId, eventId).changes > 0;
	told(guildId, changed, undefined);
}
