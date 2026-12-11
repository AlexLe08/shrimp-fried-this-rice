import { PermissionFlagsBits } from 'discord.js';
import {
	botCanPostIn,
	hasSend,
	isPostChannelType,
	type ChannelChoice,
	type PostChannelsGuild,
	type PostableChannel,
} from '../core/postChannels.ts';

// The server's notices channel (decision 0025), where the bot tells a member
// of a change a moderator made to their data on the dashboard (decision 0024).
// Which channels may be chosen is core/postChannels.ts's, shared with every
// feature that posts.

/**
 * The setting as one admin sees it:
 * - `unset`: no channel chosen yet.
 * - `missing`: the chosen channel is gone (deleted while set; nothing clears
 *   it, decision 0024), or no longer a text or announcement channel.
 * - `hidden`: one this admin can't view, so its name isn't theirs to see.
 * - `set`: its name, and whether the bot can post there.
 */
export type NoticesChannelState =
	{ state: 'unset' } | { state: 'missing' } | { state: 'hidden' } | ({ state: 'set' } & ChannelChoice);

export function noticesChannelState(
	guild: PostChannelsGuild,
	admin: object,
	channelId: string | null,
): NoticesChannelState {
	if (channelId === null) return { state: 'unset' };
	const channel = guild.channels.cache.get(channelId);
	if (!channel || !isPostChannelType(channel.type)) return { state: 'missing' };
	if (!channel.permissionsFor?.(admin)?.has(PermissionFlagsBits.ViewChannel)) return { state: 'hidden' };
	return { state: 'set', id: channel.id, name: channel.name, botCanPost: botCanPostIn(guild, channel) };
}

/** Why the bot can't post a notice in the server's notices channel now. */
export type NoticesChannelProblem = 'no-notices-channel' | 'notices-channel-missing' | 'bot-cannot-post';

/**
 * The notices channel a moderator's Save posts in (decision 0024), or why
 * it can't: checked at each Save, as the channel may have been deleted or
 * the bot's permissions there changed since an admin chose it.
 */
export function noticesChannelToPost(
	guild: PostChannelsGuild,
	channelId: string | null,
): PostableChannel | NoticesChannelProblem {
	if (channelId === null) return 'no-notices-channel';
	const channel = guild.channels.cache.get(channelId);
	if (!channel || !isPostChannelType(channel.type) || !hasSend(channel)) return 'notices-channel-missing';
	return botCanPostIn(guild, channel) ? channel : 'bot-cannot-post';
}
