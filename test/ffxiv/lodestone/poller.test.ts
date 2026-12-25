import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RESTJSONErrorCodes, type MessageCreateOptions } from 'discord.js';
import { __resetForTests, db } from '../../../src/core/database.ts';
import { startScheduler, stopScheduler } from '../../../src/core/scheduler.ts';
import { LodestoneNewsError } from '../../../src/ffxiv/lodestone/lodestoneNews.ts';
import { claimPostEvent } from '../../../src/ffxiv/lodestone/autoEvents.ts';
import { onNewsPosted } from '../../../src/ffxiv/lodestone/newsEvents.ts';
import {
	__forgetReadsForTests,
	lastRead,
	lodestoneNewsCheck,
	nextFetchAfter,
	type BodySource,
} from '../../../src/ffxiv/lodestone/poller.ts';
import type { LatestNews, Locale, NewsItem, NewsSource } from '../../../src/ffxiv/lodestone/source.ts';
import {
	getNewsSubscriptions,
	removeNewsSubscription,
	recordNewsEvent,
	setAnnouncementEvents,
	setNewsEvents,
	setNewsGeneral,
	setNewsSubscription,
} from '../../../src/ffxiv/lodestone/storage.ts';
import { createMockChannel, createMockClient, discordError } from '../../mocks.ts';
import type { EventsGuild } from '../../../src/ffxiv/lodestone/postEvent.ts';

// Half a minute past noon: the scheduler's polls fall at :01:30, :02:30, …,
// so the first read is at 12:01:30 and the next at 12:08:30, 12:18:30.
const START = Date.UTC(2026, 11, 12, 12, 0, 30);

// The mock client, with the servers whose scheduled events the poller may make (C3).
function newsClient(options: Parameters<typeof createMockClient>[0] = {}, guilds: Record<string, EventsGuild> = {}) {
	return { ...createMockClient(options), guilds: { cache: new Map(Object.entries(guilds)) } };
}

function item(id: string, publishedAt = START): NewsItem {
	return { id, url: `https://na.finalfantasyxiv.com/lodestone/news/detail/${id}`, title: `Post ${id}`, publishedAt };
}

function news(partial: Partial<LatestNews> = {}): LatestNews {
	return { topics: [], notices: [], maintenance: [], updates: [], status: [], developers: [], ...partial };
}

// What the source answers now, per locale; tests change it between reads.
let answers: Partial<Record<Locale, LatestNews>>;
let source: NewsSource & { latest: ReturnType<typeof vi.fn<NewsSource['latest']>> };

function subscribe(
	guildId: string,
	category: 'topics' | 'maintenance' = 'topics',
	mentionRoleId: string | null = null,
) {
	setNewsSubscription(guildId, category, { channelId: `${guildId}-channel`, mentionRoleId }, Date.now());
}

function sent(channel: ReturnType<typeof createMockChannel>): MessageCreateOptions[] {
	return channel.send.mock.calls.map((call) => call[0] as MessageCreateOptions);
}

function titles(channel: ReturnType<typeof createMockChannel>): (string | undefined)[] {
	return sent(channel).map((message) => (message.embeds![0] as { data: { title?: string } }).data.title);
}

// Advances to just past the scheduler's poll at hh:mm:30 of today.
async function advanceTo(hours: number, minutes: number): Promise<void> {
	await vi.advanceTimersByTimeAsync(Date.UTC(2026, 11, 12, hours, minutes, 30) - Date.now());
}

beforeEach(() => {
	__resetForTests();
	__forgetReadsForTests();
	vi.useFakeTimers({ now: START });
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
	answers = { na: news() };
	source = {
		latest: vi.fn<NewsSource['latest']>(async (locale) => {
			const answer = answers[locale];
			if (!answer) throw new LodestoneNewsError(locale, 'HTTP 500');
			return answer;
		}),
	};
});

