import { Events, MessageFlags, type Interaction } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import {
	FIX_EVENT_MODAL,
	REMOVE_EVENT_CONFIRM,
	onFixEventButton,
	onFixEventModal,
	onRemoveEventButton,
	onRemoveEventConfirm,
} from '../lodestone/autoEventButtons.ts';
import { CREATE_EVENT_MODAL, onCreateEventButton, onCreateEventModal } from '../lodestone/createEventButton.ts';
import { CREATE_EVENT_BUTTON, FIX_EVENT_BUTTON, REMOVE_EVENT_BUTTON } from '../lodestone/newsEmbed.ts';

// The Lodestone's event buttons and forms on a post (C4's Create event; C5b's
// Fix times and Remove event), by custom ID, so they answer after a restart.
// core/events/interactionCreate.ts handles commands only and leaves these
// alone; a failure here is logged and told to the member, never thrown at
// discord.js.

const MADE_NONE = 'Something went wrong: no event was made.';
const CHANGED_NOTHING = 'Something went wrong: nothing was changed.';

// Each interaction's handler, and what the member is told if it throws.
function route(interaction: Interaction): [() => Promise<void>, string] | undefined {
	if (interaction.isButton()) {
		const id = interaction.customId;
		if (id === CREATE_EVENT_BUTTON) return [() => onCreateEventButton(interaction), MADE_NONE];
		if (id === FIX_EVENT_BUTTON) return [() => onFixEventButton(interaction), CHANGED_NOTHING];
		if (id === REMOVE_EVENT_BUTTON) return [() => onRemoveEventButton(interaction), CHANGED_NOTHING];
		if (id.startsWith(REMOVE_EVENT_CONFIRM)) return [() => onRemoveEventConfirm(interaction), CHANGED_NOTHING];
	} else if (interaction.isModalSubmit()) {
		const id = interaction.customId;
		if (id.startsWith(CREATE_EVENT_MODAL)) return [() => onCreateEventModal(interaction), MADE_NONE];
		if (id.startsWith(FIX_EVENT_MODAL)) return [() => onFixEventModal(interaction), CHANGED_NOTHING];
	}
	return undefined;
}

export default {
	name: Events.InteractionCreate,
	async execute(interaction: Interaction) {
		const routed = route(interaction);
		if (!routed) return;
		const [handle, failure] = routed;
		try {
			await handle();
		} catch (error) {
			console.error('Lodestone: an event button failed:', error);
			if (!interaction.isRepliable()) return;
			try {
				if (interaction.replied || interaction.deferred) await interaction.editReply({ content: failure });
				else await interaction.reply({ content: failure, flags: MessageFlags.Ephemeral });
			} catch (replyError) {
				console.error('Lodestone: and telling the member failed:', replyError);
			}
		}
	},
} satisfies Event<Events.InteractionCreate>;
