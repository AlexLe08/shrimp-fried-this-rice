import {
	ChannelType,
	escapeMarkdown,
	MessageFlags,
	PermissionFlagsBits,
	type ButtonInteraction,
	type ChatInputCommandInteraction,
	type SlashCommandAttachmentOption,
	type SlashCommandStringOption,
	type SlashCommandSubcommandBuilder,
	type SlashCommandUserOption,
	type User,
} from 'discord.js';
import { DISCORD_MESSAGE_LIMIT, MAX_CHOICE_NAME, fitTo } from '../../core/discord.ts';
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

const RUN_IT_ELSEWHERE = 'Nothing changed: run the command in a channel they can see, where it tells them.';

/**
 * Why a message here pinging the `member` option's user wouldn't reach
 * them, or null if it would: a moderator's change to their entries is
 * made only where they're told of it (decision 0023).
 */
export function unseenBy(interaction: GuildCommandInteraction, user: User): string | null {
	const { channel } = interaction;
	// Tried on the dev bot (2026-12-06): in a private thread the member
	// isn't in, the permissions Discord sends for them are the parent
	// channel's, and the ping neither reaches them nor adds them. The bot,
	// not in such a thread, has no copy of it, hence the missing channel.
	if (!channel) {
		return `The bot can't check who sees this channel, so can't tell whether <@${user.id}> would. ${RUN_IT_ELSEWHERE}`;
	}
	if (channel.type === ChannelType.PrivateThread) {
		return `A private thread shows <@${user.id}> a message only if they're in it, which the bot can't check. ${RUN_IT_ELSEWHERE}`;
	}
	const member = interaction.options.getMember('member');
	if (!member) return `<@${user.id}> isn't in this server, so they can't be told of a change. Nothing changed.`;
	// A mention in a channel they can't view didn't notify them either
	// (the same probe). A thread answers from its parent, null if the bot
	// has no copy of that, despite the type: unseen too.
	if (channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel) !== true) {
		return `<@${user.id}> can't see this channel. ${RUN_IT_ELSEWHERE}`;
	}
	return null;
}

/**
 * Tells the member, in the open, of a moderator's change already made,
 * pinging them alone: not the moderator it names, nor anyone an item's
 * name might mention. The first message to a command is a reply, after a
 * confirmation a follow-up. The change stands if Discord refuses the
 * message, so the moderator is told, privately, to tell the member.
 */
export async function noticeToMember(
	interaction: GuildCommandInteraction | ButtonInteraction,
	how: 'reply' | 'followUp',
	memberId: string,
	content: string,
): Promise<void> {
	const send = (options: { content: string; flags?: MessageFlags.Ephemeral; allowedMentions: object }) =>
		how === 'reply' ? interaction.reply(options) : interaction.followUp(options);
	try {
		await send({ content, allowedMentions: { users: [memberId] } });
	} catch (error) {
		console.error(`Couldn't tell ${memberId} of a moderator's change to their collection entries:`, error);
		// Left to the command's error handler, this would be its generic
		// "There was an error" though the change was made.
		await send({
			content: `The change is made, but Discord refused the message telling <@${memberId}>, so please let them know.`,
			flags: MessageFlags.Ephemeral,
			allowedMentions: { parse: [] },
		}).catch((fallbackError: unknown) =>
			console.error(`Couldn't tell the moderator either that ${memberId} wasn't told:`, fallbackError),
		);
	}
}

export interface MemberRemovedNotice {
	memberId: string;
	moderatorId: string;
	collectionName: string;
	/** How many items they had marked obtained, which went with them. */
	entries: number;
	/** From the dashboard's Take out (decision 0024), rather than `/collectionadmin member remove`. */
	onDashboard: boolean;
}

/** A moderator taking a member out of a collection, pinging the member, from the command or the dashboard. */
export function memberRemovedNotice(notice: MemberRemovedNotice): string {
	const { memberId, moderatorId, collectionName, entries, onDashboard } = notice;
	const where = onDashboard ? ' on the dashboard' : '';
	const back = onDashboard ? '`/collection join`, or Join on the collections page,' : '`/collection join`';
	return `<@${memberId}>, <@${moderatorId}> took you out of ${shown(collectionName)}${where}, with your entries (${itemCount(entries)} obtained). If that was a mistake, ${back} puts you back, though your entries need adding again.`;
}

export interface DashboardEntriesNotice {
	memberId: string;
	moderatorId: string;
	collectionName: string;
	/** Item names, in the collection's order. */
	obtained: string[];
	missing: string[];
}

/**
 * A moderator's Save on the dashboard, as one message pinging the member
 * (decision 0024), worded as the `entry` commands' notices are. Every item
 * changed, until Discord's 2000 characters: then the first of each list and
 * how many more, which the member sees in full on the page.
 */
export function dashboardEntriesNotice(notice: DashboardEntriesNotice): string {
	const { memberId, moderatorId, collectionName, obtained, missing } = notice;
	const head = `<@${memberId}>, <@${moderatorId}> changed your entries in ${shown(collectionName)} on the dashboard.`;
	const undo: string[] = [];
	if (obtained.length > 0) undo.push("`/collection remove` undoes one you don't have");
	if (missing.length > 0) undo.push('`/collection add` marks one you have');
	const tail = `If any is wrong, ${undo.join(', and ')}, or tick it yourself on the collections page.`;
	// Escaped once, not on each pass below: a Save may name 500 items, and the
	// loop runs on the event loop the gateway and reminders share.
	const shownObtained = obtained.map(shown);
	const shownMissing = missing.map(shown);
	const line = (label: string, names: string[], shownCount: number) => {
		if (names.length === 0) return [];
		const left = names.length - shownCount;
		const listed = names.slice(0, shownCount).join(', ');
		const more = left > 0 ? `${shownCount > 0 ? ' and ' : ''}${left} more` : '';
		return [`${label}: ${listed}${more}`];
	};
	const total = obtained.length + missing.length;
	for (let count = total; ; count--) {
		const fromObtained = Math.min(count, obtained.length);
		const content = [
			head,
			...line('Marked as obtained', shownObtained, fromObtained),
			...line('Marked as not obtained', shownMissing, count - fromObtained),
			tail,
		].join('\n');
		if (content.length <= DISCORD_MESSAGE_LIMIT || count === 0) return content;
	}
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
