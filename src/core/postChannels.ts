import { ChannelType, PermissionFlagsBits, type MessageCreateOptions } from 'discord.js';
import { highestFirst } from './discord.ts';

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
	send?(options: MessageCreateOptions): Promise<unknown>;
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

/**
 * The channels of `isType` (text and announcement by default) the member
 * can view and send in, by name: what a feature offers them to choose,
 * each feature saying what it shows of each.
 */
export function choosableChannels(
	guild: PostChannelsGuild,
	chooser: object,
	isType: (type: ChannelType) => boolean = isPostChannelType,
): PostChannelCandidate[] {
	return [...guild.channels.cache.values()]
		.filter((channel) => isType(channel.type) && canPost(channel.permissionsFor?.(chooser)))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** A channel as a choice, with whether the bot can post there now. */
export function choiceOf(guild: PostChannelsGuild, channel: PostChannelCandidate): ChannelChoice {
	return { id: channel.id, name: channel.name, botCanPost: botCanPostIn(guild, channel) };
}

/** The text and announcement channels the admin can view and send in, by name. */
export function channelChoices(guild: PostChannelsGuild, admin: object): ChannelChoice[] {
	return choosableChannels(guild, admin).map((channel) => choiceOf(guild, channel));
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

// A role a feature pings when it posts (trial members' follow-ups, Lodestone
// news): chosen only by someone who could ping it themselves, so the bot
// can't be used to ping a role its user can't, and never @everyone.

/** What this uses of a role; discord.js's Role fits it. */
export interface PingRole {
	id: string;
	name: string;
	position: number;
	/** "Allow anyone to @mention this role": the bot's ping reaches it without Mention Everyone. */
	mentionable: boolean;
}

/** What this uses of a server; discord.js's Guild fits it. */
export interface PingRolesGuild extends PostChannelsGuild {
	id: string;
	roles: { cache: { get(id: string): PingRole | undefined; values(): Iterable<PingRole> } };
}

/** Whether a member can ping the role in the channel: one anyone may mention, or Mention Everyone there. */
export function canPing(role: PingRole, channel: PostChannelCandidate | undefined, who: object | null | undefined) {
	if (role.mentionable) return true;
	return !!who && !!channel?.permissionsFor?.(who)?.has(PermissionFlagsBits.MentionEveryone);
}

export type PingRoleRefusal = 'unknown-role' | 'role-not-pingable';

/**
 * Why the member can't have the role pinged in the channel, or null. Checked
 * only when the role or the channel changes, as a page sends its setting
 * whole: someone without Mention Everyone can still change the rest under
 * a role someone with it chose.
 */
export function pingRoleRefusal(
	guild: PingRolesGuild,
	chooser: object,
	change: { roleId: string; channelId: string },
	saved: { roleId: string | null; channelId: string } | undefined,
): PingRoleRefusal | null {
	const role = guild.roles.cache.get(change.roleId);
	if (!role || role.id === guild.id) return 'unknown-role';
	if (saved?.roleId === change.roleId && saved.channelId === change.channelId) return null;
	return canPing(role, guild.channels.cache.get(change.channelId), chooser) ? null : 'role-not-pingable';
}

/**
 * Every role but @everyone, highest first, each saying whether anyone may
 * mention it: one that doesn't takes Mention Everyone in the channel, which
 * the save checks.
 */
export function pingableRoles(guild: PingRolesGuild): { id: string; name: string; mentionable: boolean }[] {
	return [...guild.roles.cache.values()]
		.filter((role) => role.id !== guild.id)
		.sort(highestFirst)
		.map((role) => ({ id: role.id, name: role.name, mentionable: role.mentionable }));
}
