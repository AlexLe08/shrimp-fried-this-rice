import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	GuildScheduledEventEntityType,
	GuildScheduledEventPrivacyLevel,
	MessageFlags,
	ModalBuilder,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	TextInputBuilder,
	TextInputStyle,
	type ButtonInteraction,
	type Guild,
	type ModalSubmitInteraction,
} from 'discord.js';
import { fitTo, isRefusedByDiscord } from '../../core/discord.ts';
import { formatZonedTime, isTimeZone, parseZonedTime } from '../../core/zonedTime.ts';
import { autoEventDescription, claimPostEvent } from './autoEvents.ts';
import { titleStem } from './maintenance.ts';
import { createEventRow } from './newsEmbed.ts';
import type { Locale } from './source.ts';
import {
	autoEventFor,
	correctNewsEvent,
	deliveredPost,
	dismissNewsEvent,
	manualEventFor,
	recordNewsEvent,
	type DeliveredPost,
	type NewsEvent,
} from './storage.ts';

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

/**
 * Who may fix or remove the bot's event: those Discord lets change an event
 * someone else made (Manage Events; Create Events covers only one's own),
 * so the buttons never let a member do what they couldn't in Discord.
 */
function mayManageEvents(interaction: ButtonInteraction | ModalSubmitInteraction): boolean {
	return interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents) ?? false;
}

const eventLink = (guildId: string, eventId: string) => `https://discord.com/events/${guildId}/${eventId}`;

// The button must open its form within Discord's 3 s, so it waits this long
// for Discord's answer about the post's event, then gives the link.
const EVENT_CHECK_WAIT_MS = 1500;

/**
 * Whether Discord still has the event, asked of Discord and not
 * discord.js's cache: a deletion the gateway missed would leave the cache
 * answering for a dead event until a restart (decision 0040). `unknown`
 * when Discord didn't say (another refusal, no answer within `waitMs`, or
 * no cached guild to ask through); each caller decides what that means.
 */
async function askEventExists(
	guild: Guild | null,
	eventId: string,
	waitMs?: number,
): Promise<'there' | 'gone' | 'unknown'> {
	if (!guild) return 'unknown';
	const asked = guild.scheduledEvents.fetch({ guildScheduledEvent: eventId, force: true, withUserCount: false }).then(
		() => 'there' as const,
		(error: unknown) =>
			isRefusedByDiscord(error) && error.code === RESTJSONErrorCodes.UnknownGuildScheduledEvent
				? ('gone' as const)
				: ('unknown' as const),
	);
	if (waitMs === undefined) return asked;
	let timer: NodeJS.Timeout | undefined;
	const answer = await Promise.race([
		asked,
		new Promise<'unknown'>((resolve) => {
			timer = setTimeout(() => resolve('unknown'), waitMs);
			timer.unref();
		}),
	]);
	clearTimeout(timer);
	return answer;
}

/**
 * Why the button can't open the form for this post, or the post: the
 * presser's permission, the post forgotten (past the bot's 90 days), or an
 * event already made from it. One deleted in Discord since is forgotten, so
 * the post can have another (its button may still be there, if taking it
 * off failed). `waitMs` bounds asking Discord, for the button's 3 s.
 */
async function refusal(
	interaction: ButtonInteraction | ModalSubmitInteraction,
	messageId: string,
	waitMs?: number,
): Promise<string | DeliveredPost> {
	if (!interaction.inGuild()) return 'Events are made in a server.';
	if (!mayMakeEvents(interaction)) return 'You need Create Events in this server to make an event from a post.';
	const post = deliveredPost(interaction.guildId, messageId);
	if (!post) return "The bot no longer has this post's details, so it can't make an event from it.";
	// The bot's own event counts too: an `auto` post keeps this button when
	// swapping it for Fix times and Remove event failed.
	const made =
		manualEventFor(interaction.guildId, post.locale, post.news_id) ??
		autoEventFor(interaction.guildId, post.locale, post.news_id);
	if (!made) return post;
	const guildId = interaction.guildId;
	const answer = await askEventExists(interaction.guild, made.event_id, waitMs);
	if (answer === 'gone') {
		dismissNewsEvent(guildId, made.event_id);
		return post;
	}
	// There, or Discord didn't say it's gone in time: the link is the safer answer than a second event.
	return `This post already has an event: ${eventLink(guildId, made.event_id)}`;
}

