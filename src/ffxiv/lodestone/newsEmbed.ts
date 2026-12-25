import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type MessageCreateOptions } from 'discord.js';
import { discordTime, fitTo } from '../../core/discord.ts';
import type { Category, NewsItem } from './source.ts';

// Discord's embed limits: a longer title or description is refused, and the
// post skipped in every server.
const TITLE_MAX = 256;
const DESCRIPTION_MAX = 4096;

const LABELS: Record<Category, string> = {
	topics: 'Topic',
	notices: 'Notice',
	maintenance: 'Maintenance',
	updates: 'Update',
	status: 'Status',
	developers: "Developers' Blog",
};

// So a channel taking several categories can be read at a glance.
const COLORS: Record<Category, number> = {
	topics: 0x3b82f6,
	notices: 0x6b7280,
	maintenance: 0xf59e0b,
	updates: 0x22c55e,
	status: 0xef4444,
	developers: 0xa855f7,
};

// The news API's terms welcome attribution (docs/plans/ffxiv-page.md, the
// owner's calls on C0); the README links it, as a footer can't.
const FOOTER = 'via Lodestone News';

/** The Create event button's ID: fixed, as the post it's on says which news it's about (C4). */
export const CREATE_EVENT_BUTTON = 'lodestone-event';
/** The buttons on a post whose event the bot made from its times (C5), fixed for the same reason. */
export const FIX_EVENT_BUTTON = 'lodestone-event-fix';
export const REMOVE_EVENT_BUTTON = 'lodestone-event-remove';

/** The Create event button's row: on a dated announcement, and back on one whose `auto` event was removed. */
export function createEventRow(): ActionRowBuilder<ButtonBuilder> {
	return new ActionRowBuilder<ButtonBuilder>().addComponents(
		new ButtonBuilder().setCustomId(CREATE_EVENT_BUTTON).setLabel('Create event').setStyle(ButtonStyle.Secondary),
	);
}

/** The link to a server's event, as Discord shares it. */
export const eventLink = (guildId: string, eventId: string) => `https://discord.com/events/${guildId}/${eventId}`;

/**
 * The row on a post whose event the bot made from the times it read (C5):
 * a link to the event, and Fix times and Remove event for members who may
 * make events, as a reading can be wrong.
 */
export function autoEventRow(guildId: string, eventId: string): ActionRowBuilder<ButtonBuilder> {
	return new ActionRowBuilder<ButtonBuilder>().addComponents(
		new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Event').setURL(eventLink(guildId, eventId)),
		new ButtonBuilder().setCustomId(FIX_EVENT_BUTTON).setLabel('Fix times').setStyle(ButtonStyle.Secondary),
		new ButtonBuilder().setCustomId(REMOVE_EVENT_BUTTON).setLabel('Remove event').setStyle(ButtonStyle.Secondary),
	);
}

/**
 * A summary with no masked link left in it (decision 0036): every `[` is
 * escaped, and every backslash first, so one the source wrote can't undo the
 * escape. Only these: discord.js's `escapeMarkdown` misses a second link on a
 * line, and its other escapes would put a backslash inside a bare URL,
 * breaking the link. A bare URL shows where it leads, so it stays a link.
 */
export function withoutMaskedLinks(text: string): string {
	return text.replaceAll('\\', '\\\\').replaceAll('[', '\\[');
}

/**
 * One post as it's sent: the role mention above the embed, as a mention
 * inside an embed doesn't ping, and a Create event button when `eventButton`
 * (a dated announcement, where the server keeps the button on).
 */
export function newsMessage(
	category: Category,
	item: NewsItem,
	mentionRoleId: string | null,
	eventButton = false,
): MessageCreateOptions {
	const embed = new EmbedBuilder()
		.setAuthor({ name: `Lodestone · ${LABELS[category]}` })
		.setTitle(fitTo(item.title, TITLE_MAX))
		.setURL(item.url)
		.setColor(COLORS[category])
		.setFooter({ text: FOOTER })
		.setTimestamp(item.publishedAt);
	const lines: string[] = [];
	// Shown in each member's own time zone, and first, so a long description
	// cut to fit never cuts it. A window that doesn't end after it starts (one
	// German post's) is left out rather than shown wrong: the post has the
	// real times.
	if (item.window && item.window.end > item.window.start) {
		lines.push(`**When:** ${discordTime(item.window.start, 'f')} to ${discordTime(item.window.end, 'f')}`);
	}
	// The Lodestone writes plain text, so `[text](link)` in a summary would be
	// a source hiding where a link leads.
	if (item.description) lines.push(withoutMaskedLinks(item.description));
	if (lines.length > 0) embed.setDescription(fitTo(lines.join('\n\n'), DESCRIPTION_MAX));
	if (item.imageUrl) embed.setImage(item.imageUrl);

	return {
		...(mentionRoleId ? { content: `<@&${mentionRoleId}>` } : {}),
		embeds: [embed],
		// The chosen role is the only mention: a post's text is the Lodestone's, not the server's.
		allowedMentions: { parse: [], roles: mentionRoleId ? [mentionRoleId] : [] },
		...(eventButton && { components: [createEventRow()] }),
	};
}
