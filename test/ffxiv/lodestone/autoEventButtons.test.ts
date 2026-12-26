import {
	MessageFlags,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	type ButtonInteraction,
	type ModalSubmitInteraction,
} from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import { DEFAULT_LENGTH_MS } from '../../../src/ffxiv/lodestone/eventForm.ts';
import { onCreateEventButton } from '../../../src/ffxiv/lodestone/createEventButton.ts';
import {
	FIX_EVENT_MODAL,
	REMOVE_EVENT_CONFIRM,
	onFixEventButton,
	onFixEventModal,
	onRemoveEventButton,
	onRemoveEventConfirm,
} from '../../../src/ffxiv/lodestone/autoEventButtons.ts';
import type { LatestNews } from '../../../src/ffxiv/lodestone/source.ts';
import {
	autoEventCounts,
	autoEventFor,
	dismissNewsEvent,
	recordDelivery,
	recordLatestNews,
	recordNewsEvent,
} from '../../../src/ffxiv/lodestone/storage.ts';
import { discordError } from '../../mocks.ts';

// Fix times and Remove event on a post whose event the bot made
// (src/ffxiv/lodestone/autoEventButtons.ts).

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

describe('Fix times and Remove event, on a post whose event the bot made (auto)', () => {
	const STARTS = Date.UTC(2026, 11, 17, 9, 0);
	const ENDS = STARTS + DEFAULT_LENGTH_MS;
	// Changing an event someone else made, the bot's included, is Manage Events's in Discord.
	const MANAGE = [PermissionFlagsBits.ManageEvents];

	beforeEach(() => {
		recordNewsEvent({
			guild_id: 'g1',
			event_id: 'a1',
			locale: 'na',
			news_id: 't1',
			title_stem: 's',
			starts_at: STARTS,
			ends_at: ENDS,
			created_at: NOW,
			origin: 'auto',
		});
	});

	// A press on the post, Fix times's form, or Remove event's confirmation (by `customId`).
	function press(customId = 'lodestone-event-fix', permissions: bigint[] = MANAGE, messageId = 'msg1') {
		// Fix times's form has no name field.
		const fields: Record<string, string> = { start: '2026-12-17 02:00', end: '', zone: 'America/Los_Angeles' };
		return {
			customId,
			fields: { getTextInputValue: (id: string) => fields[id] ?? '' },
			inGuild: () => true,
			guildId: 'g1',
			memberPermissions: { has: (bit: bigint) => permissions.includes(bit) },
			message: { id: messageId },
			channel: { messages: { edit: vi.fn().mockResolvedValue({}) } },
			guild: {
				id: 'g1',
				scheduledEvents: {
					fetch: vi.fn().mockResolvedValue({}),
					edit: vi.fn().mockResolvedValue({}),
					delete: vi.fn().mockResolvedValue(undefined),
				},
			},
			reply: vi.fn(),
			showModal: vi.fn(),
			deferReply: vi.fn(),
			deferUpdate: vi.fn(),
			editReply: vi.fn(),
		};
	}

	const gone = () => discordError(RESTJSONErrorCodes.UnknownGuildScheduledEvent, 404);

	function expectCreateButtonBack(click: ReturnType<typeof press>) {
		expect(click.channel.messages.edit).toHaveBeenCalledOnce();
		const [messageId, options] = click.channel.messages.edit.mock.calls[0]! as [
			string,
			{ components: { toJSON(): { components: { custom_id: string }[] } }[] },
		];
		expect(messageId).toBe('msg1');
		expect(options.components[0]!.toJSON().components[0]!.custom_id).toBe('lodestone-event');
	}

	it("opens Fix times's form with the event's times in the post's zone, and no name, at once", async () => {
		const click = press();
		await onFixEventButton(click as unknown as ButtonInteraction);
		const modal = (click.showModal.mock.calls[0]![0] as { toJSON(): unknown }).toJSON() as {
			custom_id: string;
			components: { components: { custom_id: string; value?: string }[] }[];
		};
		expect(modal.custom_id).toBe(`${FIX_EVENT_MODAL}msg1`);
		expect(modal.components.map((row) => [row.components[0]!.custom_id, row.components[0]!.value])).toEqual([
			['start', '2026-12-17 01:00'],
			['end', '2026-12-17 02:00'],
			['zone', 'America/Los_Angeles'],
		]);
		// A form must be Discord's first answer, within 3 s: Discord isn't asked first.
		expect(click.guild.scheduledEvents.fetch).not.toHaveBeenCalled();
	});

	it.each([
		['someone with only Create Events', () => press(undefined, CAN), /^You need Manage Events/],
		['a post the bot has forgotten', () => press(undefined, MANAGE, 'msg-old'), /no longer has this post's details/],
	])('refuses %s either button', async (_, make, answer) => {
		const click = make();
		await onFixEventButton(click as unknown as ButtonInteraction);
		await onRemoveEventButton(click as unknown as ButtonInteraction);
		expect(click.showModal).not.toHaveBeenCalled();
		expect(repliedWith(click)).toMatch(answer);
		expect(editedWith(click)).toMatch(answer);
	});

	it.each([
		[
			"Fix times's submit",
			`${FIX_EVENT_MODAL}msg1`,
			(click: unknown) => onFixEventModal(click as ModalSubmitInteraction),
		],
		['Remove event', 'lodestone-event-remove', (click: unknown) => onRemoveEventButton(click as ButtonInteraction)],
		[
			"Remove event's confirmation",
			`${REMOVE_EVENT_CONFIRM}msg1`,
			(click: unknown) => onRemoveEventConfirm(click as ButtonInteraction),
		],
	])('%s asks Discord past the cache, which may still hold an event deleted in Discord', async (_, customId, run) => {
		const click = press(customId);
		await run(click);
		expect(click.guild.scheduledEvents.fetch).toHaveBeenCalledWith({
			guildScheduledEvent: 'a1',
			force: true,
			withUserCount: false,
		});
	});

	it("goes on to ask before removing when Discord doesn't say the event is gone", async () => {
		const click = press('lodestone-event-remove');
		click.guild.scheduledEvents.fetch.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingAccess, 403));
		await onRemoveEventButton(click as unknown as ButtonInteraction);
		expect(editedWith(click)).toMatch(/^Remove this post's event \(https:\/\/discord\.com\/events\/g1\/a1\)\?/);
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 0 });
		expect(click.channel.messages.edit).not.toHaveBeenCalled();
	});

	it('finds an event deleted in Discord, counts it removed and puts the Create event button back', async () => {
		const click = press('lodestone-event-remove');
		click.guild.scheduledEvents.fetch.mockRejectedValue(gone());
		await onRemoveEventButton(click as unknown as ButtonInteraction);
		expect(click.deferReply).toHaveBeenCalledOnce();
		expect(editedWith(click)).toMatch(/was deleted in Discord/);
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 1 });
		expectCreateButtonBack(click);
		// Then the Create event button opens its form for another.
		const create = button();
		await onCreateEventButton(create as unknown as ButtonInteraction);
		expect(create.showModal).toHaveBeenCalledOnce();
	});

	it('fixes the times as typed, keeping the name, saying so in the event, and counts it corrected', async () => {
		const submit = press(`${FIX_EVENT_MODAL}msg1`);
		await onFixEventModal(submit as unknown as ModalSubmitInteraction);
		const fixed = Date.UTC(2026, 11, 17, 10, 0);
		expect(submit.guild.scheduledEvents.edit).toHaveBeenCalledWith('a1', {
			scheduledStartTime: fixed,
			scheduledEndTime: fixed + DEFAULT_LENGTH_MS,
			description: expect.stringContaining('A member has since corrected its times.'),
		});
		expect(autoEventFor('g1', 'na', 't1')).toMatchObject({ starts_at: fixed, corrected: 1 });
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 1, removed: 0 });
		expect(editedWith(submit)).toBe("Fixed the event's times: https://discord.com/events/g1/a1");
	});

	it('changes nothing for times it can’t read, or an event Discord says is gone', async () => {
		const wrong = press(`${FIX_EVENT_MODAL}msg1`);
		wrong.fields.getTextInputValue = (id: string) => (id === 'start' ? 'soon' : 'America/Los_Angeles');
		await onFixEventModal(wrong as unknown as ModalSubmitInteraction);
		expect(wrong.guild.scheduledEvents.edit).not.toHaveBeenCalled();
		expect(editedWith(wrong)).toMatch(/^Nothing changed:\n- "soon" isn't a start/);
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 0 });

		const deleted = press(`${FIX_EVENT_MODAL}msg1`);
		deleted.guild.scheduledEvents.edit.mockRejectedValue(gone());
		await onFixEventModal(deleted as unknown as ModalSubmitInteraction);
		expect(editedWith(deleted)).toMatch(/was deleted in Discord/);
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 1 });
		expectCreateButtonBack(deleted);
	});

	it('asks before removing the event, only the presser seeing the question', async () => {
		const click = press('lodestone-event-remove');
		await onRemoveEventButton(click as unknown as ButtonInteraction);
		expect(click.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
		const answer = click.editReply.mock.calls[0]![0] as {
			content: string;
			components: { toJSON(): { components: { custom_id: string }[] } }[];
		};
		expect(answer.content).toMatch(/^Remove this post's event \(https:\/\/discord\.com\/events\/g1\/a1\)\?/);
		expect(answer.components[0]!.toJSON().components[0]!.custom_id).toBe(`${REMOVE_EVENT_CONFIRM}msg1`);
		expect(click.guild.scheduledEvents.delete).not.toHaveBeenCalled();
	});

	it('removes it once confirmed, counts it removed and puts the Create event button back', async () => {
		const confirm = press(`${REMOVE_EVENT_CONFIRM}msg1`);
		await onRemoveEventConfirm(confirm as unknown as ButtonInteraction);
		expect(confirm.guild.scheduledEvents.delete).toHaveBeenCalledWith('a1');
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 1 });
		expectCreateButtonBack(confirm);
		expect(confirm.editReply).toHaveBeenCalledWith(
			expect.objectContaining({
				content: 'Removed the event. The post has its Create event button again.',
				components: [],
			}),
		);

		// A second confirmation finds nothing to remove.
		const again = press(`${REMOVE_EVENT_CONFIRM}msg1`);
		await onRemoveEventConfirm(again as unknown as ButtonInteraction);
		expect(again.guild.scheduledEvents.delete).not.toHaveBeenCalled();
		expect(again.editReply).toHaveBeenCalledWith(
			expect.objectContaining({
				content: "This post's event was removed. The post has its Create event button again.",
			}),
		);
		// A stale confirmation puts the button back again, harmlessly.
		expectCreateButtonBack(again);
	});

	describe('once the event is gone (removed, or deleted in Discord and marked by the gateway)', () => {
		beforeEach(() => {
			dismissNewsEvent('g1', 'a1');
		});

		it("answers Fix times at once by putting the post's Create event button back, then says why", async () => {
			const click = Object.assign(press(), { update: vi.fn(), followUp: vi.fn() });
			await onFixEventButton(click as unknown as ButtonInteraction);
			expect(click.showModal).not.toHaveBeenCalled();
			// The press's own answer, on the post it came from: no second call to Discord first.
			const update = click.update.mock.calls[0]![0] as {
				components: { toJSON(): { components: { custom_id: string }[] } }[];
			};
			expect(update.components[0]!.toJSON().components[0]!.custom_id).toBe('lodestone-event');
			expect(click.channel.messages.edit).not.toHaveBeenCalled();
			expect(click.followUp).toHaveBeenCalledWith(
				expect.objectContaining({
					content: "This post's event was removed. The post has its Create event button again.",
					flags: MessageFlags.Ephemeral,
				}),
			);
		});

		it.each([
			['Remove event', (click: ReturnType<typeof press>) => onRemoveEventButton(click as unknown as ButtonInteraction)],
			[
				"Fix times's form",
				(click: ReturnType<typeof press>) => onFixEventModal(click as unknown as ModalSubmitInteraction),
			],
		])('puts the button back from %s, already deferred', async (_, handle) => {
			const click = press(`${FIX_EVENT_MODAL}msg1`);
			await handle(click);
			expectCreateButtonBack(click);
			expect(editedWith(click)).toBe("This post's event was removed. The post has its Create event button again.");
			expect(click.guild.scheduledEvents.edit).not.toHaveBeenCalled();
		});

		it('leaves the button off a post a member has since made another event for', async () => {
			recordNewsEvent({
				guild_id: 'g1',
				event_id: 'm1',
				locale: 'na',
				news_id: 't1',
				title_stem: 's',
				starts_at: STARTS,
				ends_at: ENDS,
				created_at: NOW,
				origin: 'manual',
			});
			const confirm = press(`${REMOVE_EVENT_CONFIRM}msg1`);
			await onRemoveEventConfirm(confirm as unknown as ButtonInteraction);
			expect(confirm.channel.messages.edit).not.toHaveBeenCalled();
			expect(confirm.editReply).toHaveBeenCalledWith(
				expect.objectContaining({ content: "This post's event was removed." }),
			);
		});
	});

	it('refuses a confirmation from someone with only Create Events', async () => {
		const confirm = press(`${REMOVE_EVENT_CONFIRM}msg1`, CAN);
		await onRemoveEventConfirm(confirm as unknown as ButtonInteraction);
		expect(confirm.guild.scheduledEvents.delete).not.toHaveBeenCalled();
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 0 });
	});

	it('removes an event already deleted in Discord all the same', async () => {
		const confirm = press(`${REMOVE_EVENT_CONFIRM}msg1`);
		confirm.guild.scheduledEvents.delete.mockRejectedValue(gone());
		await onRemoveEventConfirm(confirm as unknown as ButtonInteraction);
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 1 });
		expectCreateButtonBack(confirm);
	});

	it('keeps the event when Discord refuses to delete it', async () => {
		const confirm = press(`${REMOVE_EVENT_CONFIRM}msg1`);
		confirm.guild.scheduledEvents.delete.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingPermissions, 403));
		await onRemoveEventConfirm(confirm as unknown as ButtonInteraction);
		expect(autoEventCounts('g1')).toEqual({ made: 1, corrected: 0, removed: 0 });
		expect(confirm.channel.messages.edit).not.toHaveBeenCalled();
		expect(confirm.editReply).toHaveBeenCalledWith(
			expect.objectContaining({ content: expect.stringMatching(/^The event wasn't removed/) }),
		);
	});

	it("links the bot's event from a Create event button left on the post", async () => {
		const click = button();
		await onCreateEventButton(click as unknown as ButtonInteraction);
		expect(click.showModal).not.toHaveBeenCalled();
		expect(repliedWith(click)).toBe('This post already has an event: https://discord.com/events/g1/a1');
	});
});
