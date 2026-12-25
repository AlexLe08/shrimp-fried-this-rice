import {
	GuildScheduledEventEntityType,
	GuildScheduledEventPrivacyLevel,
	type GuildScheduledEventCreateOptions,
} from 'discord.js';
import { fitTo } from '../../core/discord.ts';
import { recordNewsEvent } from './storage.ts';

// What the bot's three ways of making an event from a post share: the
// Create event button, `auto` mode, and maintenance events.

// Discord's limits on an event's name, description and location.
export const EVENT_NAME_MAX = 100;
export const EVENT_DESCRIPTION_MAX = 1000;
const EVENT_LOCATION_MAX = 100;

/** The part of a server the events use; discord.js's Guild fits it. */
export interface EventsGuild {
	scheduledEvents: {
		create(options: GuildScheduledEventCreateOptions): Promise<{ id: string }>;
		edit(id: string, options: { scheduledStartTime?: number; scheduledEndTime: number }): Promise<unknown>;
	};
}

export interface EventsClient {
	guilds: { cache: { get(id: string): EventsGuild | undefined } };
}

/**
 * An event for a post: in no channel, so Discord starts and ends it by its
 * times on its own, seen only in the server, and placed at the post's link
 * where it fits (a Lodestone news URL does, at about 90).
 */
export function postEventOptions(
	post: { name: string; url: string },
	times: { start: number; end: number },
	description: string,
): GuildScheduledEventCreateOptions {
	return {
		name: fitTo(post.name, EVENT_NAME_MAX),
		scheduledStartTime: times.start,
		scheduledEndTime: times.end,
		privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
		entityType: GuildScheduledEventEntityType.External,
		entityMetadata: { location: post.url.length <= EVENT_LOCATION_MAX ? post.url : 'The Lodestone' },
		description: fitTo(description, EVENT_DESCRIPTION_MAX),
	};
}

/**
 * Makes the event, then records it. Throws only when Discord didn't make
 * it. One made but not recorded is logged with its id, for an admin to
 * delete by hand: nothing else knows of it, so a later post could make a
 * second, and Fix times and Remove event can't find it. `recorded` says
 * which, for a caller that must not go on as if it were found.
 */
export async function createPostEvent(
	guild: EventsGuild,
	guildId: string,
	options: GuildScheduledEventCreateOptions,
	record: Omit<Parameters<typeof recordNewsEvent>[0], 'guild_id' | 'event_id'>,
): Promise<{ eventId: string; recorded: boolean }> {
	const { id: eventId } = await guild.scheduledEvents.create(options);
	try {
		recordNewsEvent({ ...record, guild_id: guildId, event_id: eventId });
		return { eventId, recorded: true };
	} catch (error) {
		console.error(`Lodestone: event ${eventId} made but not recorded (guild ${guildId}):`, error);
		return { eventId, recorded: false };
	}
}
