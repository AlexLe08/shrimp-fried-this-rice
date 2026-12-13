import { RESTJSONErrorCodes, type MessageCreateOptions } from 'discord.js';
import { isRefusedByDiscord } from '../../core/discord.ts';
import type { ScheduledCheck } from '../../core/scheduler.ts';
import { lodestoneNews } from './lodestoneNews.ts';
import { newsMessage } from './newsEmbed.ts';
import { notifyNewsPosted } from './newsEvents.ts';
import type { Locale, NewsItem, NewsSource } from './source.ts';
import {
	localesInUse,
	pauseNewsSubscription,
	pendingDeliveries,
	pruneNews,
	recordDelivery,
	recordLatestNews,
	type PendingDelivery,
} from './storage.ts';

// The part of the client the check uses, so tests can pass a plain fake
// (as RecruitClient is for the follow-ups).
export interface NewsClient {
	channels: { fetch(id: string): Promise<NewsChannel | null> };
}

interface Sendable {
	send(options: MessageCreateOptions): Promise<{ id: string }>;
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

/**
 * The Lodestone check for startScheduler. The scheduler runs it every
 * minute; it reads only at its own times, starting with the first run after
 * the bot is ready, so posts that appeared during a restart are caught up.
 */
export function lodestoneNewsCheck(client: NewsClient, source: NewsSource = lodestoneNews): ScheduledCheck {
	let nextFetchAt = 0;
	return {
		name: 'Lodestone news',
		async run(signal) {
			const now = Date.now();
			if (now < nextFetchAt) return;
			// Set first: a failed read waits for the next time, not the next minute.
			nextFetchAt = nextFetchAfter(now);
			await pollNews(client, source, signal);
		},
	};
}

async function pollNews(client: NewsClient, source: NewsSource, signal: AbortSignal): Promise<void> {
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
		recordLatestNews(locale, news, Date.now());
		const byId = new Map(Object.values(news).flatMap((items) => items.map((item) => [item.id, item] as const)));
		await deliver(client, locale, byId, signal);
	}
}

// The pending posts, in order, one subscription at a time. A post owed but
// no longer in the read (gone from the source's latest within the day) is
// skipped; it ages out of the delivery window.
async function deliver(
	client: NewsClient,
	locale: Locale,
	byId: Map<string, NewsItem>,
	signal: AbortSignal,
): Promise<void> {
	// Subscriptions that failed this read: the rest of their posts wait, in order, for the next.
	const stopped = new Set<string>();
	for (const delivery of pendingDeliveries(locale, Date.now())) {
		if (signal.aborted) return;
		const key = `${delivery.guild_id}:${delivery.category}`;
		if (stopped.has(key)) continue;
		const item = byId.get(delivery.news_id);
		if (!item) continue;
		if (!(await post(client, locale, delivery, item))) stopped.add(key);
	}
}

/** Sends one post and records it; false when it failed. */
async function post(client: NewsClient, locale: Locale, delivery: PendingDelivery, item: NewsItem): Promise<boolean> {
	try {
		const channel = await client.channels.fetch(delivery.channel_id);
		if (!channel || !channel.isSendable()) {
			pause(delivery, `channel ${delivery.channel_id} not found or not sendable`);
			return false;
		}
		const message = await channel.send(newsMessage(delivery.category, item, delivery.mention_role_id));
		recordDelivery(delivery.guild_id, locale, item.id, Date.now());
		notifyNewsPosted({
			guildId: delivery.guild_id,
			channelId: delivery.channel_id,
			messageId: message.id,
			locale,
			category: delivery.category,
			item,
		});
		return true;
	} catch (error) {
		console.error(`Failed to post Lodestone news (guild ${delivery.guild_id}, ${delivery.category}):`, error);
		// A deleted channel or a refusal (missing access or permissions) would
		// fail every read until an admin acts, so the subscription is paused,
		// shown on the FFXIV page, and resumed by saving it there. Network and
		// 5xx errors are tried again at the next read.
		if (isRefusedByDiscord(error)) {
			const gone = error.code === RESTJSONErrorCodes.UnknownChannel;
			pause(delivery, gone ? `channel ${delivery.channel_id} was deleted` : `Discord refused the post (${error.code})`);
		}
		return false;
	}
}

function pause(delivery: PendingDelivery, reason: string): void {
	console.error(`Pausing Lodestone ${delivery.category} (guild ${delivery.guild_id}): ${reason}.`);
	pauseNewsSubscription(delivery.guild_id, delivery.category, delivery.channel_id, reason);
}
