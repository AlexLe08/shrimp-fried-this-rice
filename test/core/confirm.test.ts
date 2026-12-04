import { describe, it, expect } from 'vitest';
import { ComponentType, DiscordjsError, DiscordjsErrorCodes, MessageFlags } from 'discord.js';
import { CONFIRM_TIMEOUT_MS, confirmFirst } from '../../src/core/confirm.ts';
import { answerWith, createMockButtonClick, createMockInteraction } from '../mockInteraction.ts';

const ask = { prompt: 'Delete **FF14 Mounts**?', confirmLabel: 'Delete' };

// discord.js's own timeout error, as awaitMessageComponent rejects with it.
function timeout(): Error {
	const Construct = DiscordjsError as unknown as new (code: string, reason: string) => Error;
	return new Construct(DiscordjsErrorCodes.InteractionCollectorError, 'time');
}

describe('confirmFirst', () => {
	it('asks in an ephemeral reply with Confirm and Cancel, pinging nobody', async () => {
		const interaction = createMockInteraction();
		answerWith(interaction, createMockButtonClick('confirm'));

		await confirmFirst(interaction as never, ask);

		const [[reply]] = interaction.reply.mock.calls as [[Record<string, unknown>]];
		expect(reply).toMatchObject({ content: ask.prompt, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
		const [row] = reply['components'] as { toJSON(): { components: { custom_id: string; label: string }[] } }[];
		expect(row?.toJSON().components.map((b) => [b.custom_id, b.label])).toEqual([
			['confirm', 'Delete'],
			['cancel', 'Cancel'],
		]);
	});

	it("resolves with the caller's Confirm click, left for the caller to answer", async () => {
		const interaction = createMockInteraction();
		const click = createMockButtonClick('confirm');
		const awaiting = answerWith(interaction, click);

		await expect(confirmFirst(interaction as never, ask)).resolves.toBe(click);
		expect(click.update).not.toHaveBeenCalled();

		const [[options]] = awaiting.mock.calls as [[{ componentType: number; time: number; filter(c: unknown): boolean }]];
		expect(options).toMatchObject({ componentType: ComponentType.Button, time: CONFIRM_TIMEOUT_MS });
		expect(options.filter({ user: { id: 'mock-user-id' } })).toBe(true);
		expect(options.filter({ user: { id: 'someone-else' } })).toBe(false);
	});

	it('says nothing changed on Cancel', async () => {
		const interaction = createMockInteraction();
		const click = createMockButtonClick('cancel');
		answerWith(interaction, click);

		await expect(confirmFirst(interaction as never, ask)).resolves.toBeNull();
		expect(click.update).toHaveBeenCalledWith({ content: 'Cancelled: nothing changed.', components: [] });
	});

	it('takes the buttons away and says nothing changed after a minute without an answer', async () => {
		const interaction = createMockInteraction();
		answerWith(interaction, timeout());

		await expect(confirmFirst(interaction as never, ask)).resolves.toBeNull();
		expect(interaction.editReply).toHaveBeenCalledWith({
			content: `${ask.prompt}\n\nNo answer within a minute: nothing changed.`,
			components: [],
		});
	});

	it('lets any other failure through, for the command error handler', async () => {
		const interaction = createMockInteraction();
		answerWith(interaction, new Error('gateway gone'));

		await expect(confirmFirst(interaction as never, ask)).rejects.toThrow('gateway gone');
		expect(interaction.editReply).not.toHaveBeenCalled();
	});
});
