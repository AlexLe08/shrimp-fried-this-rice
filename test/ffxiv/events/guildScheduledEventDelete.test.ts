import type { GuildScheduledEvent } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import { changeCount } from '../../../src/core/liveUpdates.ts';
import event from '../../../src/ffxiv/events/guildScheduledEventDelete.ts';
import {
	autoEventCounts,
	eventFor,
	lodestoneTopic,
	recordNewsEvent,
	type EventOrigin,
} from '../../../src/ffxiv/lodestone/storage.ts';

const NOW = Date.UTC(2026, 11, 14, 12);
const HOUR = 60 * 60_000;

// An event of the bot's, ending an hour from now unless said otherwise.
const record = (eventId: string, origin: EventOrigin, endsAt = NOW + HOUR) =>
	recordNewsEvent({
		guild_id: 'g1',
		event_id: eventId,
		locale: 'na',
		news_id: eventId,
		title_stem: `stem-${eventId}`,
		starts_at: endsAt - HOUR,
		ends_at: endsAt,
		created_at: NOW - HOUR,
		origin,
	});

const deleted = (guildId: string, id: string) => event.execute({ guildId, id } as unknown as GuildScheduledEvent);

beforeEach(() => {
	__resetForTests();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

afterEach(() => {
	vi.useRealTimers();
});

describe("ffxiv's guildScheduledEventDelete", () => {
	it("marks the bot's auto event removed at once, telling the FFXIV page", () => {
		record('a1', 'auto');
		record('a2', 'auto');
		const before = changeCount(lodestoneTopic('g1'));

		deleted('g1', 'a1');

		expect(autoEventCounts('g1')).toEqual({ made: 2, corrected: 0, removed: 1 });
		expect(changeCount(lodestoneTopic('g1')) - before).toBe(1);
	});

	it('marks a maintenance event dismissed, so a follow-up never makes it again', () => {
		record('m1', 'maintenance');
		deleted('g1', 'm1');
		expect(eventFor('g1', 'na', 'stem-m1', { start: NOW, end: NOW + HOUR })).toMatchObject({ dismissed: 1 });
	});

	it('counts no deletion after the event ended: Discord tidying, not a member removing it', () => {
		record('a1', 'auto', NOW - 1);
		deleted('g1', 'a1');
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 0 });
	});

	it("leaves alone events that aren't the bot's, or another server's", () => {
		record('a1', 'auto');
		const before = changeCount(lodestoneTopic('g1'));
		deleted('g1', 'someone-elses');
		deleted('g2', 'a1');
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 0 });
		expect(changeCount(lodestoneTopic('g1'))).toBe(before);
	});
});
