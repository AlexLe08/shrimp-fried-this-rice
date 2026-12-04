import { replyEphemeral } from '../../core/discord.ts';
import { markMissing } from '../storage.ts';
import { findItem, itemGone, itemOption, progress, shownName, type CollectionSubcommand } from './helpers.ts';

export default {
	name: 'remove',
	build: (subcommand) =>
		subcommand.setDescription("Unmark an item you don't have.").addStringOption(itemOption('The item to unmark')),
	async execute(interaction) {
		const item = await findItem(interaction);
		if (!item) return;

		const userId = interaction.user.id;
		const changed = markMissing(interaction.guildId, item.id, userId, Date.now());
		if (changed === undefined) {
			await replyEphemeral(interaction, itemGone(item));
			return;
		}
		const where = `in ${shownName(item.collection_name)} (${progress(item.collection_id, userId)})`;
		await replyEphemeral(
			interaction,
			changed
				? `Marked ${shownName(item.name)} as missing ${where}.`
				: `You hadn't marked ${shownName(item.name)} ${where}.`,
		);
	},
} satisfies CollectionSubcommand;
