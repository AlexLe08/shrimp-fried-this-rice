import { db } from '../../core/database.ts';
import { notifyChange } from '../../core/liveUpdates.ts';
import { CATEGORIES, type Category, type LatestNews, type Locale } from './source.ts';

// Row shapes, written by hand: query results are cast to these unchecked,
// so a column change updates its interface in the same commit.
export interface NewsGuildSettings {
	guild_id: string;
	locale: Locale;
	moderators_see: number;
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
	return row ?? { guild_id: guildId, locale: DEFAULT_LOCALE, moderators_see: 0 };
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

/**
 * Records a locale's latest posts as seen, and returns how many are news:
 * new since the locale was last read, within the catch-up limit. On the
 * bot's first read of a locale, or after a longer gap, what's there is
 * recorded without counting as news, so nothing old is posted.
 */
export function recordLatestNews(locale: Locale, news: LatestNews, now: number): number {
	return db.transaction(() => {
		const previous = (lastFetch.get(locale) as { fetched_at: number } | undefined)?.fetched_at;
		const seenAfter = previous !== undefined && now - previous <= CATCH_UP_LIMIT_MS ? previous : null;
		let fresh = 0;
		for (const category of CATEGORIES) {
			for (const item of news[category]) {
				if (knownItem.get(locale, item.id)) continue;
				// Not recorded either: it's skipped again each read, which costs a lookup.
				if (item.publishedAt < now - NEWS_MAX_AGE_MS) continue;
				insertItem.run(locale, item.id, category, item.title, item.url, item.publishedAt, now, seenAfter);
				if (seenAfter !== null) fresh++;
			}
		}
		saveFetch.run(locale, now);
		return fresh;
	})();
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

export function recordDelivery(guildId: string, locale: Locale, newsId: string, now: number): void {
	db.prepare('INSERT OR IGNORE INTO news_deliveries (guild_id, locale, news_id, delivered_at) VALUES (?, ?, ?, ?)').run(
		guildId,
		locale,
		newsId,
		now,
	);
}

/** Drops items and deliveries past keeping, so the tables stay small. */
export function pruneNews(now: number): void {
	const before = now - KEEP_MS;
	db.transaction(() => {
		db.prepare('DELETE FROM news_items WHERE first_seen_at < ? AND published_at < ?').run(before, before);
		db.prepare('DELETE FROM news_deliveries WHERE delivered_at < ?').run(before);
	})();
}
