import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	MessageFlags,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	type ButtonInteraction,
	type ModalSubmitInteraction,
} from 'discord.js';
import { discordRefusalCode } from '../../core/discord.ts';
import { formatZonedTime } from '../../core/zonedTime.ts';
import { autoEventDescription } from './autoEvents.ts';
import { askEventExists, eventForm, formTimes, POST_TIME_ZONES } from './eventForm.ts';
import { createEventRow, eventLink } from './newsEmbed.ts';
import {
	autoEventFor,
	correctNewsEvent,
	deliveredPost,
	dismissNewsEvent,
	manualEventFor,
	type DeliveredPost,
	type NewsEvent,
} from './storage.ts';

// Fix times and Remove event, on a post whose event the bot made from its
// times (C5b): a member who may manage events corrects what the bot read, or
// deletes the event and gives the post its Create event button back. Routed
// by custom ID (`ffxiv/events/interactionCreate.ts`), as Create event is.

/** Fix times's form, followed by the post's message. */
export const FIX_EVENT_MODAL = 'lodestone-event-fix:';
/** Remove event's confirmation button, followed by the post's message. */
export const REMOVE_EVENT_CONFIRM = 'lodestone-event-remove-confirm:';

/**
 * Who may fix or remove the bot's event: those Discord lets change an event
 * someone else made (Manage Events; Create Events covers only one's own),
 * so the buttons never let a member do what they couldn't in Discord.
 */
function mayManageEvents(interaction: ButtonInteraction | ModalSubmitInteraction): boolean {
	return interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents) ?? false;
}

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
		if (discordRefusalCode(error) === RESTJSONErrorCodes.UnknownGuildScheduledEvent) {
			dismissNewsEvent(guild.id, event.event_id);
			await giveBackCreateButton(interaction, messageId);
			await interaction.editReply(
				"Nothing changed: this post's event was deleted in Discord. The post has its Create event button again.",
			);
			return;
		}
		console.error(`Lodestone: fixing event ${event.event_id} failed (guild ${guild.id}):`, error);
		await interaction.editReply(
			discordRefusalCode(error) === RESTJSONErrorCodes.MissingPermissions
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
		if (discordRefusalCode(error) !== RESTJSONErrorCodes.UnknownGuildScheduledEvent) {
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
