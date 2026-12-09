import { ChannelType, PermissionFlagsBits } from 'discord.js';

// The server's notices channel (decision 0025), where the bot tells a member
// of a change a moderator made to their data on the dashboard (decision 0024).
// The bot posts there itself, not through an interaction's webhook, so it needs
// its own View Channel and Send Messages there.

interface ChannelPermissions {
	has(permission: bigint): boolean;
}

/** What this uses of a channel; discord.js's guild channels fit it. */
export interface NoticesChannelCandidate {
	id: string;
	name: string;
	type: ChannelType;
	permissionsFor?(member: object): ChannelPermissions | null;
	/** Text and announcement channels have it. */
	send?(options: { content: string; allowedMentions: { users: string[] } }): Promise<unknown>;
}

/** What this uses of a server; discord.js's Guild fits it. */
export interface NoticesGuild {
	members: { me?: object | null };
	channels: {
		cache: {
			get(id: string): NoticesChannelCandidate | undefined;
			values(): Iterable<NoticesChannelCandidate>;
		};
	};
}

/** A channel an admin may choose, and whether the bot can post there now. */
export interface NoticesChannelChoice {
	id: string;
	name: string;
	botCanPost: boolean;
}

/**
 * The setting as one admin sees it:
 * - `unset`: no channel chosen yet.
 * - `missing`: the chosen channel is gone (deleted while set; nothing clears
 *   it, decision 0024), or no longer a text or announcement channel.
 * - `hidden`: one this admin can't view, so its name isn't theirs to see.
 * - `set`: its name, and whether the bot can post there.
 */
export type NoticesChannelState =
	{ state: 'unset' } | { state: 'missing' } | { state: 'hidden' } | ({ state: 'set' } & NoticesChannelChoice);

// Threads and voice channels' chat are left out: a thread can be archived
// under the setting, and both are where members don't look for notices.
export function isNoticesChannelType(type: ChannelType): boolean {
	return type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement;
}

/** View Channel and Send Messages, which both the admin choosing and the bot posting need. */
export function canPost(permissions: ChannelPermissions | null | undefined): boolean {
	return !!permissions?.has(PermissionFlagsBits.ViewChannel) && permissions.has(PermissionFlagsBits.SendMessages);
}

/** Whether the bot can post in the channel; false while discord.js hasn't the bot's member yet. */
export function botCanPostIn(guild: NoticesGuild, channel: NoticesChannelCandidate): boolean {
	const me = guild.members.me;
	return !!me && canPost(channel.permissionsFor?.(me));
}

/**
 * The text and announcement channels the admin can view and send in, by
 * name: an admin can't aim the bot's notices at a channel they couldn't post
 * in themselves.
 */
export function noticesChannelChoices(guild: NoticesGuild, admin: object): NoticesChannelChoice[] {
	const choices: NoticesChannelChoice[] = [];
	for (const channel of guild.channels.cache.values()) {
		if (isNoticesChannelType(channel.type) && canPost(channel.permissionsFor?.(admin))) {
			choices.push({ id: channel.id, name: channel.name, botCanPost: botCanPostIn(guild, channel) });
		}
	}
	return choices.sort((a, b) => a.name.localeCompare(b.name));
}

/** The admin may choose this channel: one of `noticesChannelChoices`. */
export function adminMayChoose(guild: NoticesGuild, admin: object, channelId: string): boolean {
	const channel = guild.channels.cache.get(channelId);
	return !!channel && isNoticesChannelType(channel.type) && canPost(channel.permissionsFor?.(admin));
}

export function noticesChannelState(guild: NoticesGuild, admin: object, channelId: string | null): NoticesChannelState {
	if (channelId === null) return { state: 'unset' };
	const channel = guild.channels.cache.get(channelId);
	if (!channel || !isNoticesChannelType(channel.type)) return { state: 'missing' };
	if (!channel.permissionsFor?.(admin)?.has(PermissionFlagsBits.ViewChannel)) return { state: 'hidden' };
	return { state: 'set', id: channel.id, name: channel.name, botCanPost: botCanPostIn(guild, channel) };
}

/** Why the bot can't post a notice in the server's notices channel now. */
export type NoticesChannelProblem = 'no-notices-channel' | 'notices-channel-missing' | 'bot-cannot-post';

export type PostableChannel = NoticesChannelCandidate & Required<Pick<NoticesChannelCandidate, 'send'>>;

const hasSend = (channel: NoticesChannelCandidate): channel is PostableChannel => typeof channel.send === 'function';

/**
 * The notices channel a moderator's Save posts in (decision 0024), or why
 * it can't: checked at each Save, as the channel may have been deleted or
 * the bot's permissions there changed since an admin chose it.
 */
export function noticesChannelToPost(
	guild: NoticesGuild,
	channelId: string | null,
): PostableChannel | NoticesChannelProblem {
	if (channelId === null) return 'no-notices-channel';
	const channel = guild.channels.cache.get(channelId);
	if (!channel || !isNoticesChannelType(channel.type) || !hasSend(channel)) return 'notices-channel-missing';
	return botCanPostIn(guild, channel) ? channel : 'bot-cannot-post';
}

/** Whether a member fetched afresh can view the channel, so a ping there reaches them (decision 0023). */
export function memberCanView(channel: NoticesChannelCandidate, member: object): boolean {
	return channel.permissionsFor?.(member)?.has(PermissionFlagsBits.ViewChannel) === true;
}
