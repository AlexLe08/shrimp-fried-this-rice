import type { Context, Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { isNoLongerMember, isRefusedByDiscord } from '../core/discord.ts';
import { adminMayChoose, hasSend } from '../core/postChannels.ts';
import {
	categoryRefusal,
	lodestonePage,
	readAnnouncementsChange,
	readCategoryChange,
	readEventsChange,
	readGeneralChange,
	readTestCategory,
} from '../ffxiv/lodestone/lodestoneSettings.ts';
import { newsMessage } from '../ffxiv/lodestone/newsEmbed.ts';
import {
	autoEventCounts,
	getNewsSettings,
	getNewsSubscriptions,
	lodestoneTopic,
	removeNewsSubscription,
	setAnnouncementEvents,
	setNewsEvents,
	setNewsGeneral,
	setNewsSubscription,
} from '../ffxiv/lodestone/storage.ts';
import { tiersOf } from '../settings/tiers.ts';
import type { DashboardGuild, DashboardMember } from './access.ts';
import type { Env } from './app.ts';
import type { FfxivRouteOptions } from './ffxivRoutes.ts';
import { createRateLimiter, MINUTE_MS, setRetryAfter } from './rateLimit.ts';
import { fieldsOf, jsonBody, notJson } from './requestBody.ts';
import { SESSION_COOKIE, sessionFromToken } from './sessions.ts';

// The FFXIV page's Lodestone section (decision 0030): the admins' to change,
// as it posts in channels and pings roles for the whole server; its
// moderators see it read-only while the admins' toggle is on, and get a 404
// for it otherwise. Registered by ffxivRoutes.ts, with its options.

// One test post a category a minute per server (the plan's limit): enough to
// check a fix, not enough to spam a channel from the page.
const TEST_POSTS_PER_MINUTE = 1;

export function registerLodestoneRoutes(app: Hono<Env>, options: FfxivRouteOptions): void {
	const {
		now,
		streams,
		guildIn,
		requireAdmin,
		requireModerator,
		freshRights,
		freshMember,
		asksDiscord,
		notFound,
		settingsLimit,
	} = options;
	const testPosts = createRateLimiter(TEST_POSTS_PER_MINUTE, MINUTE_MS, now);

	const pageOf = (guild: DashboardGuild, viewer: DashboardMember, canEdit: boolean) =>
		lodestonePage(
			guild,
			viewer,
			getNewsSettings(guild.id),
			getNewsSubscriptions(guild.id),
			autoEventCounts(guild.id),
			canEdit,
		);
	// A change checks with Discord (decision 0012), then fetches the admin for
	// their permissions in the channel, which the rights don't keep.
	const adminAfresh = async (c: Context<Env>) => {
		const fresh = await freshRights(c);
		const guild = guildIn(c.get('server').id);
		const admin = fresh?.admin && guild ? await freshMember(guild, c.get('session').user_id) : null;
		return guild && admin ? { guild, admin } : null;
	};

	app.get('/api/servers/:guildId/ffxiv/lodestone', requireModerator, asksDiscord, async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		// Read before Discord is asked, which may answer after shutdown has
		// closed the database.
		const settings = getNewsSettings(server.id);
		const subscriptions = getNewsSubscriptions(server.id);
		const counts = autoEventCounts(server.id);
		if (!server.admin && settings.moderators_see !== 1) return notFound(c);
		const viewer = guild && (await freshMember(guild, c.get('session').user_id));
		if (!guild || !viewer) return notFound(c);
		return c.json(lodestonePage(guild, viewer, settings, subscriptions, counts, server.admin));
	});

	// The section's live updates (decision 0020): a pause by the poller, or
	// another admin's change, shows without a reload. The viewer is fetched as
	// the stream opens and at each minute's recheck, which also catches a
	// channel or role changed in Discord, which the topic doesn't hear of.
	app.get('/api/servers/:guildId/ffxiv/lodestone/events', requireModerator, asksDiscord, async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		const token = getCookie(c, SESSION_COOKIE, 'host');
		const userId = c.get('session').user_id;
		if (!server.admin && getNewsSettings(server.id).moderators_see !== 1) return notFound(c);
		let viewer = guild ? await freshMember(guild, userId) : null;
		if (!guild || !viewer) return notFound(c);
		let admin = server.admin;
		// What the page last got, which the minute's recheck compares with.
		let sent = '';
		return streams.open(c, userId, {
			topic: lodestoneTopic(server.id),
			// Synchronous: nothing awaited before the database is read. The
			// toggle turned off ends a moderator's stream.
			read() {
				if (!admin && getNewsSettings(guild.id).moderators_see !== 1) return Promise.resolve({ end: 'not-found' });
				sent = JSON.stringify(pageOf(guild, viewer!, admin));
				return Promise.resolve({ data: sent });
			},
			// The session, then the viewer afresh: one call to Discord a minute,
			// whose roles say whether they're still an admin or a moderator, and
			// whose permissions which channels they see. Discord failing to
			// answer keeps the stream as it is; only its saying they've left ends it.
			async recheck(signal) {
				if (!sessionFromToken(token, now())) return 'signed-out';
				let fresh: DashboardMember;
				try {
					fresh = await guild.members.fetch({ user: userId, force: true, cache: false });
				} catch (error) {
					if (isNoLongerMember(error)) return 'not-found';
					console.error(`Dashboard: couldn't recheck member ${userId} in ${guild.id}:`, error);
					return null;
				}
				if (signal.aborted) return null;
				const tiers = tiersOf(guild, fresh);
				if (!tiers.moderator) return 'not-found';
				if (!tiers.admin && getNewsSettings(guild.id).moderators_see !== 1) return 'not-found';
				viewer = fresh;
				admin = tiers.admin;
				return JSON.stringify(pageOf(guild, fresh, admin)) === sent ? null : 'reread';
			},
		});
	});

	// The admins' changes, each the same steps: the body read, then the admin
	// asked of Discord afresh, then the change, answered with the section as
	// it now is, unless the change answers itself (a refusal, the test post).
	const lodestoneWrite = <T>(
		path: string,
		read: (body: Record<string, unknown>) => T | null,
		apply: (
			c: Context<Env>,
			found: { guild: DashboardGuild; admin: DashboardMember },
			input: T,
		) => Response | undefined | Promise<Response>,
	) => {
		app.post(`/api/servers/:guildId/ffxiv/lodestone/${path}`, requireAdmin, settingsLimit, async (c) => {
			const body = await jsonBody(c);
			if (body === undefined) return notJson(c);
			const input = read(fieldsOf(body));
			if (!input) return c.json({ error: 'invalid' }, 400);
			const found = await adminAfresh(c);
			if (!found) return notFound(c);
			return (await apply(c, found, input)) ?? c.json(pageOf(found.guild, found.admin, true));
		});
	};

	// One category on (its channel and role) or off. Saving a paused one
	// resumes it, receiving posts from now.
	lodestoneWrite('categories', readCategoryChange, (c, { guild, admin }, change) => {
		const { category, channelId, mentionRoleId } = change;
		if (channelId === null) {
			removeNewsSubscription(guild.id, category);
			return undefined;
		}
		const saved = getNewsSubscriptions(guild.id).find((s) => s.category === category);
		const refusal = categoryRefusal(guild, admin, { category, channelId, mentionRoleId }, saved);
		if (refusal) return c.json({ error: refusal }, 400);
		setNewsSubscription(guild.id, category, { channelId, mentionRoleId }, now());
		return undefined;
	});

	// The region and the moderators' toggle, sent whole.
	lodestoneWrite('settings', readGeneralChange, (_c, { guild }, change) => {
		setNewsGeneral(guild.id, change, now());
		return undefined;
	});

	// Maintenance events (C3), on or off, the kinds that get one and the
	// server's data center, sent whole. A route of its own, beside the
	// region's, so a page built before it still saves the region.
	lodestoneWrite('events', readEventsChange, (_c, { guild }, change) => {
		setNewsEvents(guild.id, change);
		return undefined;
	});

	// Other announcements: whether one that looks dated gets nothing, a Create
	// event button (C4), or an event read from the post (`auto`, C5b). Only on
	// new posts: posts already sent keep what they have.
	lodestoneWrite('announcements', readAnnouncementsChange, (_c, { guild }, mode) => {
		setAnnouncementEvents(guild.id, mode);
		return undefined;
	});

	// The newest post of a category, sent to its channel to check the setup:
	// from the poller's last read, so it asks Lodestone News nothing (decision
	// 0031's bound); pinging no one; not recorded as delivered, so the poller
	// still sends it if it's new. A paused category may be tested too: that's
	// how an admin checks a fix before saving it again.
	lodestoneWrite('test', readTestCategory, async (c, { guild, admin }, category) => {
		const subscription = getNewsSubscriptions(guild.id).find((s) => s.category === category);
		if (!subscription) return c.json({ error: 'not-subscribed' }, 400);
		const channel = guild.channels.cache.get(subscription.channel_id);
		if (!channel || !hasSend(channel) || !adminMayChoose(guild, admin, channel.id)) {
			return c.json({ error: 'unusable-channel' }, 400);
		}
		const item = options.latestNews(getNewsSettings(guild.id).locale)?.[category][0];
		if (!item) return c.json({ error: 'no-news-yet' }, 409);
		const wait = testPosts.take(`${guild.id}:${category}`);
		if (wait > 0) {
			setRetryAfter(c, wait);
			return c.json({ error: 'too-soon' }, 429);
		}
		// Read before the post is sent, which may finish after shutdown has
		// closed the database; the post changes nothing the section shows.
		const page = pageOf(guild, admin, true);
		try {
			await channel.send({ ...newsMessage(category, item, null), allowedMentions: { parse: [] } });
		} catch (error) {
			console.error(`Dashboard: the Lodestone test post failed (guild ${guild.id}, ${category}):`, error);
			return isRefusedByDiscord(error) ? c.json({ error: 'refused' }, 400) : c.json({ error: 'failed' }, 502);
		}
		return c.json({ sent: true, ...page });
	});
}
