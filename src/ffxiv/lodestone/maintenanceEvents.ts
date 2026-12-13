import {
	GuildScheduledEventEntityType,
	GuildScheduledEventPrivacyLevel,
	RESTJSONErrorCodes,
	type GuildScheduledEventCreateOptions,
} from 'discord.js';
import { fitTo, isRefusedByDiscord } from '../../core/discord.ts';
import { EVENT_LOCALES, maintenanceKind, titleStem } from './maintenance.ts';
import type { Locale, NewsItem } from './source.ts';
import {
	dismissNewsEvent,
	eventFor,
	eventKindsOf,
	getNewsSettings,
	moveNewsEvent,
	recordNewsEvent,
	type NewsEvent,
	type NewsGuildSettings,
} from './storage.ts';

// Discord scheduled events made from maintenance posts (C3; decision 0031,
// Track C's rules): one per maintenance, edited by its follow-ups, never
// made again once a human deleted it. External events (no channel), which
// Discord starts and ends by their times on its own.

// Discord's limits on an event's name, description and location.
const NAME_MAX = 100;
const DESCRIPTION_MAX = 1000;
const LOCATION_MAX = 100;
// A maintenance already under way (an emergency, or one found after a
// restart) starts a minute from now: Discord's docs don't say whether a
// past start is refused, and an event that starts at once reads the same.
export const START_LEAD_MS = 60_000;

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

export type EventPlan =
	| { action: 'create'; start: number; end: number }
	/** `start` null for an event already under way, whose start Discord won't move. */
	| { action: 'edit'; eventId: string; start: number | null; end: number }
	| { action: 'skip'; reason: 'off' | 'locale' | 'no-window' | 'kind' | 'dismissed' | 'over' };

/**
 * What to do with a server's event for a maintenance post it was just sent:
 * pure, so each of Track C's rules is a test. `existing` is the event an
 * earlier post about the same maintenance made, if any.
 */
export function planMaintenanceEvent(
	settings: NewsGuildSettings,
	locale: Locale,
	item: NewsItem,
	existing: NewsEvent | undefined,
	now: number,
): EventPlan {
	if (settings.events_on !== 1) return { action: 'skip', reason: 'off' };
	if (!EVENT_LOCALES.includes(locale)) return { action: 'skip', reason: 'locale' };
	const { window } = item;
	// No times, or times that can't be right (C0's German end before its start).
	if (!window || window.end <= window.start) return { action: 'skip', reason: 'no-window' };
	const { kind, dataCenters } = maintenanceKind(item.title);
	if (!eventKindsOf(settings).includes(kind)) return { action: 'skip', reason: 'kind' };
	if (kind === 'data-center' && !(settings.data_center && dataCenters.includes(settings.data_center))) {
		return { action: 'skip', reason: 'kind' };
	}
	if (existing?.dismissed) return { action: 'skip', reason: 'dismissed' };
	const underWay = existing !== undefined && existing.starts_at <= now;
	const soon = now + START_LEAD_MS;
	if (window.end <= soon) {
		// A follow-up saying a maintenance under way already ended (C0: the
		// Lodestone's Dec. 7 one ended at 06:30, not 10:00) ends its event
		// now, rather than leave it running for hours. Otherwise it's over:
		// an event would end before it began.
		if (underWay && existing.ends_at > soon)
			return { action: 'edit', eventId: existing.event_id, start: null, end: soon };
		return { action: 'skip', reason: 'over' };
	}
	const start = Math.max(window.start, soon);
	if (!existing) return { action: 'create', start, end: window.end };
	return { action: 'edit', eventId: existing.event_id, start: underWay ? null : start, end: window.end };
}

function eventOptions(item: NewsItem, start: number, end: number): GuildScheduledEventCreateOptions {
	return {
		name: fitTo(item.title, NAME_MAX),
		scheduledStartTime: start,
		scheduledEndTime: end,
		privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
		entityType: GuildScheduledEventEntityType.External,
		// The post's link, where it fits (a Lodestone news URL does, at about 90).
		entityMetadata: { location: item.url.length <= LOCATION_MAX ? item.url : 'The Lodestone' },
		description: fitTo(`Maintenance announced on the Lodestone.\n\n${item.url}`, DESCRIPTION_MAX),
	};
}

/**
 * Makes or edits the server's event for a maintenance post it was just sent,
 * by `planMaintenanceEvent`. Never throws: the post is out whatever comes of
 * its event, and a failure is logged, not tried again (the next follow-up
 * may edit it).
 */
export async function maintenanceEvent(
	client: EventsClient,
	guildId: string,
	locale: Locale,
	item: NewsItem,
	now = Date.now(),
): Promise<void> {
	try {
		const existing = item.window && eventFor(guildId, locale, titleStem(item.title), item.window);
		const plan = planMaintenanceEvent(getNewsSettings(guildId), locale, item, existing || undefined, now);
		if (plan.action === 'skip') return;
		const guild = client.guilds.cache.get(guildId);
		if (!guild) return;
		if (plan.action === 'create') {
			const event = await guild.scheduledEvents.create(eventOptions(item, plan.start, plan.end));
			try {
				recordNewsEvent({
					guild_id: guildId,
					event_id: event.id,
					locale,
					news_id: item.id,
					title_stem: titleStem(item.title),
					starts_at: plan.start,
					ends_at: plan.end,
					created_at: now,
				});
			} catch (error) {
				// Made but not recorded: a follow-up would make a second, so the
				// log names it for an admin to delete by hand if one does.
				console.error(`Lodestone: event ${event.id} made but not recorded (guild ${guildId}):`, error);
			}
			return;
		}
		try {
			await guild.scheduledEvents.edit(plan.eventId, {
				...(plan.start !== null && { scheduledStartTime: plan.start }),
				scheduledEndTime: plan.end,
			});
		} catch (error) {
			if (isRefusedByDiscord(error) && error.code === RESTJSONErrorCodes.UnknownGuildScheduledEvent) {
				// Deleted by a human: they didn't want it, so it's never made again.
				dismissNewsEvent(guildId, plan.eventId);
				return;
			}
			throw error;
		}
		moveNewsEvent(guildId, plan.eventId, { start: plan.start ?? existing!.starts_at, end: plan.end });
	} catch (error) {
		if (
			isRefusedByDiscord(error) &&
			error.code === RESTJSONErrorCodes.MaximumNumberOfUncompletedGuildScheduledEventsReached
		) {
			console.error(`Lodestone: no event for ${item.id} (guild ${guildId}): the server has 100 events.`);
			return;
		}
		// Missing Create Events among them: the FFXIV page says the bot lacks it.
		console.error(`Lodestone: the maintenance event for ${item.id} failed (guild ${guildId}):`, error);
	}
}
