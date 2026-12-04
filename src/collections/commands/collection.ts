import {
	SlashCommandBuilder,
	InteractionContextType,
	type AutocompleteInteraction,
	type ChatInputCommandInteraction,
} from 'discord.js';
import { replyEphemeral } from '../../core/discord.ts';
import { categoryChoices, collectionChoices, itemChoices, type Choice } from '../lookup.ts';
import { getObtainedItemIds, type GuildItem } from '../storage.ts';
import type { CollectionSubcommand } from '../member/helpers.ts';
import add from '../member/add.ts';
import remove from '../member/remove.ts';
import view from '../member/view.ts';
import list from '../member/list.ts';
import needs from '../member/needs.ts';
import join from '../member/join.ts';
import leave from '../member/leave.ts';

// Discord lists subcommands in the order they're registered.
const SUBCOMMANDS: CollectionSubcommand[] = [add, remove, view, list, needs, join, leave];
const BY_NAME = new Map(SUBCOMMANDS.map((subcommand) => [subcommand.name, subcommand]));

/**
 * Which items `item` offers: for `add` those the member doesn't have, for
 * `remove` those they have, otherwise all. Their items are read once per
 * collection, as the server's items span several.
 */
export function itemFilter(subcommand: string, userId: string): ((item: GuildItem) => boolean) | undefined {
	if (subcommand !== 'add' && subcommand !== 'remove') return undefined;
	const obtained = new Map<number, Set<number>>();
	const has = (item: GuildItem) => {
		let ids = obtained.get(item.collection_id);
		if (!ids) {
			ids = getObtainedItemIds(item.collection_id, userId);
			obtained.set(item.collection_id, ids);
		}
		return ids.has(item.id);
	};
	return subcommand === 'add' ? (item) => !has(item) : has;
}

function choicesFor(interaction: AutocompleteInteraction<'cached'>): Choice[] {
	const focused = interaction.options.getFocused(true);
	switch (focused.name) {
		case 'item':
			return itemChoices(
				interaction.guildId,
				focused.value,
				itemFilter(interaction.options.getSubcommand(), interaction.user.id),
			);
		case 'collection':
			return collectionChoices(interaction.guildId, focused.value);
		case 'category':
			return categoryChoices(interaction.guildId, interaction.options.getString('collection'), focused.value);
		default:
			return [];
	}
}

// No default permissions: every member uses it, and it changes only the
// caller's own entries (a moderator's changes are /collectionadmin's).
const data = new SlashCommandBuilder()
	.setName('collection')
	.setDescription('Track which items of a collection you have, and who still needs what.')
	.setContexts(InteractionContextType.Guild);
for (const subcommand of SUBCOMMANDS) {
	data.addSubcommand((builder) => subcommand.build(builder.setName(subcommand.name)));
}

export default {
	data,
	async autocomplete(interaction: AutocompleteInteraction) {
		await interaction.respond(interaction.inCachedGuild() ? choicesFor(interaction) : []);
	},
	async execute(interaction: ChatInputCommandInteraction) {
		if (!interaction.inCachedGuild()) {
			await replyEphemeral(interaction, 'This command can only be used in a server.');
			return;
		}
		await BY_NAME.get(interaction.options.getSubcommand())?.execute(interaction);
	},
};
