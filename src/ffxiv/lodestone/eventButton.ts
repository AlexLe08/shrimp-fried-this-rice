import {
	ActionRowBuilder,
	GuildScheduledEventEntityType,
	GuildScheduledEventPrivacyLevel,
	MessageFlags,
	ModalBuilder,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	TextInputBuilder,
	TextInputStyle,
	type ButtonInteraction,
	type ModalSubmitInteraction,
} from 'discord.js';
import { fitTo, isRefusedByDiscord } from '../../core/discord.ts';
import { isTimeZone, parseZonedTime } from '../../core/zonedTime.ts';
import { titleStem } from './maintenance.ts';
import type { Locale } from './source.ts';
import { deliveredPost, dismissNewsEvent, manualEventFor, recordNewsEvent, type DeliveredPost } from './storage.ts';

// The Create event button on a dated announcement (C4; Track C's `manual`
// mode): a member who may make events in the server opens a form with the
// post's title, types the times as the post gives them, and the bot makes
// the event. The button and form are routed by their custom IDs
// (`ffxiv/events/interactionCreate.ts`), so they keep working after a
// restart; the post itself says which news it's about, as each sent post is
// recorded with its message.

/** The form's ID, followed by the message the button was on. */
export const CREATE_EVENT_MODAL = 'lodestone-event:';

const FIELD = { name: 'name', start: 'start', end: 'end', zone: 'zone' } as const;

// Each region's posts give their times in this zone (NA's in Pacific time,
// EU's in UK time, and so on), so the form starts with it and a moderator
// can copy the times as written.
export const POST_TIME_ZONES: Record<Locale, string> = {
	na: 'America/Los_Angeles',
	eu: 'Europe/London',
	fr: 'Europe/Paris',
	de: 'Europe/Berlin',
	jp: 'Asia/Tokyo',
};

// Discord's limits on an event's name, description and location.
const NAME_MAX = 100;
const DESCRIPTION_MAX = 1000;
const LOCATION_MAX = 100;
// Many announcements give only a start (a season "begins"); Discord needs an
// end for an event outside a channel, so it lasts an hour, as the event says.
export const DEFAULT_LENGTH_MS = 60 * 60_000;
// Far enough for a season announced months ahead, near enough to catch a
// year typed wrong.
export const MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;

/**
 * Who may use the button: those Discord lets make events. Administrators
 * have it. Discord gives an interaction the member's permissions in the
 * channel, overwrites included, so a channel granting Create Events
 * counts; such an overwrite is offered on voice and stage channels, where
 * the news isn't posted.
 */
function mayMakeEvents(interaction: ButtonInteraction | ModalSubmitInteraction): boolean {
	return interaction.memberPermissions?.has(PermissionFlagsBits.CreateEvents) ?? false;
}

const eventLink = (guildId: string, eventId: string) => `https://discord.com/events/${guildId}/${eventId}`;

/**
 * Why the button can't open the form for this post, or the post: the
 * presser's permission, the post forgotten (past the bot's 90 days), or an
 * event already made from it. One deleted in Discord since is forgotten, so
 * the post can have another (its button may still be there, if taking it
 * off failed).
 */
async function refusal(
	interaction: ButtonInteraction | ModalSubmitInteraction,
	messageId: string,
): Promise<string | DeliveredPost> {
	if (!interaction.inGuild()) return 'Events are made in a server.';
	if (!mayMakeEvents(interaction)) return 'You need Create Events in this server to make an event from a post.';
	const post = deliveredPost(interaction.guildId, messageId);
	if (!post) return "The bot no longer has this post's details, so it can't make an event from it.";
	const made = manualEventFor(interaction.guildId, post.locale, post.news_id);
	if (!made) return post;
	const guildId = interaction.guildId;
	try {
		await interaction.guild?.scheduledEvents.fetch(made.event_id);
	} catch (error) {
		if (isRefusedByDiscord(error) && error.code === RESTJSONErrorCodes.UnknownGuildScheduledEvent) {
			dismissNewsEvent(guildId, made.event_id);
			return post;
		}
		// Discord didn't say it's gone: the link is the safer answer than a second event.
	}
	return `This post already has an event: ${eventLink(guildId, made.event_id)}`;
}

// Posts whose event a form is making now: two members submitting at once
// would each pass the check above before either event exists. One process,
// so a set is enough.
const making = new Set<string>();

