import { MessageFlags, PermissionFlagsBits, type Interaction } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import event from '../../../src/ffxiv/events/interactionCreate.ts';
import { CREATE_EVENT_BUTTON } from '../../../src/ffxiv/lodestone/newsEmbed.ts';

// Only the routing: the button and form themselves are eventButton.test.ts's.
function interaction(kind: 'button' | 'modal' | 'command', customId = CREATE_EVENT_BUTTON) {
	return {
		customId,
		isButton: () => kind === 'button',
		isModalSubmit: () => kind === 'modal',
		isRepliable: () => true,
		inGuild: () => true,
		guildId: 'g1',
		memberPermissions: { has: (bit: bigint) => bit === PermissionFlagsBits.CreateEvents },
		message: { id: 'unknown-message' },
		replied: false,
		deferred: false,
		reply: vi.fn(),
		showModal: vi.fn(),
		editReply: vi.fn(),
		deferReply: vi.fn(),
	};
}

beforeEach(() => {
	__resetForTests();
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("ffxiv's interactionCreate", () => {
	it('answers the Create event button, and leaves other buttons and commands alone', async () => {
		const ours = interaction('button');
		await event.execute(ours as unknown as Interaction);
		// A post the bot has no record of: answered, not ignored.
		expect(ours.reply).toHaveBeenCalledOnce();

		const theirs = interaction('button', 'confirm');
		await event.execute(theirs as unknown as Interaction);
		const command = interaction('command');
		await event.execute(command as unknown as Interaction);
		expect(theirs.reply).not.toHaveBeenCalled();
		expect(command.reply).not.toHaveBeenCalled();
	});

	it('logs a failure and tells the member, never throwing', async () => {
		const failing = interaction('button');
		failing.reply.mockRejectedValueOnce(new Error('Discord is down')).mockResolvedValueOnce(undefined);

		await expect(event.execute(failing as unknown as Interaction)).resolves.toBeUndefined();

		expect(console.error).toHaveBeenCalled();
		expect(failing.reply).toHaveBeenLastCalledWith({
			content: 'Something went wrong: no event was made.',
			flags: MessageFlags.Ephemeral,
		});
	});
});
