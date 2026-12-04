import {
	escapeMarkdown,
	type ChatInputCommandInteraction,
	type SlashCommandStringOption,
	type SlashCommandSubcommandBuilder,
} from 'discord.js';
import { DISCORD_MESSAGE_LIMIT, fitLines, fitTo, replyEphemeral } from '../../core/discord.ts';
import { resolveCollection, resolveItem } from '../lookup.ts';
import {
	getCategories,
	getItemCount,
	getObtainedItemIds,
	MAX_CATEGORY_LENGTH,
	nameKey,
	type Collection,
	type GuildItem,
} from '../storage.ts';

export type GuildCommandInteraction = ChatInputCommandInteraction<'cached'>;

// One /collection subcommand: its definition beside its handler.
// `collection.ts` registers them in its list's order and routes to them by name.
export interface CollectionSubcommand {
	name: string;
	build(subcommand: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder;
	execute(interaction: GuildCommandInteraction): Promise<void>;
}

// Item and collection names are shown as typed, but a `_` or `*` in one isn't markdown.
export function shownName(name: string): string {
	return `**${escapeMarkdown(name)}**`;
}

// Autocomplete sends the item's id; a name typed by hand works too. 100
// characters: a choice's value can't be longer, nor an item's name.
export function itemOption(description: string) {
	return (option: SlashCommandStringOption): SlashCommandStringOption =>
		option.setName('item').setDescription(description).setRequired(true).setMaxLength(100).setAutocomplete(true);
}

export function collectionOption(option: SlashCommandStringOption): SlashCommandStringOption {
	return option
		.setName('collection')
		.setDescription('Which collection (needed only if the server has several)')
		.setMaxLength(100)
		.setAutocomplete(true);
}

export function categoryOption(option: SlashCommandStringOption): SlashCommandStringOption {
	return option
		.setName('category')
		.setDescription('Show only this category')
		.setMaxLength(MAX_CATEGORY_LENGTH)
		.setAutocomplete(true);
}

// A moderator can delete an item or collection between the lookup and the
// change (leave waits for a click in between); storage then changes nothing.
export function itemGone(item: GuildItem): string {
	return `${shownName(item.name)} is no longer in ${shownName(item.collection_name)}: a moderator removed it.`;
}

export function collectionGone(collection: Collection): string {
	return `${shownName(collection.name)} is no longer in this server: a moderator deleted it.`;
}

/** "15 / 32": how many of the collection's items the member has. */
export function progress(collectionId: number, userId: string): string {
	return `${getObtainedItemIds(collectionId, userId).size} / ${getItemCount(collectionId)}`;
}

// The collection the `collection` option names, or the server's only one;
// null once the caller has been told why there's none.
export async function findCollection(interaction: GuildCommandInteraction): Promise<Collection | null> {
	const value = interaction.options.getString('collection');
	const lookup = resolveCollection(interaction.guildId, value);
	if (lookup.ok) return lookup.collection;
	const reply = {
		none: 'This server has no collections yet. A moderator creates one with `/collectionadmin create`.',
		pick: 'This server has several collections: choose one with the `collection` option.',
		not_found: `No collection named ${shownName(fitTo(value ?? '', 100))} in this server. Pick one from the list as you type.`,
	}[lookup.error];
	await replyEphemeral(interaction, reply);
	return null;
}

// The item the `item` option names, in any of the server's collections;
// null once the caller has been told why there's none.
export async function findItem(interaction: GuildCommandInteraction): Promise<GuildItem | null> {
	const value = interaction.options.getString('item', true);
	const lookup = resolveItem(interaction.guildId, value);
	if (lookup.ok) return lookup.item;
	if (lookup.error === 'ambiguous') {
		const collections = lookup.items.map((item) => shownName(item.collection_name)).join(', ');
		await replyEphemeral(
			interaction,
			`${shownName(value)} is in several collections (${collections}): pick the one you mean from the list as you type.`,
		);
	} else {
		await replyEphemeral(
			interaction,
			`No item named ${shownName(value)} in this server's collections. Pick one from the list as you type.`,
		);
	}
	return null;
}

// Room left for the rest of the reply: two names of at most 100 characters, escaped.
const CATEGORY_LIST_LIMIT = DISCORD_MESSAGE_LIMIT - 500;

/**
 * The collection's category the `category` option names, in its stored
 * case; undefined when none was given, null once the caller has been told
 * there's no such category.
 */
export async function findCategory(
	interaction: GuildCommandInteraction,
	collection: Collection,
): Promise<string | null | undefined> {
	const value = interaction.options.getString('category');
	if (value === null || value.trim() === '') return undefined;
	const categories = getCategories(collection.id);
	const found = categories.find((category) => nameKey(category) === nameKey(value));
	if (found !== undefined) return found;
	// A collection can hold hundreds of categories; the reply must stay a message.
	const known =
		categories.length === 0
			? 'It has no items yet.'
			: `Its categories: ${fitLines(
					categories.map((category) => escapeMarkdown(category)),
					CATEGORY_LIST_LIMIT,
					{ separator: ', ', more: (leftOut) => ` …and ${leftOut} more` },
				)}.`;
	await replyEphemeral(interaction, `${shownName(collection.name)} has no category ${shownName(value)}. ${known}`);
	return null;
}
