import { replyEphemeral } from '../../core/discord.ts';
import { markObtained } from '../storage.ts';
import { findItem, itemGone, itemOption, progress, shownName, type CollectionSubcommand } from './helpers.ts';

export default {
	name: 'add',
	build: (subcommand) =>
		subcommand.setDescription('Mark an item as obtained.').addStringOption(itemOption('The item you got')),
	async execute(interaction) {
		const item = await findItem(interaction);
		if (!item) return;

		const userId = interaction.user.id;
		const changed = markObtained(interaction.guildId, item.id, userId, userId, Date.now());
		if (changed === undefined) {
			await replyEphemeral(interaction, itemGone(item));
			return;
		}
		const where = `in ${shownName(item.collection_name)} (${progress(item.collection_id, userId)})`;
		await replyEphemeral(
			interaction,
			changed
				? `Marked ${shownName(item.name)} as obtained ${where}.`
				: `You already have ${shownName(item.name)} ${where}.`,
		);
	},
} satisfies CollectionSubcommand;
