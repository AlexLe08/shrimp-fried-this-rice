import {
	GuildScheduledEventEntityType,
	GuildScheduledEventPrivacyLevel,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	type ButtonInteraction,
	type ModalSubmitInteraction,
} from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests, db } from '../../../src/core/database.ts';
import {
	CREATE_EVENT_MODAL,
	DEFAULT_LENGTH_MS,
	onCreateEventButton,
	onCreateEventModal,
	readEventForm,
} from '../../../src/ffxiv/lodestone/eventButton.ts';
import type { LatestNews } from '../../../src/ffxiv/lodestone/source.ts';
import { recordDelivery, recordLatestNews, recordNewsEvent } from '../../../src/ffxiv/lodestone/storage.ts';
import { discordError } from '../../mocks.ts';

const NOW = Date.UTC(2026, 11, 13, 12);
const URL = 'https://na.finalfantasyxiv.com/lodestone/topics/detail/t1';
const TITLE = 'Starlight Celebration Begins December 17!';

function news(): LatestNews {
	const topic = { id: 't1', url: URL, title: TITLE, publishedAt: NOW };
	return { topics: [topic], notices: [], maintenance: [], updates: [], status: [], developers: [] };
}

const CAN = [PermissionFlagsBits.CreateEvents];

function button(permissions: bigint[] = CAN, messageId = 'msg1') {
	return {
		inGuild: () => true,
		guildId: 'g1',
		memberPermissions: { has: (bit: bigint) => permissions.includes(bit) },
		message: { id: messageId },
		guild: { scheduledEvents: { fetch: vi.fn().mockResolvedValue({}) } },
		reply: vi.fn(),
		showModal: vi.fn(),
	};
}

function form(values: Record<string, string>, permissions: bigint[] = CAN) {
	const create = vi.fn().mockResolvedValue({ id: 'e9' });
	return {
		customId: `${CREATE_EVENT_MODAL}msg1`,
		inGuild: () => true,
		guildId: 'g1',
		memberPermissions: { has: (bit: bigint) => permissions.includes(bit) },
		deferReply: vi.fn(),
		editReply: vi.fn(),
		fields: { getTextInputValue: (id: string) => values[id] ?? '' },
		guild: { id: 'g1', scheduledEvents: { create, fetch: vi.fn().mockResolvedValue({}) } },
		isFromMessage: () => true,
		message: { edit: vi.fn() },
	};
}

const filled = {
	name: 'Starlight Celebration',
	start: '2026-12-17 01:00',
	end: '2027-01-06 23:59',
	zone: 'America/Los_Angeles',
};
const repliedWith = (interaction: { reply: ReturnType<typeof vi.fn> }) =>
	(interaction.reply.mock.calls[0]![0] as { content: string }).content;
const editedWith = (interaction: { editReply: ReturnType<typeof vi.fn> }) => {
	const answer = interaction.editReply.mock.calls.at(-1)![0] as string | { content: string };
	return typeof answer === 'string' ? answer : answer.content;
};

