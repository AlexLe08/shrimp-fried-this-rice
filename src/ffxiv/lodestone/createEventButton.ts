import {
	MessageFlags,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	type ButtonInteraction,
	type ModalSubmitInteraction,
} from 'discord.js';
import { discordRefusalCode } from '../../core/discord.ts';
import { claimPostEvent } from './autoEvents.ts';
import { askEventExists, eventForm, formTimes, POST_TIME_ZONES } from './eventForm.ts';
import { titleStem } from './maintenance.ts';
import { eventLink } from './newsEmbed.ts';
import { createPostEvent, postEventOptions } from './postEvent.ts';
import { autoEventFor, deliveredPost, dismissNewsEvent, manualEventFor, type DeliveredPost } from './storage.ts';

// The Create event button on a dated announcement (C4; Track C's `manual`
// mode): a member who may make events in the server opens a form with the
// post's title, types the times as the post gives them, and the bot makes
// the event. The button and form are routed by their custom IDs
// (`ffxiv/events/interactionCreate.ts`), so they keep working after a
// restart; the post itself says which news it's about, as each sent post is
// recorded with its message.

/** The form's ID, followed by the message the button was on. */
export const CREATE_EVENT_MODAL = 'lodestone-event:';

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

// The button must open its form within Discord's 3 s, so it waits this long
// for Discord's answer about the post's event, then gives the link.
const EVENT_CHECK_WAIT_MS = 1500;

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
		const options = postEventOptions(
			{ name: times.name, url: post.url },
			times,
			[
				`Announced on the Lodestone: ${post.url}`,
				...(times.endDefaulted ? ['No end was given, so this event lasts an hour.'] : []),
			].join('\n\n'),
		);
		// Recorded or not, the member gets the link: the log names an unrecorded one.
		({ eventId } = await createPostEvent(guild, guild.id, options, {
			locale: post.locale,
			news_id: post.news_id,
			title_stem: titleStem(post.title),
			starts_at: times.start,
			ends_at: times.end,
			created_at: Date.now(),
			origin: 'manual',
		}));
	} catch (error) {
		console.error(`Lodestone: the event for ${post.news_id} failed (guild ${guild.id}):`, error);
		const code = discordRefusalCode(error);
		await interaction.editReply(
			code === RESTJSONErrorCodes.MissingPermissions
				? 'No event made: the bot lacks Create Events in this server. Give it that, then press Create event again.'
				: code === RESTJSONErrorCodes.MaximumNumberOfUncompletedGuildScheduledEventsReached
					? 'No event made: the server has 100 events to come, the most Discord allows.'
					: "No event made: Discord refused it or didn't answer. Try again in a moment.",
		);
		return;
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
