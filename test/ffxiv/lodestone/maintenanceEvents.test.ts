import { GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel, RESTJSONErrorCodes } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests, db } from '../../../src/core/database.ts';
import {
	START_LEAD_MS,
	maintenanceEvent,
	planMaintenanceEvent,
} from '../../../src/ffxiv/lodestone/maintenanceEvents.ts';
import type { EventsGuild } from '../../../src/ffxiv/lodestone/postEvent.ts';
import type { NewsItem } from '../../../src/ffxiv/lodestone/source.ts';
import {
	getNewsSettings,
	recordNewsEvent,
	setNewsEvents,
	type NewsEvent,
	type NewsGuildSettings,
} from '../../../src/ffxiv/lodestone/storage.ts';
import { discordError } from '../../mocks.ts';

const HOUR = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 13, 12);

function maintenance(title: string, start: number, end: number, id = 'm1'): NewsItem {
	return {
		id,
		url: `https://na.finalfantasyxiv.com/lodestone/news/detail/${id}`,
		title,
		publishedAt: NOW,
		window: { start, end },
	};
}

const ALL_WORLDS = 'All Worlds Maintenance (Dec. 14)';
const on = (rest: Partial<NewsGuildSettings> = {}): NewsGuildSettings => ({
	guild_id: 'g1',
	locale: 'na',
	moderators_see: 0,
	events_on: 1,
	event_kinds: 'all-worlds',
	data_center: null,
	announcement_events: 'manual',
	...rest,
});
const existing = (rest: Partial<NewsEvent> = {}): NewsEvent => ({
	guild_id: 'g1',
	event_id: 'e1',
	locale: 'na',
	news_id: 'm0',
	title_stem: 'allworldsmaintenance(dec.14)',
	starts_at: NOW + HOUR,
	ends_at: NOW + 3 * HOUR,
	dismissed: 0,
	created_at: NOW - HOUR,
	origin: 'maintenance',
	corrected: 0,
	...rest,
});

