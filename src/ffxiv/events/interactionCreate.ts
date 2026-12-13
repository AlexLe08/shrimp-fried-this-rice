import { Events, MessageFlags, type Interaction } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { CREATE_EVENT_MODAL, onCreateEventButton, onCreateEventModal } from '../lodestone/eventButton.ts';
import { CREATE_EVENT_BUTTON } from '../lodestone/newsEmbed.ts';

// The Lodestone's Create event button and its form (C4), by custom ID, so
// they answer after a restart. core/events/interactionCreate.ts handles
// commands only and leaves these alone; a failure here is logged and told
// to the member, never thrown at discord.js.
export default {
	name: Events.InteractionCreate,
	async execute(interaction: Interaction) {
		try {
			if (interaction.isButton() && interaction.customId === CREATE_EVENT_BUTTON) {
				await onCreateEventButton(interaction);
			} else if (interaction.isModalSubmit() && interaction.customId.startsWith(CREATE_EVENT_MODAL)) {
				await onCreateEventModal(interaction);
			}
		} catch (error) {
			console.error('Lodestone: the Create event button failed:', error);
			if (!interaction.isRepliable()) return;
			try {
				const sorry = { content: 'Something went wrong: no event was made.', flags: MessageFlags.Ephemeral } as const;
				if (interaction.replied || interaction.deferred) await interaction.editReply({ content: sorry.content });
				else await interaction.reply(sorry);
			} catch (replyError) {
				console.error('Lodestone: and telling the member failed:', replyError);
			}
		}
	},
} satisfies Event<Events.InteractionCreate>;
