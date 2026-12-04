import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	ComponentType,
	DiscordjsError,
	DiscordjsErrorCodes,
	MessageFlags,
	type ButtonInteraction,
	type ChatInputCommandInteraction,
} from 'discord.js';

export const CONFIRM_TIMEOUT_MS = 60_000;

/**
 * Asks the caller, in an ephemeral reply with Confirm and Cancel buttons,
 * before something that can't be undone. Resolves with the Confirm click,
 * which the caller answers with `update` (the result, `components: []`), or
 * null once the caller cancelled or didn't answer within a minute, the
 * reply then saying nothing changed.
 *
 * The click is awaited here rather than routed through interactionCreate,
 * so no handler outlives the command. A restart while the question is shown
 * leaves its buttons answering "This interaction failed"; nothing happens.
 */
export async function confirmFirst(
	interaction: ChatInputCommandInteraction,
	{ prompt, confirmLabel }: { prompt: string; confirmLabel: string },
): Promise<ButtonInteraction | null> {
	const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
		new ButtonBuilder().setCustomId('confirm').setLabel(confirmLabel).setStyle(ButtonStyle.Danger),
		new ButtonBuilder().setCustomId('cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
	);
	const response = await interaction.reply({
		content: prompt,
		components: [buttons],
		flags: MessageFlags.Ephemeral,
		allowedMentions: { parse: [] },
	});

	let clicked: ButtonInteraction;
	try {
		clicked = await response.awaitMessageComponent({
			componentType: ComponentType.Button,
			filter: (click) => click.user.id === interaction.user.id,
			time: CONFIRM_TIMEOUT_MS,
		});
	} catch (error) {
		if (!(error instanceof DiscordjsError && error.code === DiscordjsErrorCodes.InteractionCollectorError)) throw error;
		await interaction.editReply({
			content: `${prompt}\n\nNo answer within a minute: nothing changed.`,
			components: [],
		});
		return null;
	}
	if (clicked.customId !== 'confirm') {
		await clicked.update({ content: 'Cancelled: nothing changed.', components: [] });
		return null;
	}
	return clicked;
}
