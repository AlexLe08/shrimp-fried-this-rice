import { GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests, db } from '../../../src/core/database.ts';
import {
	EVENT_DESCRIPTION_MAX,
	EVENT_NAME_MAX,
	createPostEvent,
	postEventOptions,
	type EventsGuild,
} from '../../../src/ffxiv/lodestone/postEvent.ts';
import { manualEventFor } from '../../../src/ffxiv/lodestone/storage.ts';

const URL = 'https://na.finalfantasyxiv.com/lodestone/news/detail/0123456789abcdef0123456789abcdef01234567';
const TIMES = { start: 1_000_000, end: 2_000_000 };
const RECORD = {
	locale: 'na',
	news_id: 'n1',
	title_stem: 'stem',
	starts_at: TIMES.start,
	ends_at: TIMES.end,
	created_at: 5,
	origin: 'manual',
} as const;

function guildMaking(id = 'e1') {
	const create = vi.fn(() => Promise.resolve({ id }));
	return { guild: { scheduledEvents: { create, edit: vi.fn() } } as EventsGuild, create };
}

beforeEach(() => {
	__resetForTests();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('postEventOptions', () => {
	it("makes an event outside any channel, seen only in the server, at the post's link, cut to Discord's limits", () => {
		expect(postEventOptions({ name: 'x'.repeat(150), url: URL }, TIMES, 'd'.repeat(1500))).toEqual({
			name: expect.stringMatching(new RegExp(`^x{${EVENT_NAME_MAX - 1}}…$`)),
			scheduledStartTime: TIMES.start,
			scheduledEndTime: TIMES.end,
			privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
			entityType: GuildScheduledEventEntityType.External,
			entityMetadata: { location: URL },
			description: expect.stringMatching(new RegExp(`^d{${EVENT_DESCRIPTION_MAX - 1}}…$`)),
		});
	});

	it("names the Lodestone as the place when the post's link is too long for it", () => {
		const options = postEventOptions({ name: 'Live Letter', url: `${URL}/${'a'.repeat(20)}` }, TIMES, 'd');
		expect(options.entityMetadata).toEqual({ location: 'The Lodestone' });
	});
});

describe('createPostEvent', () => {
	it('makes the event, then records it for the server', async () => {
		const { guild, create } = guildMaking();
		const options = postEventOptions({ name: 'Live Letter', url: URL }, TIMES, 'd');

		expect(await createPostEvent(guild, 'g1', options, RECORD)).toEqual({ eventId: 'e1', recorded: true });

		expect(create).toHaveBeenCalledWith(options);
		expect(manualEventFor('g1', 'na', 'n1')).toMatchObject({ event_id: 'e1', origin: 'manual' });
	});

	it("logs one made but not recorded by its id, for an admin to delete, and says it wasn't", async () => {
		const { guild } = guildMaking('e2');
		vi.spyOn(db, 'prepare').mockImplementationOnce(() => {
			throw new Error('disk I/O error');
		});
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		const made = await createPostEvent(guild, 'g1', postEventOptions({ name: 'n', url: URL }, TIMES, 'd'), RECORD);

		expect(made).toEqual({ eventId: 'e2', recorded: false });
		expect(log).toHaveBeenCalledWith('Lodestone: event e2 made but not recorded (guild g1):', expect.any(Error));
	});

	it('throws when Discord refuses, recording nothing', async () => {
		const refused = new Error('Missing Permissions');
		const guild = { scheduledEvents: { create: vi.fn(() => Promise.reject(refused)), edit: vi.fn() } };

		await expect(
			createPostEvent(guild, 'g1', postEventOptions({ name: 'n', url: URL }, TIMES, 'd'), RECORD),
		).rejects.toBe(refused);
		expect(manualEventFor('g1', 'na', 'n1')).toBeUndefined();
	});
});
