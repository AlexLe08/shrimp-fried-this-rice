import { replyEphemeral } from '../../core/discord.ts';
import { markMissing } from '../storage.ts';
import { findItem, itemGone, itemOption, progress, type CollectionSubcommand } from './helpers.ts';
import { shown } from '../messages.ts';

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
		const where = `in ${shown(item.collection_name)} (${progress(item.collection_id, userId)})`;
		await replyEphemeral(
			interaction,
			changed ? `Marked ${shown(item.name)} as missing ${where}.` : `You hadn't marked ${shown(item.name)} ${where}.`,
		);
	},
} satisfies CollectionSubcommand;
