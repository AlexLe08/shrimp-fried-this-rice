import { ChannelType, PermissionFlagsBits } from 'discord.js';

// The channels a server's admin may point the bot at, for any feature that
// posts there: the notices channel (decision 0025) and automations' posts
// (decision 0028). The bot posts itself, not through an interaction's
// webhook, so it needs its own View Channel and Send Messages there; and an
// admin can't aim it at a channel they couldn't post in themselves.

interface ChannelPermissions {
	has(permission: bigint): boolean;
}

/** What this uses of a channel; discord.js's guild channels fit it. */
export interface PostChannelCandidate {
	id: string;
	name: string;
	type: ChannelType;
	permissionsFor?(member: object): ChannelPermissions | null;
	/** Text and announcement channels have it. */
	send?(options: { content: string; allowedMentions: { users: string[] } }): Promise<unknown>;
}

/** What this uses of a server; discord.js's Guild fits it. */
export interface PostChannelsGuild {
	members: { me?: object | null };
	channels: {
		cache: {
			get(id: string): PostChannelCandidate | undefined;
			values(): Iterable<PostChannelCandidate>;
		};
	};
}

/** A channel an admin may choose, and whether the bot can post there now. */
export interface ChannelChoice {
	id: string;
	name: string;
	botCanPost: boolean;
}

export type PostableChannel = PostChannelCandidate & Required<Pick<PostChannelCandidate, 'send'>>;

// Threads and voice channels' chat are left out: a thread can be archived
// under a setting, and both are where members don't look for the bot's posts.
export function isPostChannelType(type: ChannelType): boolean {
	return type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement;
}

export function hasSend(channel: PostChannelCandidate): channel is PostableChannel {
	return typeof channel.send === 'function';
}

/** View Channel and Send Messages, which both the admin choosing and the bot posting need. */
export function canPost(permissions: ChannelPermissions | null | undefined): boolean {
	return !!permissions?.has(PermissionFlagsBits.ViewChannel) && permissions.has(PermissionFlagsBits.SendMessages);
}

/** Whether the bot can post in the channel; false while discord.js hasn't the bot's member yet. */
export function botCanPostIn(guild: PostChannelsGuild, channel: PostChannelCandidate): boolean {
	const me = guild.members.me;
	return !!me && canPost(channel.permissionsFor?.(me));
}

/** The text and announcement channels the admin can view and send in, by name. */
export function channelChoices(guild: PostChannelsGuild, admin: object): ChannelChoice[] {
	const choices: ChannelChoice[] = [];
	for (const channel of guild.channels.cache.values()) {
		if (isPostChannelType(channel.type) && canPost(channel.permissionsFor?.(admin))) {
			choices.push({ id: channel.id, name: channel.name, botCanPost: botCanPostIn(guild, channel) });
		}
	}
	return choices.sort((a, b) => a.name.localeCompare(b.name));
}

/** The admin may choose this channel: one of `channelChoices`. */
export function adminMayChoose(guild: PostChannelsGuild, admin: object, channelId: string): boolean {
	const channel = guild.channels.cache.get(channelId);
	return !!channel && isPostChannelType(channel.type) && canPost(channel.permissionsFor?.(admin));
}

/** Whether a member fetched afresh can view the channel, so a ping there reaches them (decision 0023). */
export function memberCanView(channel: PostChannelCandidate, member: object): boolean {
	return channel.permissionsFor?.(member)?.has(PermissionFlagsBits.ViewChannel) === true;
}