afterEach(async () => {
	await stopScheduler();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('nextFetchAfter', () => {
	it('is the next :x8 mark, never now', () => {
		expect(nextFetchAfter(Date.UTC(2026, 11, 12, 12, 0, 30))).toBe(Date.UTC(2026, 11, 12, 12, 8));
		expect(nextFetchAfter(Date.UTC(2026, 11, 12, 12, 8))).toBe(Date.UTC(2026, 11, 12, 12, 18));
		expect(nextFetchAfter(Date.UTC(2026, 11, 12, 12, 58, 1))).toBe(Date.UTC(2026, 11, 12, 13, 8));
	});
});

describe('Lodestone news check', () => {
	it('reads nothing while no server follows the news', async () => {
		startScheduler([lodestoneNewsCheck(newsClient(), source)]);
		await advanceTo(12, 30);
		expect(source.latest).not.toHaveBeenCalled();
	});

	it('posts what appeared since the first read, once, to each server following its category', async () => {
		const g1 = createMockChannel();
		const g2 = createMockChannel();
		const client = newsClient({ channels: { 'g1-channel': g1, 'g2-channel': g2 } });
		subscribe('g1', 'topics', 'r1');
		subscribe('g2', 'maintenance');
		answers.na = news({ topics: [item('old')] });
		const posted = vi.fn();
		const stop = onNewsPosted(posted);

		startScheduler([lodestoneNewsCheck(client, source)]);
		await advanceTo(12, 1);
		// The first read only records what's there.
		expect(source.latest).toHaveBeenCalledOnce();
		expect(g1.send).not.toHaveBeenCalled();

		answers.na = news({ topics: [item('new'), item('old')], maintenance: [item('mx')] });
		await advanceTo(12, 8);
		expect(titles(g1)).toEqual(['Post new']);
		expect(sent(g1)[0]).toMatchObject({ content: '<@&r1>', allowedMentions: { parse: [], roles: ['r1'] } });
		expect(titles(g2)).toEqual(['Post mx']);
		expect(posted).toHaveBeenCalledWith(
			expect.objectContaining({ guildId: 'g1', channelId: 'g1-channel', messageId: 'mock-message-id', locale: 'na' }),
		);

		await advanceTo(12, 28);
		expect(source.latest).toHaveBeenCalledTimes(4);
		expect(g1.send).toHaveBeenCalledOnce();
		expect(g2.send).toHaveBeenCalledOnce();
		stop();
	});

	it('reads each locale in use once a read, at its own times rather than every minute', async () => {
		subscribe('g1');
		subscribe('g2');
		setNewsGeneral('g3', { locale: 'jp', moderatorsSee: false }, Date.now());
		subscribe('g3');
		answers.jp = news();

		startScheduler([lodestoneNewsCheck(newsClient(), source)]);
		await advanceTo(12, 7);
		expect(source.latest.mock.calls.map((call) => call[0])).toEqual(['jp', 'na']);
		await advanceTo(12, 8);
		expect(source.latest).toHaveBeenCalledTimes(4);
		await advanceTo(12, 17);
		expect(source.latest).toHaveBeenCalledTimes(4);
	});

	it('logs a locale it can’t read, still reads the others, and tries again at the next time', async () => {
		const channel = createMockChannel();
		subscribe('g1');
		setNewsGeneral('g2', { locale: 'eu', moderatorsSee: false }, Date.now());
		setNewsSubscription('g2', 'topics', { channelId: 'g2-channel', mentionRoleId: null }, Date.now());
		const client = newsClient({ channels: { 'g1-channel': channel } });

		startScheduler([lodestoneNewsCheck(client, source)]);
		await advanceTo(12, 1);
		expect(source.latest.mock.calls.map((call) => call[0])).toEqual(['eu', 'na']);
		expect(console.error).toHaveBeenCalledWith('Lodestone: reading the news failed:', expect.any(LodestoneNewsError));

		answers.na = news({ topics: [item('a')] });
		await advanceTo(12, 7);
		expect(source.latest).toHaveBeenCalledTimes(2);
		await advanceTo(12, 8);
		expect(source.latest).toHaveBeenCalledTimes(4);
		expect(titles(channel)).toEqual(['Post a']);
	});

	it.each([
		['deleted', discordError(RESTJSONErrorCodes.UnknownChannel, 404), 'channel-gone'],
		['out of reach', discordError(RESTJSONErrorCodes.MissingAccess, 403), 'missing-access'],
		['refused', discordError(RESTJSONErrorCodes.MissingPermissions, 403), 'missing-permissions'],
	])('pauses a subscription whose channel Discord says is %s, and stops posting there', async (_, error, reason) => {
		const channel = createMockChannel();
		channel.send.mockRejectedValue(error);
		subscribe('g1');
		subscribe('g1', 'maintenance');

		startScheduler([lodestoneNewsCheck(newsClient({ channels: { 'g1-channel': channel } }), source)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [item('b'), item('a')], maintenance: [item('m')] });
		await advanceTo(12, 8);

		// One try each: the second topic waits, then the subscription is paused.
		expect(titles(channel)).toEqual(['Post m', 'Post a']);
		expect(getNewsSubscriptions('g1')).toMatchObject([
			{ category: 'topics', enabled: 0, paused_reason: reason },
			{ category: 'maintenance', enabled: 0, paused_reason: reason },
		]);
		await advanceTo(12, 18);
		expect(channel.send).toHaveBeenCalledTimes(2);
	});

	it('skips a post Discord refuses for itself, without pausing or trying it again', async () => {
		const channel = createMockChannel();
		channel.send.mockRejectedValueOnce(discordError(RESTJSONErrorCodes.InvalidFormBodyOrContentType, 400));
		subscribe('g1');

		startScheduler([lodestoneNewsCheck(newsClient({ channels: { 'g1-channel': channel } }), source)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [item('b', START + 2), item('a', START + 1)] });
		await advanceTo(12, 8);
		expect(titles(channel)).toEqual(['Post a', 'Post b']);
		expect(getNewsSubscriptions('g1')[0]!.enabled).toBe(1);

		await advanceTo(12, 18);
		expect(channel.send).toHaveBeenCalledTimes(2);
	});

	it('pauses a subscription whose channel is gone or not one it can send in', async () => {
		subscribe('g1');
		startScheduler([lodestoneNewsCheck(newsClient(), source)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [item('a')] });
		await advanceTo(12, 8);
		expect(getNewsSubscriptions('g1')[0]).toMatchObject({
			enabled: 0,
			paused_reason: 'channel-gone',
		});
	});

	it('tries a post that failed for another reason again at the next read, keeping the order', async () => {
		const channel = createMockChannel();
		channel.send.mockRejectedValueOnce(new Error('ECONNRESET'));
		subscribe('g1');

		startScheduler([lodestoneNewsCheck(newsClient({ channels: { 'g1-channel': channel } }), source)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [item('b', START + 2), item('a', START + 1)] });
		await advanceTo(12, 8);
		expect(channel.send).toHaveBeenCalledOnce();
		expect(getNewsSubscriptions('g1')[0]!.enabled).toBe(1);

		await advanceTo(12, 18);
		expect(titles(channel)).toEqual(['Post a', 'Post a', 'Post b']);
	});

	it('finishes the send under way on shutdown, and posts the rest after the restart without repeating it', async () => {
		const channel = createMockChannel();
		let finishSend!: () => void;
		channel.send.mockImplementationOnce(
			() => new Promise((resolve) => (finishSend = () => resolve({ id: 'm1', channelId: 'g1-channel' }))),
		);
		const client = newsClient({ channels: { 'g1-channel': channel } });
		subscribe('g1');

		startScheduler([lodestoneNewsCheck(client, source)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [item('b', START + 2), item('a', START + 1)] });
		await advanceTo(12, 8);
		expect(channel.send).toHaveBeenCalledOnce();

		const stopped = stopScheduler();
		finishSend();
		await stopped;
		expect(titles(channel)).toEqual(['Post a']);

		// A restart: a new check, reading at once.
		startScheduler([lodestoneNewsCheck(client, source)]);
		await advanceTo(12, 10);
		expect(titles(channel)).toEqual(['Post a', 'Post b']);
	});

	it("sends a post to the channel an admin chose during the batch's earlier sends, not the one listed", async () => {
		const first = createMockChannel();
		const second = createMockChannel();
		first.send.mockImplementationOnce(async () => {
			setNewsSubscription('g1', 'topics', { channelId: 'g1-other', mentionRoleId: 'r1' }, Date.now());
			return { id: 'm1', channelId: 'g1-channel' };
		});
		subscribe('g1');

		const client = newsClient({ channels: { 'g1-channel': first, 'g1-other': second } });
		startScheduler([lodestoneNewsCheck(client, source)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [item('b', START + 2), item('a', START + 1)] });
		await advanceTo(12, 8);

		expect(titles(first)).toEqual(['Post a']);
		expect(titles(second)).toEqual(['Post b']);
		expect(sent(second)[0]!.content).toBe('<@&r1>');
	});

	it('sends nothing more for a category turned off, or a locale changed, during the batch', async () => {
		const channel = createMockChannel();
		channel.send.mockImplementationOnce(async () => {
			removeNewsSubscription('g1', 'topics');
			setNewsGeneral('g2', { locale: 'eu', moderatorsSee: false }, Date.now());
			return { id: 'm1', channelId: 'g1-channel' };
		});
		const other = createMockChannel();
		subscribe('g1');
		subscribe('g2');

		const client = newsClient({ channels: { 'g1-channel': channel, 'g2-channel': other } });
		startScheduler([lodestoneNewsCheck(client, source)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [item('b', START + 2), item('a', START + 1)] });
		await advanceTo(12, 8);

		expect(titles(channel)).toEqual(['Post a']);
		expect(other.send).not.toHaveBeenCalled();
	});

	it("keeps each locale's last read for the test post, and nothing for a locale it couldn't read", async () => {
		subscribe('g1');
		setNewsGeneral('g2', { locale: 'eu', moderatorsSee: false }, START);
		subscribe('g2');
		expect(lastRead('na')).toBeUndefined();

		answers.na = news({ topics: [item('a')] });
		startScheduler([lodestoneNewsCheck(newsClient(), source)]);
		await advanceTo(12, 1);

		expect(lastRead('na')?.topics.map((news) => news.id)).toEqual(['a']);
		expect(lastRead('eu')).toBeUndefined();
	});

	it("makes a maintenance post's event after sending it, where the server turned events on", async () => {
		const channel = createMockChannel();
		const create = vi.fn().mockResolvedValue({ id: 'e1' });
		const guild = { scheduledEvents: { create, edit: vi.fn() } };
		subscribe('g1', 'maintenance');
		subscribe('g1', 'topics');
		setNewsEvents('g1', { on: true, kinds: ['all-worlds'], dataCenter: null });

		const client = newsClient({ channels: { 'g1-channel': channel } }, { g1: guild });
		startScheduler([lodestoneNewsCheck(client, source)]);
		await advanceTo(12, 1);
		const window = { start: START + 60 * 60_000, end: START + 3 * 60 * 60_000 };
		answers.na = news({
			maintenance: [{ ...item('m'), title: 'All Worlds Maintenance (Dec. 13)', window }],
			topics: [item('t')],
		});
		await advanceTo(12, 8);

		expect(channel.send).toHaveBeenCalledTimes(2);
		expect(create).toHaveBeenCalledOnce();
		expect(create.mock.calls[0]![0]).toMatchObject({
			name: 'All Worlds Maintenance (Dec. 13)',
			scheduledStartTime: window.start,
			scheduledEndTime: window.end,
		});
	});
	it("puts a Create event button on a dated announcement while the server keeps it on, and records each post's message", async () => {
		const channel = createMockChannel();
		channel.send
			.mockResolvedValueOnce({ id: 'msg1' })
			.mockResolvedValueOnce({ id: 'msg2' })
			.mockResolvedValue({ id: 'msg3' });
		subscribe('g1');
		startScheduler([lodestoneNewsCheck(newsClient({ channels: { 'g1-channel': channel } }), source)]);
		await advanceTo(12, 1);
		answers.na = news({
			topics: [
				{ ...item('s', START + 2), title: 'Starlight Celebration Begins December 17!' },
				{ ...item('v', START + 1), title: 'New Optional Items Available!' },
			],
		});
		await advanceTo(12, 8);

		expect(sent(channel).map((message) => message.components?.length ?? 0)).toEqual([0, 1]);
		expect(db.prepare('SELECT news_id, message_id FROM news_deliveries ORDER BY message_id').all()).toEqual([
			{ news_id: 'v', message_id: 'msg1' },
			{ news_id: 's', message_id: 'msg2' },
		]);

		setAnnouncementEvents('g1', 'off');
		answers.na = news({ topics: [{ ...item('p', START + 3), title: 'Crucible Rankings Season 3 Commences!' }] });
		await advanceTo(12, 18);
		expect(sent(channel)[2]!.components).toBeUndefined();
	});
});

describe('automatic events from announcements (auto)', () => {
	const LIVE = 'Letter from the Producer LIVE Part XCV Airs Friday, January 8!';
	const LIVE_AT = Date.UTC(2027, 0, 8, 11, 0);
	const BODY =
		'Letter from the Producer LIVE Part XCV is scheduled to begin on Friday, January 8, 2027 at 3:00 a.m. (PST).';

	// A server's channel, whose sent posts can be edited, and its events.
	function server(id: string) {
		const channel = createMockChannel();
		const edit = vi.fn().mockResolvedValue({});
		channel.send.mockResolvedValue({ id: `${id}-msg`, edit });
		const create = vi.fn().mockResolvedValue({ id: `${id}-event` });
		return { channel, edit, guild: { scheduledEvents: { create, edit: vi.fn() } } };
	}

	function bodiesOf(entries: Record<string, string>) {
		return vi.fn<BodySource>(async () => new Map(Object.entries(entries)));
	}

	async function postLive(client: ReturnType<typeof newsClient>, bodies: BodySource) {
		startScheduler([lodestoneNewsCheck(client, source, bodies)]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [{ ...item('live'), title: LIVE }] });
		await advanceTo(12, 8);
	}

	const liveKey = item('live').url;

	it('makes the event from the times in the post, swapping its button for the event, Fix times and Remove event', async () => {
		const g1 = server('g1');
		const g2 = server('g2');
		const g3 = server('g3');
		for (const id of ['g1', 'g2', 'g3']) subscribe(id);
		setAnnouncementEvents('g1', 'auto');
		setAnnouncementEvents('g2', 'auto');
		const client = newsClient(
			{ channels: { 'g1-channel': g1.channel, 'g2-channel': g2.channel, 'g3-channel': g3.channel } },
			{ g1: g1.guild, g2: g2.guild, g3: g3.guild },
		);
		const bodies = bodiesOf({ [liveKey]: BODY });
		await postLive(client, bodies);

		// Sent with the Create event button first, as in manual.
		expect(sent(g1.channel)[0]!.components).toHaveLength(1);
		expect(g1.guild.scheduledEvents.create).toHaveBeenCalledWith(
			expect.objectContaining({
				name: LIVE,
				scheduledStartTime: LIVE_AT,
				scheduledEndTime: LIVE_AT + 60 * 60_000,
				description: expect.stringContaining('Made automatically from the times in this Lodestone post'),
			}),
		);
		const row = (
			g1.edit.mock.calls[0]![0] as { components: { toJSON(): { components: unknown[] } }[] }
		).components[0]!.toJSON();
		expect(row.components).toMatchObject([
			{ label: 'Event', url: 'https://discord.com/events/g1/g1-event' },
			{ label: 'Fix times', custom_id: 'lodestone-event-fix' },
			{ label: 'Remove event', custom_id: 'lodestone-event-remove' },
		]);
		expect(
			db.prepare("SELECT guild_id, event_id, starts_at FROM news_events WHERE origin = 'auto' ORDER BY guild_id").all(),
		).toEqual([
			{ guild_id: 'g1', event_id: 'g1-event', starts_at: LIVE_AT },
			{ guild_id: 'g2', event_id: 'g2-event', starts_at: LIVE_AT },
		]);
		// One request for the topics feed, however many servers are in auto; none for g3, in manual.
		expect(bodies).toHaveBeenCalledOnce();
		expect(bodies).toHaveBeenCalledWith('na', 'topics', expect.any(AbortSignal));
		expect(g3.guild.scheduledEvents.create).not.toHaveBeenCalled();
		expect(g3.edit).not.toHaveBeenCalled();
	});

	it("keeps the post's Create event button when its event was made but couldn't be recorded", async () => {
		const g1 = server('g1');
		subscribe('g1');
		setAnnouncementEvents('g1', 'auto');
		const prepare = db.prepare.bind(db);
		vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
			if (sql.includes('INTO news_events')) throw new Error('disk I/O error');
			return prepare(sql);
		});
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		await postLive(
			newsClient({ channels: { 'g1-channel': g1.channel } }, { g1: g1.guild }),
			bodiesOf({ [liveKey]: BODY }),
		);

		expect(g1.guild.scheduledEvents.create).toHaveBeenCalledOnce();
		// Fix times and Remove event couldn't find it, so the button stays.
		expect(g1.edit).not.toHaveBeenCalled();
		expect(log).toHaveBeenCalledWith('Lodestone: event g1-event made but not recorded (guild g1):', expect.any(Error));
		vi.mocked(db.prepare).mockRestore();
	});

	it('asks no feed while no server is in auto, or for a post that looks undated', async () => {
		const g1 = server('g1');
		subscribe('g1');
		const bodies = bodiesOf({});
		startScheduler([
			lodestoneNewsCheck(newsClient({ channels: { 'g1-channel': g1.channel } }, { g1: g1.guild }), source, bodies),
		]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [{ ...item('live'), title: LIVE }] });
		await advanceTo(12, 8);
		setAnnouncementEvents('g1', 'auto');
		answers.na = news({ topics: [item('plain', START + 1), { ...item('live'), title: LIVE }] });
		await advanceTo(12, 18);
		expect(g1.channel.send).toHaveBeenCalledTimes(2);
		expect(bodies).not.toHaveBeenCalled();
	});

	it('leaves the button where the times are unsure, the post is not in the feed, or the feed fails', async () => {
		const g1 = server('g1');
		subscribe('g1');
		setAnnouncementEvents('g1', 'auto');
		const client = newsClient({ channels: { 'g1-channel': g1.channel } }, { g1: g1.guild });
		const bodies = vi
			.fn<BodySource>()
			.mockResolvedValueOnce(
				new Map([
					[
						liveKey,
						'Season 2 starts Friday, January 8, 2027 at 3:00 a.m. (PST) and ends Friday, January 8, 2027 at 5:00 a.m. (PST).',
					],
				]),
			)
			.mockResolvedValueOnce(new Map())
			.mockRejectedValueOnce(new Error('HTTP 503'));
		startScheduler([lodestoneNewsCheck(client, source, bodies)]);
		await advanceTo(12, 1);
		for (const [i, minutes] of [8, 18, 28].entries()) {
			answers.na = news({ topics: [{ ...item(`live${i}`, START + i), url: liveKey, title: LIVE }] });
			await advanceTo(12, minutes);
		}
		expect(g1.channel.send).toHaveBeenCalledTimes(3);
		expect(bodies).toHaveBeenCalledTimes(3);
		expect(g1.guild.scheduledEvents.create).not.toHaveBeenCalled();
		expect(g1.edit).not.toHaveBeenCalled();
		expect(console.error).toHaveBeenCalledWith(
			'Lodestone: reading the feed for post bodies failed:',
			expect.any(Error),
		);
	});

	it('leaves the button when Discord refuses the event', async () => {
		const g1 = server('g1');
		g1.guild.scheduledEvents.create.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingPermissions, 403));
		subscribe('g1');
		setAnnouncementEvents('g1', 'auto');
		await postLive(
			newsClient({ channels: { 'g1-channel': g1.channel } }, { g1: g1.guild }),
			bodiesOf({ [liveKey]: BODY }),
		);
		expect(g1.guild.scheduledEvents.create).toHaveBeenCalledOnce();
		expect(g1.edit).not.toHaveBeenCalled();
		expect(db.prepare('SELECT COUNT(*) AS n FROM news_events').get()).toEqual({ n: 0 });
	});

	it('never sends the post again, nor makes a second event, after the auto path fails', async () => {
		const g1 = server('g1');
		const g2 = server('g2');
		// g1: the event is made but its buttons can't be put on; g2: Discord can't be reached.
		g1.edit.mockRejectedValue(new Error('socket hang up'));
		g2.guild.scheduledEvents.create.mockRejectedValue(new Error('fetch failed'));
		subscribe('g1');
		subscribe('g2');
		setAnnouncementEvents('g1', 'auto');
		setAnnouncementEvents('g2', 'auto');
		const client = newsClient(
			{ channels: { 'g1-channel': g1.channel, 'g2-channel': g2.channel } },
			{ g1: g1.guild, g2: g2.guild },
		);
		await postLive(client, bodiesOf({ [liveKey]: BODY }));
		await advanceTo(12, 18);

		expect(g1.channel.send).toHaveBeenCalledOnce();
		expect(g2.channel.send).toHaveBeenCalledOnce();
		expect(g1.guild.scheduledEvents.create).toHaveBeenCalledOnce();
		expect(g2.guild.scheduledEvents.create).toHaveBeenCalledOnce();
		// g1's event stays recorded, so the Create event button left on its post links it.
		expect(db.prepare("SELECT guild_id FROM news_events WHERE origin = 'auto'").all()).toEqual([{ guild_id: 'g1' }]);
		expect(console.error).toHaveBeenCalledWith(
			"Lodestone: couldn't put the event's buttons on message g1-msg:",
			expect.any(Error),
		);
	});

	it('makes no event for a post a member already made one for', async () => {
		const g1 = server('g1');
		subscribe('g1');
		setAnnouncementEvents('g1', 'auto');
		// As if a member pressed Create event while the feed was read.
		const bodies = vi.fn<BodySource>(async () => {
			recordNewsEvent({
				guild_id: 'g1',
				event_id: 'm1',
				locale: 'na',
				news_id: 'live',
				title_stem: 's',
				starts_at: LIVE_AT,
				ends_at: LIVE_AT + 1,
				created_at: Date.now(),
				origin: 'manual',
			});
			return new Map([[liveKey, BODY]]);
		});
		await postLive(newsClient({ channels: { 'g1-channel': g1.channel } }, { g1: g1.guild }), bodies);
		expect(g1.guild.scheduledEvents.create).not.toHaveBeenCalled();
		expect(g1.edit).not.toHaveBeenCalled();
	});

	it("makes no event while a member's form is making the post's", async () => {
		const g1 = server('g1');
		subscribe('g1');
		setAnnouncementEvents('g1', 'auto');
		const release = claimPostEvent('g1', 'na', 'live');
		await postLive(
			newsClient({ channels: { 'g1-channel': g1.channel } }, { g1: g1.guild }),
			bodiesOf({ [liveKey]: BODY }),
		);
		expect(g1.guild.scheduledEvents.create).not.toHaveBeenCalled();
		release?.();
		// Released, the claim can be taken again.
		const again = claimPostEvent('g1', 'na', 'live');
		expect(again).not.toBeNull();
		again?.();
	});

	it('makes no event, and logs nothing, when shutdown stops the feed read', async () => {
		const g1 = server('g1');
		subscribe('g1');
		setAnnouncementEvents('g1', 'auto');
		const bodies = vi.fn<BodySource>(
			(_locale, _feed, signal) =>
				new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
		);
		startScheduler([
			lodestoneNewsCheck(newsClient({ channels: { 'g1-channel': g1.channel } }, { g1: g1.guild }), source, bodies),
		]);
		await advanceTo(12, 1);
		answers.na = news({ topics: [{ ...item('live'), title: LIVE }] });
		await advanceTo(12, 8);
		expect(bodies).toHaveBeenCalledOnce();

		await stopScheduler();
		expect(g1.channel.send).toHaveBeenCalledOnce();
		expect(g1.guild.scheduledEvents.create).not.toHaveBeenCalled();
		expect(console.error).not.toHaveBeenCalled();
	});
});