export async function onCreateEventButton(interaction: ButtonInteraction): Promise<void> {
	const post = await refusal(interaction, interaction.message.id, EVENT_CHECK_WAIT_MS);
	if (typeof post === 'string') {
		await interaction.reply({ content: post, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
		return;
	}
	await interaction.showModal(
		eventForm(`${CREATE_EVENT_MODAL}${interaction.message.id}`, 'Create an event from this post', {
			name: post.title,
			zone: POST_TIME_ZONES[post.locale],
		}),
	);
}

// The times are typed: Discord's forms have no date picker. Create event's
// opens with the post's title and zone; Fix times's with the event as it is.
function eventForm(
	customId: string,
	title: string,
	values: { name?: string; zone: string; start?: string; end?: string },
): ModalBuilder {
	const input = (id: string, label: string, required: boolean, value: string | undefined, placeholder: string) => {
		const field = new TextInputBuilder()
			.setCustomId(id)
			.setLabel(label)
			.setStyle(TextInputStyle.Short)
			.setRequired(required);
		if (placeholder) field.setPlaceholder(placeholder);
		return new ActionRowBuilder<TextInputBuilder>().addComponents(value ? field.setValue(value) : field);
	};
	// Fix times has no name: it changes only what the bot read.
	const name =
		values.name === undefined
			? []
			: [
					new ActionRowBuilder<TextInputBuilder>().addComponents(
						new TextInputBuilder()
							.setCustomId(FIELD.name)
							.setLabel('Name')
							.setStyle(TextInputStyle.Short)
							.setRequired(true)
							.setMaxLength(NAME_MAX)
							.setValue(fitTo(values.name, NAME_MAX)),
					),
				];
	return new ModalBuilder()
		.setCustomId(customId)
		.setTitle(title)
		.addComponents(
			...name,
			input(FIELD.start, 'Starts (YYYY-MM-DD HH:MM, 24-hour)', true, values.start, '2026-12-17 01:00'),
			input(FIELD.end, 'Ends (blank: an hour after it starts)', false, values.end, '2027-01-06 23:59'),
			input(FIELD.zone, "In the time zone (the post's own to start)", true, values.zone, ''),
		);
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
	// Two members submitting at once, or a member while the bot makes the
	// post's `auto` event, would each pass the check above before either
	// event exists.
	const release = claimPostEvent(interaction.guildId ?? '', post.locale, post.news_id);
	if (!release) {
		await interaction.editReply("This post's event is being made right now: no second one was made.");
		return;
	}
	try {
		await makeEvent(interaction, messageId, post);
	} finally {
		release();
	}
}

async function makeEvent(interaction: ModalSubmitInteraction, messageId: string, post: DeliveredPost): Promise<void> {
	const times = formTimes(interaction);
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

/** The form's times; `name` stands in for a form without the field (Fix times's). */
function formTimes(interaction: ModalSubmitInteraction, name?: string): EventTimes | string[] {
	const field = (id: string) => interaction.fields.getTextInputValue(id);
	return readEventForm(
		{ name: name ?? field(FIELD.name), start: field(FIELD.start), end: field(FIELD.end), zone: field(FIELD.zone) },
		Date.now(),
	);
}

// --- Fix times and Remove event, on a post whose event the bot made from its times (C5b) ---

/** Fix times's form, followed by the post's message. */
export const FIX_EVENT_MODAL = 'lodestone-event-fix:';
/** Remove event's confirmation button, followed by the post's message. */
export const REMOVE_EVENT_CONFIRM = 'lodestone-event-remove-confirm:';

interface AutoEvent {
	guildId: string;
	post: DeliveredPost;
	event: NewsEvent;
}

/** The post's `auto` event is gone: the post gets its Create event button back, and the member is told why. */
interface Gone {
	gone: string;
}

// Puts the Create event button back on the post, once its `auto` event is
// gone, so a member can make one by hand. Edited by ID: a member's press
// may come from the confirmation, not the post.
async function giveBackCreateButton(interaction: ButtonInteraction | ModalSubmitInteraction, messageId: string) {
	try {
		const channel = interaction.channel;
		if (!channel || !('messages' in channel)) throw new Error('the channel is not cached');
		await channel.messages.edit(messageId, { components: [createEventRow()] });
	} catch (error) {
		console.error(`Lodestone: couldn't put the Create event button back on message ${messageId}:`, error);
	}
}

/**
 * The `auto` event a Fix times or Remove event press is about, why the
 * member can't change it (their permission, the post forgotten), or that
 * it's gone: removed, marked deleted by the gateway (decision 0033), or,
 * when `askDiscord`, found deleted now. A gone event's post still shows
 * Fix times and Remove event, so the caller gives it back its Create event
 * button, unless a member has made it another event since. Fix times's
 * button doesn't ask Discord, as a form must be its first answer, within
 * 3 s; its submit does.
 */
async function autoEventOf(
	interaction: ButtonInteraction | ModalSubmitInteraction,
	messageId: string,
	askDiscord: boolean,
): Promise<string | AutoEvent | Gone> {
	if (!interaction.inGuild()) return 'Events are made in a server.';
	if (!mayManageEvents(interaction)) {
		return "You need Manage Events in this server to change the bot's event: Discord asks it of anyone changing an event someone else made.";
	}
	const guildId = interaction.guildId;
	const post = deliveredPost(guildId, messageId);
	if (!post) return "The bot no longer has this post's details, so it can't change its event.";
	const event = autoEventFor(guildId, post.locale, post.news_id);
	if (!event) {
		// A stale confirmation or form, after a member made the post another
		// event with the button given back: its button stays off.
		if (manualEventFor(guildId, post.locale, post.news_id)) return "This post's event was removed.";
		return { gone: "This post's event was removed. The post has its Create event button again." };
	}
	if (!askDiscord) return { guildId, post, event };
	if ((await askEventExists(interaction.guild, event.event_id)) === 'gone') {
		dismissNewsEvent(guildId, event.event_id);
		return { gone: "This post's event was deleted in Discord. The post has its Create event button again." };
	}
	// There, or Discord didn't say it's gone: go on, and let the change itself fail if it is.
	return { guildId, post, event };
}

const ephemeral = (content: string) =>
	({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }) as const;

/** For a press already deferred: the post given back its button, then the member told. */
async function settle(
	interaction: ButtonInteraction | ModalSubmitInteraction,
	messageId: string,
	found: string | Gone,
	answer: (content: string) => Promise<unknown>,
): Promise<void> {
	if (typeof found === 'string') {
		await answer(found);
		return;
	}
	await giveBackCreateButton(interaction, messageId);
	await answer(found.gone);
}

export async function onFixEventButton(interaction: ButtonInteraction): Promise<void> {
	const found = await autoEventOf(interaction, interaction.message.id, false);
	if (typeof found === 'string') {
		await interaction.reply(ephemeral(found));
		return;
	}
	if ('gone' in found) {
		// The press is on the post: updating it answers Discord at once,
		// within its 3 s, and puts the button back in the same call.
		await interaction.update({ components: [createEventRow()] });
		await interaction.followUp(ephemeral(found.gone));
		return;
	}
	const zone = POST_TIME_ZONES[found.post.locale];
	await interaction.showModal(
		eventForm(`${FIX_EVENT_MODAL}${interaction.message.id}`, "Fix the times of this post's event", {
			zone,
			start: formatZonedTime(found.event.starts_at, zone),
			end: formatZonedTime(found.event.ends_at, zone),
		}),
	);
}

export async function onFixEventModal(interaction: ModalSubmitInteraction): Promise<void> {
	const messageId = interaction.customId.slice(FIX_EVENT_MODAL.length);
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	// Asked again: the form may have been open a while, and the event removed meanwhile.
	const found = await autoEventOf(interaction, messageId, true);
	if (typeof found === 'string' || 'gone' in found) {
		await settle(interaction, messageId, found, (content) =>
			interaction.editReply({ content, allowedMentions: { parse: [] } }),
		);
		return;
	}
	const times = formTimes(interaction, found.post.title);
	if (Array.isArray(times)) {
		await interaction.editReply({
			content: `Nothing changed:\n${times.map((problem) => `- ${problem}`).join('\n')}\n\nPress Fix times again to fix it.`,
			allowedMentions: { parse: [] },
		});
		return;
	}
	const { guild } = interaction;
	if (!guild) {
		await interaction.editReply("Nothing changed: the bot couldn't find this server. Try again in a moment.");
		return;
	}
	const { event, post } = found;
	try {
		await guild.scheduledEvents.edit(event.event_id, {
			scheduledStartTime: times.start,
			scheduledEndTime: times.end,
			description: autoEventDescription(post.url, times.endDefaulted, true),
		});
	} catch (error) {
		if (isRefusedByDiscord(error) && error.code === RESTJSONErrorCodes.UnknownGuildScheduledEvent) {
			dismissNewsEvent(guild.id, event.event_id);
			await giveBackCreateButton(interaction, messageId);
			await interaction.editReply(
				"Nothing changed: this post's event was deleted in Discord. The post has its Create event button again.",
			);
			return;
		}
		console.error(`Lodestone: fixing event ${event.event_id} failed (guild ${guild.id}):`, error);
		await interaction.editReply(
			isRefusedByDiscord(error) && error.code === RESTJSONErrorCodes.MissingPermissions
				? 'Nothing changed: the bot lacks Create Events in this server.'
				: "Nothing changed: Discord refused it or didn't answer. Try again in a moment.",
		);
		return;
	}
	// Counted on the FFXIV page: how often the bot's reading needed fixing.
	correctNewsEvent(guild.id, event.event_id, { start: times.start, end: times.end });
	await interaction.editReply(`Fixed the event's times: ${eventLink(guild.id, event.event_id)}`);
}

// Removing deletes the event for the whole server, so the button asks first,
// only the member who pressed it seeing the question.
export async function onRemoveEventButton(interaction: ButtonInteraction): Promise<void> {
	// Deferred first: asking Discord about the event may take longer than its 3 s.
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	const found = await autoEventOf(interaction, interaction.message.id, true);
	if (typeof found === 'string' || 'gone' in found) {
		await settle(interaction, interaction.message.id, found, (content) =>
			interaction.editReply({ content, allowedMentions: { parse: [] } }),
		);
		return;
	}
	await interaction.editReply({
		allowedMentions: { parse: [] },
		content: `Remove this post's event (${eventLink(found.guildId, found.event.event_id)})? It's deleted for everyone, and the post gets its Create event button back.`,
		components: [
			new ActionRowBuilder<ButtonBuilder>().addComponents(
				new ButtonBuilder()
					.setCustomId(`${REMOVE_EVENT_CONFIRM}${interaction.message.id}`)
					.setLabel('Remove the event')
					.setStyle(ButtonStyle.Danger),
			),
		],
	});
}

export async function onRemoveEventConfirm(interaction: ButtonInteraction): Promise<void> {
	const messageId = interaction.customId.slice(REMOVE_EVENT_CONFIRM.length);
	await interaction.deferUpdate();
	const answer = (content: string) =>
		interaction.editReply({ content, components: [], allowedMentions: { parse: [] } });
	const found = await autoEventOf(interaction, messageId, true);
	if (typeof found === 'string' || 'gone' in found) {
		await settle(interaction, messageId, found, answer);
		return;
	}
	const { guildId } = found;
	try {
		await interaction.guild?.scheduledEvents.delete(found.event.event_id);
	} catch (error) {
		// Already gone is what was asked for.
		if (!(isRefusedByDiscord(error) && error.code === RESTJSONErrorCodes.UnknownGuildScheduledEvent)) {
			console.error(`Lodestone: removing event ${found.event.event_id} failed (guild ${guildId}):`, error);
			await answer("The event wasn't removed: Discord refused it or didn't answer. Try again in a moment.");
			return;
		}
	}
	// Counted on the FFXIV page, and never made again from this post.
	dismissNewsEvent(guildId, found.event.event_id);
	await giveBackCreateButton(interaction, messageId);
	await answer('Removed the event. The post has its Create event button again.');
}
