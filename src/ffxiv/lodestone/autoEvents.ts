import {
	GuildScheduledEventEntityType,
	GuildScheduledEventPrivacyLevel,
	RESTJSONErrorCodes,
	type MessageEditOptions,
} from 'discord.js';
import { fitTo, isRefusedByDiscord } from '../../core/discord.ts';
import { autoEventWindow, readAnnouncementTimes } from './announcementTimes.ts';
import { titleStem } from './maintenance.ts';
import type { EventsClient, EventsGuild } from './maintenanceEvents.ts';
import { autoEventRow } from './newsEmbed.ts';
import type { Locale, NewsItem } from './source.ts';
import { autoEventFor, manualEventFor, recordNewsEvent } from './storage.ts';

// Track C's `auto` mode (C5b; decision 0032): a dated announcement whose
// post states its times plainly becomes an event without anyone pressing
// the button. The post goes out first with its Create event button, as in
// `manual`; only once the event is made is the button swapped for a link
// and Fix times and Remove event, so any failure here leaves the button.

// Discord's limits on an event's name, description and location.
const NAME_MAX = 100;
const DESCRIPTION_MAX = 1000;
const LOCATION_MAX = 100;

/** The sent post, as the poller has it: edited to swap its buttons. */
export interface PostedMessage {
	id: string;
	edit(options: MessageEditOptions): Promise<unknown>;
}

/**
 * What the event says, so members know the bot read the times itself and
 * where to check them; once a member fixed them (`corrected`), that instead.
 */
export function autoEventDescription(url: string, endDefaulted: boolean, corrected = false): string {
	return fitTo(
		[
			`Made automatically from the times in this Lodestone post: ${url}`,
			corrected
				? 'A member has since corrected its times.'
				: 'The bot read them itself, so check the post if anything looks off.',
			...(endDefaulted ? ['The post gives no end, so this event lasts an hour.'] : []),
		].join('\n\n'),
		DESCRIPTION_MAX,
	);
}

// Posts whose event is being made now, by the bot (`auto`) or a member's
// Create event form: the post goes out with its button, so a member may
// submit the form while the bot reads the feed or makes the event, and each
// would pass its check before the other's event is recorded. One process,
// so a set is enough.
const making = new Set<string>();

/**
 * Reserves the making of a post's event in a server: the release, or null
 * when the bot or a member is making it already.
 */
export function claimPostEvent(guildId: string, locale: Locale, newsId: string): (() => void) | null {
	const key = `${guildId}:${locale}:${newsId}`;
	if (making.has(key)) return null;
	making.add(key);
	return () => making.delete(key);
}

/**
 * Makes the server's event for a dated announcement it was just sent, when
 * `body` (the post's text, from the Atom feed; undefined when the feed
 * hasn't it) gives times the bot is sure of. Never throws: the post is
 * out, and a failure leaves it its Create event button.
 */
export async function autoAnnouncementEvent(
	client: EventsClient,
	guildId: string,
	locale: Locale,
	item: NewsItem,
	message: PostedMessage,
	body: string | undefined,
	now = Date.now(),
): Promise<void> {
	try {
		await makeAutoEvent(client, guildId, locale, item, message, body, now);
	} catch (error) {
		// Recorded as delivered already: a throw here would only stop the
		// other servers' posts until the next read.
		console.error(`Lodestone: the automatic event for ${item.id} failed (guild ${guildId}):`, error);
	}
}

// Why a post went without its event, a line a server: rare (a dated
// announcement a few times a month), and what an admin would ask about.
const keepsButton = (item: NewsItem, guildId: string) => (why: string) =>
	console.log(`Lodestone: ${item.id} keeps its Create event button (guild ${guildId}): ${why}.`);

async function makeAutoEvent(
	client: EventsClient,
	guildId: string,
	locale: Locale,
	item: NewsItem,
	message: PostedMessage,
	body: string | undefined,
	now: number,
): Promise<void> {
	const keeps = keepsButton(item, guildId);
	if (body === undefined) return keeps('no body in the feed');
	const reading = readAnnouncementTimes(body);
	if ('unsure' in reading) return keeps(`times unsure, ${reading.unsure}`);
	const window = autoEventWindow(reading.times, now);
	if ('unsure' in window) return keeps(`times ${window.unsure}`);
	const guild = client.guilds.cache.get(guildId);
	if (!guild) return keeps('the server is not in the cache');
	// A member pressed the button while the feed was read: theirs stands.
	if (manualEventFor(guildId, locale, item.id) || autoEventFor(guildId, locale, item.id)) {
		return keeps('it has an event already');
	}
	const release = claimPostEvent(guildId, locale, item.id);
	if (!release) return keeps('a member is making its event');
	try {
		await createAutoEvent(guild, guildId, locale, item, message, window, now);
	} finally {
		release();
	}
}

async function createAutoEvent(
	guild: EventsGuild,
	guildId: string,
	locale: Locale,
	item: NewsItem,
	message: PostedMessage,
	window: { start: number; end: number; endDefaulted: boolean },
	now: number,
): Promise<void> {
	const keeps = keepsButton(item, guildId);
	let eventId: string;
	try {
		const event = await guild.scheduledEvents.create({
			name: fitTo(item.title, NAME_MAX),
			scheduledStartTime: window.start,
			scheduledEndTime: window.end,
			privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
			entityType: GuildScheduledEventEntityType.External,
			entityMetadata: { location: item.url.length <= LOCATION_MAX ? item.url : 'The Lodestone' },
			description: autoEventDescription(item.url, window.endDefaulted),
		});
		eventId = event.id;
	} catch (error) {
		if (
			isRefusedByDiscord(error) &&
			error.code === RESTJSONErrorCodes.MaximumNumberOfUncompletedGuildScheduledEventsReached
		) {
			return keeps('the server has 100 events');
		}
		// Missing Create Events among them: the FFXIV page says the bot lacks it.
		console.error(`Lodestone: the automatic event for ${item.id} failed (guild ${guildId}):`, error);
		return;
	}
	try {
		recordNewsEvent({
			guild_id: guildId,
			event_id: eventId,
			locale,
			news_id: item.id,
			title_stem: titleStem(item.title),
			starts_at: window.start,
			ends_at: window.end,
			created_at: now,
			origin: 'auto',
		});
	} catch (error) {
		// Unrecorded, Fix times and Remove event couldn't find it: the
		// button stays, and the log names the event to delete by hand.
		console.error(`Lodestone: event ${eventId} made but not recorded (guild ${guildId}):`, error);
		return;
	}
	try {
		await message.edit({ components: [autoEventRow(guildId, eventId)] });
	} catch (error) {
		// The Create event button stays, and finds this event if pressed.
		console.error(`Lodestone: couldn't put the event's buttons on message ${message.id}:`, error);
	}
}