beforeEach(() => {
	__resetForTests();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
	vi.spyOn(console, 'error').mockImplementation(() => {});
	recordLatestNews('na', news(), NOW);
	recordDelivery('g1', 'na', 't1', NOW, 'msg1');
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('readEventForm', () => {
	it('reads the times in the zone given, an end left blank an hour after the start', () => {
		expect(readEventForm(filled, NOW)).toEqual({
			name: 'Starlight Celebration',
			start: Date.UTC(2026, 11, 17, 9, 0),
			end: Date.UTC(2027, 0, 7, 7, 59),
			endDefaulted: false,
		});
		expect(readEventForm({ ...filled, end: ' ' }, NOW)).toEqual({
			name: 'Starlight Celebration',
			start: Date.UTC(2026, 11, 17, 9, 0),
			end: Date.UTC(2026, 11, 17, 9, 0) + DEFAULT_LENGTH_MS,
			endDefaulted: true,
		});
	});

	it.each([
		['no name', { ...filled, name: '  ' }, 'Give the event a name.'],
		['an unknown zone', { ...filled, zone: 'Pacific' }, /^"Pacific" isn't a time zone/],
		['a start it can’t read', { ...filled, start: 'Dec 17 1am' }, /^"Dec 17 1am" isn't a start/],
		['a start passed', { ...filled, start: '2026-12-01 01:00' }, 'That start has passed.'],
		['a start over a year away', { ...filled, start: '2028-01-01 01:00', end: '' }, /more than a year away/],
		['an end it can’t read', { ...filled, end: 'later' }, /^"later" isn't an end/],
		['an end before the start', { ...filled, end: '2026-12-16 01:00' }, 'The end must come after the start.'],
	])('refuses %s', (_, fields, problem) => {
		const answer = readEventForm(fields, NOW);
		expect(Array.isArray(answer)).toBe(true);
		expect(
			(answer as string[]).some((line) => (typeof problem === 'string' ? line === problem : problem.test(line))),
		).toBe(true);
	});
});

describe('the Create event button', () => {
	it('opens the form with the post’s title and its region’s time zone', async () => {
		const click = button();

		await onCreateEventButton(click as unknown as ButtonInteraction);

		const modal = (click.showModal.mock.calls[0]![0] as { toJSON(): unknown }).toJSON() as {
			custom_id: string;
			components: { components: { custom_id: string; value?: string; required: boolean }[] }[];
		};
		expect(modal.custom_id).toBe(`${CREATE_EVENT_MODAL}msg1`);
		const inputs = modal.components.map((row) => row.components[0]!);
		expect(inputs.map((input) => [input.custom_id, input.value, input.required])).toEqual([
			['name', TITLE, true],
			['start', undefined, true],
			['end', undefined, false],
			['zone', 'America/Los_Angeles', true],
		]);
	});

	it.each([
		['someone without Create Events', button([PermissionFlagsBits.ManageEvents]), /^You need Create Events/],
		['a post the bot has forgotten', button(CAN, 'msg-old'), /no longer has this post's details/],
	])('refuses %s, opening no form', async (_, click, answer) => {
		await onCreateEventButton(click as unknown as ButtonInteraction);

		expect(click.showModal).not.toHaveBeenCalled();
		expect(repliedWith(click)).toMatch(answer);
	});

	it('links the event a post already has rather than open a second form', async () => {
		recordNewsEvent({
			guild_id: 'g1',
			event_id: 'e1',
			locale: 'na',
			news_id: 't1',
			title_stem: 's',
			starts_at: NOW + 1,
			ends_at: NOW + 2,
			created_at: NOW,
			origin: 'manual',
		});
		const click = button();

		await onCreateEventButton(click as unknown as ButtonInteraction);

		expect(click.showModal).not.toHaveBeenCalled();
		expect(repliedWith(click)).toBe('This post already has an event: https://discord.com/events/g1/e1');

		// Deleted in Discord since: forgotten, and the form opens for another.
		const again = button();
		again.guild.scheduledEvents.fetch.mockRejectedValue(
			discordError(RESTJSONErrorCodes.UnknownGuildScheduledEvent, 404),
		);
		await onCreateEventButton(again as unknown as ButtonInteraction);
		expect(again.showModal).toHaveBeenCalledOnce();
		expect(db.prepare('SELECT dismissed FROM news_events').get()).toEqual({ dismissed: 1 });
	});
});

describe('the Create event form', () => {
	it('makes the event, records it, links it, and takes the button off the post', async () => {
		const submitted = form(filled);

		await onCreateEventModal(submitted as unknown as ModalSubmitInteraction);

		expect(submitted.guild.scheduledEvents.create).toHaveBeenCalledWith({
			name: 'Starlight Celebration',
			scheduledStartTime: Date.UTC(2026, 11, 17, 9, 0),
			scheduledEndTime: Date.UTC(2027, 0, 7, 7, 59),
			privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
			entityType: GuildScheduledEventEntityType.External,
			entityMetadata: { location: URL },
			description: `Announced on the Lodestone: ${URL}`,
		});
		expect(db.prepare('SELECT event_id, news_id, origin FROM news_events').all()).toEqual([
			{ event_id: 'e9', news_id: 't1', origin: 'manual' },
		]);
		expect(editedWith(submitted)).toBe('Made the event: https://discord.com/events/g1/e9');
		expect(submitted.message.edit).toHaveBeenCalledWith({ components: [] });
	});

	it('says the event lasts an hour when no end was typed', async () => {
		const submitted = form({ ...filled, end: '' });

		await onCreateEventModal(submitted as unknown as ModalSubmitInteraction);

		expect(submitted.guild.scheduledEvents.create.mock.calls[0]![0]).toMatchObject({
			description: `Announced on the Lodestone: ${URL}\n\nNo end was given, so this event lasts an hour.`,
		});
	});

	it('lists what’s wrong with the times, making nothing', async () => {
		const submitted = form({ ...filled, start: '2026-12-01 01:00', end: 'soon' });

		await onCreateEventModal(submitted as unknown as ModalSubmitInteraction);

		expect(submitted.guild.scheduledEvents.create).not.toHaveBeenCalled();
		expect(editedWith(submitted)).toBe(
			'No event made:\n- That start has passed.\n- "soon" isn\'t an end the bot can read: write it like 2026-12-17 01:00, or leave it blank.\n\nPress Create event again to fix it.',
		);
	});

	it('asks again whether they may, and whether another member made one meanwhile', async () => {
		const without = form(filled, []);
		await onCreateEventModal(without as unknown as ModalSubmitInteraction);
		expect(editedWith(without)).toMatch(/^You need Create Events/);

		const first = form(filled);
		await onCreateEventModal(first as unknown as ModalSubmitInteraction);
		const second = form(filled);
		await onCreateEventModal(second as unknown as ModalSubmitInteraction);
		expect(second.guild.scheduledEvents.create).not.toHaveBeenCalled();
		expect(editedWith(second)).toBe('This post already has an event: https://discord.com/events/g1/e9');
	});

	it.each([
		[RESTJSONErrorCodes.MissingPermissions, /the bot lacks Create Events/],
		[RESTJSONErrorCodes.MaximumNumberOfUncompletedGuildScheduledEventsReached, /100 events to come/],
		[RESTJSONErrorCodes.InvalidFormBodyOrContentType, /Discord refused it or didn't answer/],
	])('says why Discord refused it (%s), recording nothing and keeping the button', async (code, answer) => {
		const submitted = form(filled);
		submitted.guild.scheduledEvents.create.mockRejectedValue(discordError(code, 400));

		await onCreateEventModal(submitted as unknown as ModalSubmitInteraction);

		expect(editedWith(submitted)).toMatch(answer);
		expect(db.prepare('SELECT COUNT(*) AS n FROM news_events').get()).toEqual({ n: 0 });
		expect(submitted.message.edit).not.toHaveBeenCalled();
	});

	it('makes one event when two members submit at once', async () => {
		let finish!: (event: { id: string }) => void;
		const first = form(filled);
		first.guild.scheduledEvents.create.mockReturnValue(new Promise((resolve) => (finish = resolve)));
		const second = form(filled);

		const making = onCreateEventModal(first as unknown as ModalSubmitInteraction);
		await vi.waitFor(() => expect(first.guild.scheduledEvents.create).toHaveBeenCalled());
		await onCreateEventModal(second as unknown as ModalSubmitInteraction);
		finish({ id: 'e9' });
		await making;

		expect(second.guild.scheduledEvents.create).not.toHaveBeenCalled();
		expect(editedWith(second)).toMatch(/^Another member is making this post's event/);
		expect(db.prepare('SELECT COUNT(*) AS n FROM news_events').get()).toEqual({ n: 1 });
	});
});