export async function onCreateEventButton(interaction: ButtonInteraction): Promise<void> {
	const post = await refusal(interaction, interaction.message.id);
	if (typeof post === 'string') {
		await interaction.reply({ content: post, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
		return;
	}
	const input = (id: string, label: string, style: TextInputStyle, required: boolean) =>
		new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required);
	const modal = new ModalBuilder()
		.setCustomId(`${CREATE_EVENT_MODAL}${interaction.message.id}`)
		.setTitle('Create an event from this post')
		.addComponents(
			new ActionRowBuilder<TextInputBuilder>().addComponents(
				input(FIELD.name, 'Name', TextInputStyle.Short, true)
					.setMaxLength(NAME_MAX)
					.setValue(fitTo(post.title, NAME_MAX)),
			),
			new ActionRowBuilder<TextInputBuilder>().addComponents(
				input(FIELD.start, 'Starts (YYYY-MM-DD HH:MM, 24-hour)', TextInputStyle.Short, true).setPlaceholder(
					'2026-12-17 01:00',
				),
			),
			new ActionRowBuilder<TextInputBuilder>().addComponents(
				input(FIELD.end, 'Ends (blank: an hour after it starts)', TextInputStyle.Short, false).setPlaceholder(
					'2027-01-06 23:59',
				),
			),
			new ActionRowBuilder<TextInputBuilder>().addComponents(
				input(FIELD.zone, "In the time zone (the post's own to start)", TextInputStyle.Short, true).setValue(
					POST_TIME_ZONES[post.locale],
				),
			),
		);
	await interaction.showModal(modal);
}

export interface EventTimes {
	name: string;
	start: number;
	end: number;
	/** No end was typed: the event lasts an hour. */
	endDefaulted: boolean;
}

/** The form's values as times, or what's wrong with them, one line each. Pure, for the tests. */
export function readEventForm(
	fields: { name: string; start: string; end: string; zone: string },
	now: number,
): EventTimes | string[] {
	const problems: string[] = [];
	const name = fields.name.trim();
	if (name.length === 0) problems.push('Give the event a name.');
	const zone = fields.zone.trim();
	if (!isTimeZone(zone)) {
		problems.push(`"${zone}" isn't a time zone the bot knows: use one like America/Los_Angeles, Europe/London or UTC.`);
		return problems;
	}
	const start = parseZonedTime(fields.start, zone);
	const endText = fields.end.trim();
	const end = endText === '' ? null : parseZonedTime(endText, zone);
	if (start === null)
		problems.push(`"${fields.start.trim()}" isn't a start the bot can read: write it like 2026-12-17 01:00.`);
	else if (start <= now) problems.push('That start has passed.');
	else if (start > now + MAX_AHEAD_MS) problems.push('That start is more than a year away: check the year.');
	if (endText !== '' && end === null)
		problems.push(`"${endText}" isn't an end the bot can read: write it like 2026-12-17 01:00, or leave it blank.`);
	else if (start !== null && end !== null && end <= start) problems.push('The end must come after the start.');
	if (problems.length > 0 || start === null) return problems;
	return { name, start, end: end ?? start + DEFAULT_LENGTH_MS, endDefaulted: end === null };
}

export async function onCreateEventModal(interaction: ModalSubmitInteraction): Promise<void> {
	const messageId = interaction.customId.slice(CREATE_EVENT_MODAL.length);
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	// Asked again: the form may have been open for a while, and another
	// member may have made the event meanwhile.
	const post = await refusal(interaction, messageId);
	if (typeof post === 'string') {
		await interaction.editReply({ content: post, allowedMentions: { parse: [] } });
		return;
	}
	const key = `${interaction.guildId}:${post.locale}:${post.news_id}`;
	if (making.has(key)) {
		await interaction.editReply("Another member is making this post's event right now: no second one was made.");
		return;
	}
	making.add(key);
	try {
		await makeEvent(interaction, messageId, post);
	} finally {
		making.delete(key);
	}
}

async function makeEvent(interaction: ModalSubmitInteraction, messageId: string, post: DeliveredPost): Promise<void> {
	const field = (id: string) => interaction.fields.getTextInputValue(id);
	const times = readEventForm(
		{ name: field(FIELD.name), start: field(FIELD.start), end: field(FIELD.end), zone: field(FIELD.zone) },
		Date.now(),
	);
	if (Array.isArray(times)) {
		await interaction.editReply({
			content: `No event made:\n${times.map((problem) => `- ${problem}`).join('\n')}\n\nPress Create event again to fix it.`,
			allowedMentions: { parse: [] },
		});
		return;
	}
	const guild = interaction.guild;
	if (!guild) {
		await interaction.editReply("No event made: the bot couldn't find this server. Try again in a moment.");
		return;
	}
	let eventId: string;
	try {
		const event = await guild.scheduledEvents.create({
			name: fitTo(times.name, NAME_MAX),
			scheduledStartTime: times.start,
			scheduledEndTime: times.end,
			privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
			entityType: GuildScheduledEventEntityType.External,
			entityMetadata: { location: post.url.length <= LOCATION_MAX ? post.url : 'The Lodestone' },
			description: fitTo(
				[
					`Announced on the Lodestone: ${post.url}`,
					...(times.endDefaulted ? ['No end was given, so this event lasts an hour.'] : []),
				].join('\n\n'),
				DESCRIPTION_MAX,
			),
		});
		eventId = event.id;
	} catch (error) {
		console.error(`Lodestone: the event for ${post.news_id} failed (guild ${guild.id}):`, error);
		const code = isRefusedByDiscord(error) ? error.code : null;
		await interaction.editReply(
			code === RESTJSONErrorCodes.MissingPermissions
				? 'No event made: the bot lacks Create Events in this server. Give it that, then press Create event again.'
				: code === RESTJSONErrorCodes.MaximumNumberOfUncompletedGuildScheduledEventsReached
					? 'No event made: the server has 100 events to come, the most Discord allows.'
					: "No event made: Discord refused it or didn't answer. Try again in a moment.",
		);
		return;
	}
	try {
		recordNewsEvent({
			guild_id: guild.id,
			event_id: eventId,
			locale: post.locale,
			news_id: post.news_id,
			title_stem: titleStem(post.title),
			starts_at: times.start,
			ends_at: times.end,
			created_at: Date.now(),
			origin: 'manual',
		});
	} catch (error) {
		console.error(`Lodestone: event ${eventId} made but not recorded (guild ${guild.id}):`, error);
	}
	await interaction.editReply(`Made the event: ${eventLink(guild.id, eventId)}`);
	// The button's work is done: taken off so no one else makes a second.
	if (interaction.isFromMessage()) {
		try {
			await interaction.message.edit({ components: [] });
		} catch (error) {
			console.error(`Lodestone: couldn't take the Create event button off message ${messageId}:`, error);
		}
	}
}