describe('planMaintenanceEvent', () => {
	const ahead = maintenance(ALL_WORLDS, NOW + HOUR, NOW + 3 * HOUR);

	it('makes an event for a ticked kind with a window ahead', () => {
		expect(planMaintenanceEvent(on(), 'na', ahead, undefined, NOW)).toEqual({
			action: 'create',
			start: NOW + HOUR,
			end: NOW + 3 * HOUR,
		});
	});

	it('starts one already under way a minute from now, with its real end', () => {
		const underWay = maintenance(ALL_WORLDS, NOW - HOUR, NOW + HOUR);
		expect(planMaintenanceEvent(on(), 'eu', underWay, undefined, NOW)).toEqual({
			action: 'create',
			start: NOW + START_LEAD_MS,
			end: NOW + HOUR,
		});
	});

	it.each([
		['events off', on({ events_on: 0 }), 'na', ahead, 'off'],
		['a locale whose times C0 found unreliable', on(), 'de', ahead, 'locale'],
		['a locale with no times', on(), 'jp', ahead, 'locale'],
		['no window', on(), 'na', { id: 'm1', url: ahead.url, title: ALL_WORLDS, publishedAt: NOW }, 'no-window'],
		['a window ending before it starts', on(), 'na', maintenance(ALL_WORLDS, NOW + 2 * HOUR, NOW + HOUR), 'no-window'],
		[
			'a kind not ticked',
			on(),
			'na',
			maintenance('Mog Station Maintenance (Dec. 14)', NOW + HOUR, NOW + 2 * HOUR),
			'kind',
		],
		[
			"another data center's",
			on({ event_kinds: 'data-center', data_center: 'Light' }),
			'na',
			maintenance('Aether Data Center Maintenance (Dec. 14)', NOW + HOUR, NOW + 2 * HOUR),
			'kind',
		],
		[
			'a data center with none chosen',
			on({ event_kinds: 'data-center' }),
			'na',
			maintenance('Aether Data Center Maintenance (Dec. 14)', NOW + HOUR, NOW + 2 * HOUR),
			'kind',
		],
		['a window over', on(), 'na', maintenance(ALL_WORLDS, NOW - 2 * HOUR, NOW - HOUR), 'over'],
	] as const)('skips %s', (_, settings, locale, item, reason) => {
		expect(planMaintenanceEvent(settings, locale, item, undefined, NOW)).toEqual({ action: 'skip', reason });
	});

	it("makes one for the server's own data center when that kind is ticked", () => {
		const aether = maintenance('Aether Data Center Maintenance (Dec. 14)', NOW + HOUR, NOW + 2 * HOUR);
		expect(
			planMaintenanceEvent(on({ event_kinds: 'data-center', data_center: 'Aether' }), 'na', aether, undefined, NOW),
		).toMatchObject({ action: 'create' });
	});

	it("edits the event a follow-up's maintenance already has, its start too until it's under way", () => {
		const followUp = maintenance(`${ALL_WORLDS}: Follow-up`, NOW + 2 * HOUR, NOW + 4 * HOUR, 'm2');
		expect(planMaintenanceEvent(on(), 'na', followUp, existing(), NOW)).toEqual({
			action: 'edit',
			eventId: 'e1',
			start: NOW + 2 * HOUR,
			end: NOW + 4 * HOUR,
		});
		expect(planMaintenanceEvent(on(), 'na', followUp, existing({ starts_at: NOW - HOUR }), NOW)).toEqual({
			action: 'edit',
			eventId: 'e1',
			start: null,
			end: NOW + 4 * HOUR,
		});
	});

	it("makes one for a maintenance naming several data centers, the server's among them", () => {
		const several = maintenance(
			'Aether, Crystal, and Primal Data Center Maintenance (Dec. 14)',
			NOW + HOUR,
			NOW + 2 * HOUR,
		);
		const settings = on({ event_kinds: 'data-center', data_center: 'Primal' });
		expect(planMaintenanceEvent(settings, 'na', several, undefined, NOW)).toMatchObject({ action: 'create' });
	});

	it('ends an event under way now when a follow-up says the maintenance already ended', () => {
		const endedEarly = maintenance(`${ALL_WORLDS}: Completed Early`, NOW - 2 * HOUR, NOW - HOUR, 'm2');
		const running = existing({ starts_at: NOW - 2 * HOUR, ends_at: NOW + HOUR });
		expect(planMaintenanceEvent(on(), 'na', endedEarly, running, NOW)).toEqual({
			action: 'edit',
			eventId: 'e1',
			start: null,
			end: NOW + START_LEAD_MS,
		});
		// Already ending within the minute: nothing to change.
		expect(
			planMaintenanceEvent(on(), 'na', endedEarly, existing({ starts_at: NOW - 2 * HOUR, ends_at: NOW + 1 }), NOW),
		).toEqual({ action: 'skip', reason: 'over' });
	});

	it('never edits or remakes an event a human deleted', () => {
		expect(planMaintenanceEvent(on(), 'na', ahead, existing({ dismissed: 1 }), NOW)).toEqual({
			action: 'skip',
			reason: 'dismissed',
		});
	});
});

