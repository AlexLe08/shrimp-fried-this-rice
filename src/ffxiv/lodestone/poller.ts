import { RESTJSONErrorCodes, type MessageCreateOptions } from 'discord.js';
import { isRefusedByDiscord } from '../../core/discord.ts';
import type { ScheduledCheck } from '../../core/scheduler.ts';
import { isDatedAnnouncement } from './announcements.ts';
import { autoAnnouncementEvent, type PostedMessage } from './autoEvents.ts';
import { feedOf, postBodies, postKey, type Feed } from './lodestoneFeed.ts';
import { lodestoneNews } from './lodestoneNews.ts';
import { maintenanceEvent } from './maintenanceEvents.ts';
import type { EventsClient } from './postEvent.ts';
import { newsMessage } from './newsEmbed.ts';
import { notifyNewsPosted } from './newsEvents.ts';
import type { Category, LatestNews, Locale, NewsItem, NewsSource } from './source.ts';
import {
	announcementModeOf,
	getNewsSettings,
	localesInUse,
	pauseNewsSubscription,
	pendingDeliveries,
	pruneNews,
	recordDelivery,
	recordLatestNews,
	stillOwed,
	type PauseReason,
	type PendingDelivery,
} from './storage.ts';

// The part of the client the check uses, so tests can pass a plain fake
// (as RecruitClient is for the follow-ups).
export interface NewsClient extends EventsClient {
	channels: { fetch(id: string): Promise<NewsChannel | null> };
}

interface Sendable {
	send(options: MessageCreateOptions): Promise<PostedMessage>;
}

interface NewsChannel {
	isSendable(): this is Sendable;
}

// Lodestone News reads the Lodestone every 10 minutes, at :05, :15 and so
// on, and its answers are cached until the next read (C0), so reading more
// often gains nothing. The poller reads 3 minutes after each, leaving the
// service time to finish.
export const FETCH_PERIOD_MS = 10 * 60_000;
const FETCH_OFFSET_MS = 8 * 60_000;

/** The first read time after `now`: :08, :18, … past each hour (UTC, which the 10-minute marks don't depend on). */
export function nextFetchAfter(now: number): number {
	const intoPeriod = (((now - FETCH_OFFSET_MS) % FETCH_PERIOD_MS) + FETCH_PERIOD_MS) % FETCH_PERIOD_MS;
	return now - intoPeriod + FETCH_PERIOD_MS;
}

/** Where post bodies come from (C5b): Square Enix's Atom feeds, by post key; tests pass a fake. */
export type BodySource = (locale: Locale, feed: Feed, signal: AbortSignal) => Promise<Map<string, string>>;

/**
 * The Lodestone check for startScheduler. The scheduler runs it every
 * minute; it reads only at its own times, starting with the first run after
 * the bot is ready, so posts that appeared during a restart are caught up.
 */
export function lodestoneNewsCheck(
	client: NewsClient,
	source: NewsSource = lodestoneNews,
	bodies: BodySource = postBodies,
): ScheduledCheck {
	let nextFetchAt = 0;
	return {
		name: 'Lodestone news',
		async run(signal) {
			const now = Date.now();
			if (now < nextFetchAt) return;
			// Set first: a failed read waits for the next time, not the next minute.
			nextFetchAt = nextFetchAfter(now);
			await pollNews(client, source, bodies, signal);
		},
	};
}

// Each locale's last good read, for the FFXIV page's test post, which
// sends the newest item of a category: kept here so the test asks the
// service nothing (decision 0031's at most 5 requests every 10 minutes).
// Empty after a restart until the first read, at most 10 minutes later.
const lastReads = new Map<Locale, LatestNews>();

/** What the poller last read for `locale`, or undefined if it hasn't since the bot started. */
export function lastRead(locale: Locale): LatestNews | undefined {
	return lastReads.get(locale);
}

/** Test-only: forgets every read. Not used in application code. */
export function __forgetReadsForTests(): void {
	lastReads.clear();
}

async function pollNews(
	client: NewsClient,
	source: NewsSource,
	bodies: BodySource,
	signal: AbortSignal,
): Promise<void> {
	pruneNews(Date.now());
	// One read per locale in use, never per server, then every server
	// following it. One locale failing doesn't stop the others.
	for (const locale of localesInUse()) {
		if (signal.aborted) return;
		let news;
		try {
			news = await source.latest(locale, signal);
		} catch (error) {
			if (signal.aborted) return;
			console.error('Lodestone: reading the news failed:', error);
			continue;
		}
		lastReads.set(locale, news);
		recordLatestNews(locale, news, Date.now());
		const byId = new Map(Object.values(news).flatMap((items) => items.map((item) => [item.id, item] as const)));
		await deliver(client, locale, byId, bodyLookup(bodies, locale, signal), signal);
	}
}

/** A post's body, by its category and URL, or undefined when the feed hasn't it or can't be read. */
type BodyLookup = (category: Category, url: string) => Promise<string | undefined>;

