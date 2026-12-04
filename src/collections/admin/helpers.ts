import {
	escapeMarkdown,
	MessageFlags,
	type ButtonInteraction,
	type ChatInputCommandInteraction,
	type SlashCommandAttachmentOption,
	type SlashCommandStringOption,
	type SlashCommandSubcommandBuilder,
	type SlashCommandUserOption,
	type User,
} from 'discord.js';
import { MAX_CHOICE_NAME, fitTo } from '../../core/discord.ts';
import { resolveCollection, resolveItem } from '../lookup.ts';
import { MAX_CATEGORY_LENGTH, type Collection, type GuildItem } from '../storage.ts';

export type GuildCommandInteraction = ChatInputCommandInteraction<'cached'>;

export const GROUPS = {
	item: "Change a collection's items.",
	entry: "Change a member's entries.",
	member: "Change a collection's members.",
} as const;

// One /collectionadmin subcommand, in a group or at the top level: its
// definition beside its handler. `collectionadmin.ts` registers them in its
// list's order and routes to them by group and name.
export interface AdminSubcommand {
	group?: keyof typeof GROUPS;
	name: string;
	build(subcommand: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder;
	execute(interaction: GuildCommandInteraction): Promise<void>;
}

// Item, collection and category names are typed by moderators or imported:
// a `*` in one isn't markdown.
export function shown(name: string): string {
	return `**${escapeMarkdown(name)}**`;
}

export function itemCount(count: number): string {
	return `${count} item${count === 1 ? '' : 's'}`;
}

// Replies name members, and items and collections may hold an @everyone:
// none of it pings.
export async function answer(interaction: GuildCommandInteraction, content: string): Promise<void> {
	await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export async function answerClick(click: ButtonInteraction, content: string): Promise<void> {
	await click.update({ content, components: [], allowedMentions: { parse: [] } });
}

// Like `item`, an id picked from the list or a name typed by hand; Discord
// would otherwise take 6000 characters, and a reply echoes what was typed.
export function collectionOption({ required }: { required: boolean }) {
	return (option: SlashCommandStringOption): SlashCommandStringOption =>
		option
			.setName('collection')
			.setDescription(required ? 'The collection' : "The collection (needed only if there's more than one)")
			.setRequired(required)
			.setMaxLength(MAX_CHOICE_NAME)
			.setAutocomplete(true);
}

// The value is an item's id when picked from the list, or a name typed by
// hand; an autocomplete value is at most 100 characters, as a choice's name.
export function itemOption(option: SlashCommandStringOption): SlashCommandStringOption {
	return option
		.setName('item')
		.setDescription('The item')
		.setRequired(true)
		.setMaxLength(MAX_CHOICE_NAME)
		.setAutocomplete(true);
}

export function categoryOption(description: string) {
	return (option: SlashCommandStringOption): SlashCommandStringOption =>
		option.setName('category').setDescription(description).setMaxLength(MAX_CATEGORY_LENGTH).setAutocomplete(true);
}

export function nameOption(description: string, maxLength: number, { required }: { required: boolean }) {
	return (option: SlashCommandStringOption): SlashCommandStringOption =>
		option.setName('name').setDescription(description).setMaxLength(maxLength).setRequired(required);
}

export function memberOption(description: string) {
	return (option: SlashCommandUserOption): SlashCommandUserOption =>
		option.setName('member').setDescription(description).setRequired(true);
}

export function fileOption(option: SlashCommandAttachmentOption): SlashCommandAttachmentOption {
	return option.setName('file').setDescription('A CSV file: one item per row, as name,category').setRequired(true);
}

/**
 * The collection the `collection` option names, or with none given the
 * server's only one; null once the moderator has been told why there's
 * none.
 */
export async function findCollection(interaction: GuildCommandInteraction): Promise<Collection | null> {
	const value = interaction.options.getString('collection');
	const lookup = resolveCollection(interaction.guildId, value);
	if (lookup.ok) return lookup.collection;
	// Fitted too, so the reply stays under Discord's 2000 characters even if
	// the option's limit is ever raised or a command registered before it sends.
	const typed = fitTo(value?.trim() ?? '', MAX_CHOICE_NAME);
	const reasons = {
		none: 'This server has no collections yet. Create one with `/collectionadmin create`.',
		pick: 'This server has several collections: pick one in the `collection` option.',
		not_found: `This server has no collection named ${shown(typed)}. Pick one from the list as you type.`,
	};
	await answer(interaction, reasons[lookup.error]);
	return null;
}

/** The item the `item` option names; null once the moderator has been told why there's none. */
export async function findItem(interaction: GuildCommandInteraction): Promise<GuildItem | null> {
	const value = interaction.options.getString('item', true);
	const lookup = resolveItem(interaction.guildId, value);
	if (lookup.ok) return lookup.item;
	if (lookup.error === 'ambiguous') {
		const where = lookup.items.map((item) => shown(item.collection_name)).join(', ');
		await answer(
			interaction,
			`Several collections have an item named ${shown(value.trim())} (${where}): pick the one you mean from the list as you type.`,
		);
	} else {
		await answer(
			interaction,
			`No item named ${shown(value.trim())} in this server. Pick one from the list as you type.`,
		);
	}
	return null;
}

/** The `member` option's user; null once the moderator has been told a bot can't collect. */
export async function findMember(interaction: GuildCommandInteraction): Promise<User | null> {
	const user = interaction.options.getUser('member', true);
	if (!user.bot) return user;
	await answer(interaction, `<@${user.id}> is a bot: bots don't take part in collections.`);
	return null;
}

// An item named with its collection, as the server may have several.
export function shownItem(item: GuildItem): string {
	return `${shown(item.name)} (${escapeMarkdown(item.collection_name)})`;
}
