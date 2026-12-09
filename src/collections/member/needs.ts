import { DISCORD_MESSAGE_LIMIT, fitLines } from '../../core/discord.ts';
import { getMemberCount, getMembersMissing, type GuildItem } from '../storage.ts';
import { findItem, itemOption, type CollectionSubcommand } from './helpers.ts';
import { shown } from '../messages.ts';

/** Who in the item's collection still needs it, as a message's text. */
export function needsMessage(item: GuildItem): string {
	const where = `${shown(item.name)} (${shown(item.collection_name)})`;
	const missing = getMembersMissing(item);
	if (missing.length === 0) {
		return getMemberCount(item.collection_id) === 0
			? `Nobody has joined ${shown(item.collection_name)} yet: \`/collection join\` adds you.`
			: `Everyone in ${shown(item.collection_name)} has ${shown(item.name)}.`;
	}
	const header = `${where} is still needed by ${missing.length} member${missing.length === 1 ? '' : 's'}, longest-standing first:\n`;
	return (
		header +
		fitLines(
			missing.map((userId) => `<@${userId}>`),
			DISCORD_MESSAGE_LIMIT - header.length,
			{ separator: ', ', more: (leftOut) => ` …and ${leftOut} more` },
		)
	);
}

export default {
	name: 'needs',
	build: (subcommand) =>
		subcommand
			.setDescription('List the members who still need an item, for planning runs.')
			.addStringOption(itemOption('The item')),
	async execute(interaction) {
		const item = await findItem(interaction);
		if (!item) return;
		// Members are named, not pinged: the list is for planning, and anyone may ask.
		await interaction.reply({ content: needsMessage(item), allowedMentions: { parse: [] } });
	},
} satisfies CollectionSubcommand;