// Asks a feed only when an `auto` server is owed a dated announcement, and
// once a read however many servers are (decision 0032: at most two requests
// per locale every 10 minutes, usually none). A feed that can't be read is
// logged once and leaves those posts their button.
function bodyLookup(bodies: BodySource, locale: Locale, signal: AbortSignal): BodyLookup {
	const feeds = new Map<Feed, Promise<Map<string, string> | null>>();
	return async (category, url) => {
		const feed = feedOf(category);
		if (!feed) return undefined;
		let read = feeds.get(feed);
		if (!read) {
			read = bodies(locale, feed, signal).catch((error: unknown) => {
				if (!signal.aborted) console.error('Lodestone: reading the feed for post bodies failed:', error);
				return null;
			});
			feeds.set(feed, read);
		}
		return (await read)?.get(postKey(url));
	};
}

// The pending posts, in order, one subscription at a time. A post owed but
// no longer in the read (gone from the source's latest within the day) is
// skipped; it ages out of the delivery window.
async function deliver(
	client: NewsClient,
	locale: Locale,
	byId: Map<string, NewsItem>,
	bodyOf: BodyLookup,
	signal: AbortSignal,
): Promise<void> {
	// Subscriptions that failed this read: the rest of their posts wait, in order, for the next.
	const stopped = new Set<string>();
	for (const listed of pendingDeliveries(locale, Date.now())) {
		if (signal.aborted) return;
		const key = `${listed.guild_id}:${listed.category}`;
		if (stopped.has(key)) continue;
		const item = byId.get(listed.news_id);
		if (!item) continue;
		// The earlier sends were awaited, during which an admin may have
		// changed the subscription on the FFXIV page.
		const delivery = stillOwed(locale, listed, Date.now());
		if (!delivery) continue;
		if (!(await post(client, locale, delivery, item, bodyOf))) stopped.add(key);
	}
}

// Refusals about the channel, which hold for every post there until an
// admin acts. Any other refusal (Invalid Form Body, say) is about the post,
// which is the Lodestone's and the same for every server: pausing for it
// would pause the category everywhere at once.
const CHANNEL_REFUSALS = new Map<unknown, PauseReason>([
	[RESTJSONErrorCodes.UnknownChannel, 'channel-gone'],
	[RESTJSONErrorCodes.MissingAccess, 'missing-access'],
	[RESTJSONErrorCodes.MissingPermissions, 'missing-permissions'],
	// The page offers only text and announcement channels, never threads.
	[RESTJSONErrorCodes.InvalidActionOnArchivedThread, 'channel-gone'],
]);

/** Sends one post and records it; false when the subscription's later posts should wait for the next read. */
async function post(
	client: NewsClient,
	locale: Locale,
	delivery: PendingDelivery,
	item: NewsItem,
	bodyOf: BodyLookup,
): Promise<boolean> {
	let message: PostedMessage;
	// The server's choice, read as the post goes: an admin may change it any time.
	const mode = announcementModeOf(getNewsSettings(delivery.guild_id));
	const dated = isDatedAnnouncement(locale, delivery.category, item.title);
	try {
		const channel = await client.channels.fetch(delivery.channel_id);
		if (!channel || !channel.isSendable()) {
			pause(delivery, 'channel-gone', `channel ${delivery.channel_id} not found or not sendable`);
			return false;
		}
		// `auto` sends the button too: it stays wherever no event is made.
		message = await channel.send(
			newsMessage(delivery.category, item, delivery.mention_role_id, dated && mode !== 'off'),
		);
	} catch (error) {
		console.error(`Failed to post Lodestone news (guild ${delivery.guild_id}, ${delivery.category}):`, error);
		if (!isRefusedByDiscord(error)) {
			// Network and 5xx errors: tried again at the next read, for a day.
			return false;
		}
		const reason = CHANNEL_REFUSALS.get(error.code);
		if (reason) {
			// The subscription is paused, shown on the FFXIV page, and resumed by saving it there.
			pause(delivery, reason, `Discord refused the post in channel ${delivery.channel_id} (${error.code})`);
			return false;
		}
		// Refused for the post itself: it would be refused again, so it's
		// recorded as delivered and skipped, and the subscription goes on.
		console.error(`Skipping Lodestone post ${item.id} (${locale}): Discord refused it (${error.code}).`);
		recordDelivery(delivery.guild_id, locale, item.id, Date.now(), null);
		return true;
	}
	// Apart from the send: the post is out, so a failure to record it
	// mustn't count as a failed send, which would post it again next read.
	try {
		recordDelivery(delivery.guild_id, locale, item.id, Date.now(), message.id);
	} catch (error) {
		console.error(`Lodestone post ${item.id} sent but not recorded (guild ${delivery.guild_id}):`, error);
	}
	notifyNewsPosted({
		guildId: delivery.guild_id,
		channelId: delivery.channel_id,
		messageId: message.id,
		locale,
		category: delivery.category,
		item,
	});
	// After the post, which is sent whatever comes of its event (C3).
	if (delivery.category === 'maintenance') await maintenanceEvent(client, delivery.guild_id, locale, item);
	if (dated && mode === 'auto') {
		await autoAnnouncementEvent(
			client,
			delivery.guild_id,
			locale,
			item,
			message,
			await bodyOf(delivery.category, item.url),
		);
	}
	return true;
}

function pause(delivery: PendingDelivery, reason: PauseReason, detail: string): void {
	console.error(`Pausing Lodestone ${delivery.category} (guild ${delivery.guild_id}): ${detail}.`);
	pauseNewsSubscription(delivery.guild_id, delivery.category, delivery.channel_id, reason);
}