describe('maintenanceEvent', () => {
	let guild: { scheduledEvents: { create: ReturnType<typeof vi.fn>; edit: ReturnType<typeof vi.fn> } };
	const client = () => ({ guilds: { cache: new Map<string, EventsGuild>([['g1', guild as unknown as EventsGuild]]) } });
	const events = () => db.prepare('SELECT * FROM news_events ORDER BY created_at').all() as NewsEvent[];

	beforeEach(() => {
		__resetForTests();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		guild = {
			scheduledEvents: { create: vi.fn().mockResolvedValue({ id: 'e1' }), edit: vi.fn().mockResolvedValue({}) },
		};
		setNewsEvents('g1', { on: true, kinds: ['all-worlds'], dataCenter: null });
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('makes an external event linking the post, and records it', async () => {
		const item = maintenance(ALL_WORLDS, NOW + HOUR, NOW + 3 * HOUR);

		await maintenanceEvent(client(), 'g1', 'na', item, NOW);

		expect(guild.scheduledEvents.create).toHaveBeenCalledWith({
			name: ALL_WORLDS,
			scheduledStartTime: NOW + HOUR,
			scheduledEndTime: NOW + 3 * HOUR,
			privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
			entityType: GuildScheduledEventEntityType.External,
			entityMetadata: { location: item.url },
			description: `Maintenance announced on the Lodestone.\n\n${item.url}`,
		});
		expect(events()).toEqual([
			{
				guild_id: 'g1',
				event_id: 'e1',
				locale: 'na',
				news_id: 'm1',
				title_stem: 'allworldsmaintenance(dec.14)',
				starts_at: NOW + HOUR,
				ends_at: NOW + 3 * HOUR,
				dismissed: 0,
				created_at: NOW,
				origin: 'maintenance',
				corrected: 0,
			},
		]);
	});

	it('edits it for a follow-up, matched by title and window, and moves the record so the next one matches', async () => {
		await maintenanceEvent(client(), 'g1', 'na', maintenance(ALL_WORLDS, NOW + HOUR, NOW + 3 * HOUR), NOW);
		await maintenanceEvent(
			client(),
			'g1',
			'na',
			maintenance(`${ALL_WORLDS}: Follow-up`, NOW + HOUR, NOW + 5 * HOUR, 'm2'),
			NOW,
		);
		await maintenanceEvent(
			client(),
			'g1',
			'na',
			maintenance(`${ALL_WORLDS}: Completed Early`, NOW + HOUR, NOW + 4 * HOUR, 'm3'),
			NOW,
		);

		expect(guild.scheduledEvents.create).toHaveBeenCalledOnce();
		expect(guild.scheduledEvents.edit.mock.calls).toEqual([
			['e1', { scheduledStartTime: NOW + HOUR, scheduledEndTime: NOW + 5 * HOUR }],
			['e1', { scheduledStartTime: NOW + HOUR, scheduledEndTime: NOW + 4 * HOUR }],
		]);
		expect(events()).toMatchObject([{ event_id: 'e1', starts_at: NOW + HOUR, ends_at: NOW + 4 * HOUR }]);
	});

	it("makes a second event for another maintenance sharing the window, as the title doesn't match", async () => {
		guild.scheduledEvents.create.mockResolvedValueOnce({ id: 'e1' }).mockResolvedValueOnce({ id: 'e2' });
		setNewsEvents('g1', { on: true, kinds: ['all-worlds', 'companion'], dataCenter: null });

		await maintenanceEvent(client(), 'g1', 'na', maintenance(ALL_WORLDS, NOW + HOUR, NOW + 3 * HOUR), NOW);
		await maintenanceEvent(
			client(),
			'g1',
			'na',
			maintenance('COMPANION App Maintenance (Dec. 14)', NOW + HOUR, NOW + 3 * HOUR, 'c1'),
			NOW,
		);

		expect(events().map((event) => event.event_id)).toEqual(['e1', 'e2']);
	});

	it('marks an event a human deleted as dismissed, and makes it no more', async () => {
		recordNewsEvent({ ...existing(), created_at: NOW - HOUR });
		guild.scheduledEvents.edit.mockRejectedValue(discordError(RESTJSONErrorCodes.UnknownGuildScheduledEvent, 404));
		const followUp = maintenance(`${ALL_WORLDS}: Follow-up`, NOW + HOUR, NOW + 4 * HOUR, 'm2');

		await maintenanceEvent(client(), 'g1', 'na', followUp, NOW);
		await maintenanceEvent(client(), 'g1', 'na', { ...followUp, id: 'm3' }, NOW);

		expect(events()).toMatchObject([{ event_id: 'e1', dismissed: 1 }]);
		expect(guild.scheduledEvents.edit).toHaveBeenCalledOnce();
		expect(guild.scheduledEvents.create).not.toHaveBeenCalled();
	});

	it("logs and goes on when Discord refuses one, at the server's 100 events or without Create Events", async () => {
		for (const code of [
			RESTJSONErrorCodes.MaximumNumberOfUncompletedGuildScheduledEventsReached,
			RESTJSONErrorCodes.MissingPermissions,
		]) {
			guild.scheduledEvents.create.mockRejectedValueOnce(discordError(code, 400));
			await expect(
				maintenanceEvent(client(), 'g1', 'na', maintenance(ALL_WORLDS, NOW + HOUR, NOW + 3 * HOUR), NOW),
			).resolves.toBeUndefined();
		}
		expect(events()).toEqual([]);
		expect(console.error).toHaveBeenCalledTimes(2);
	});

	it('asks Discord nothing when events are off', async () => {
		setNewsEvents('g1', { on: false, kinds: ['all-worlds'], dataCenter: null });
		expect(getNewsSettings('g1').events_on).toBe(0);

		await maintenanceEvent(client(), 'g1', 'na', maintenance(ALL_WORLDS, NOW + HOUR, NOW + 3 * HOUR), NOW);

		expect(guild.scheduledEvents.create).not.toHaveBeenCalled();
	});
});
