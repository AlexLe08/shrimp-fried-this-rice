import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { highestFirst, isSnowflake } from '../../core/discord.ts';
import {
	botCanPostIn,
	canPost,
	type ChannelChoice,
	type PostChannelCandidate,
	type PostChannelsGuild,
} from '../../core/postChannels.ts';
import { DEFAULT_FOLLOW_UP_DAYS, MAX_FOLLOW_UP_DAYS, MIN_FOLLOW_UP_DAYS, type RecruitSettings } from './storage.ts';

// Trial member follow-ups as the FFXIV page sets them (decision 0030), for
// the server's moderators, by /recruit config's rules (a text channel, a
// role they could ping themselves, never @everyone, 1 to 365 days), and a
// channel they can send in, which the command doesn't check, as for the
// notices channel. Choosing the channel resumes follow-ups paused
// by a refused post, as the command does (storage.ts's setRecruitSettings).

/** What this uses of a role; discord.js's Role fits it. */
export interface FollowUpRole {
	id: string;
	name: string;
	position: number;
	/** "Allow anyone to @mention this role": the bot's ping reaches it without Mention Everyone. */
	mentionable: boolean;
}

/** What this uses of a server; discord.js's Guild fits it. */
export interface FollowUpsGuild extends PostChannelsGuild {
	id: string;
	roles: { cache: { get(id: string): FollowUpRole | undefined; values(): Iterable<FollowUpRole> } };
}

export interface FollowUpChange {
	channelId: string;
	pingRoleId: string | null;
	followUpDays: number;
}

/** The setting as the page sends it, `{ channelId, pingRoleId, followUpDays }` whole, or null. */
export function readFollowUpChange(body: Record<string, unknown>): FollowUpChange | null {
	const { channelId, pingRoleId, followUpDays } = body;
	if (!isSnowflake(channelId)) return null;
	if (pingRoleId !== null && !isSnowflake(pingRoleId)) return null;
	if (
		typeof followUpDays !== 'number' ||
		!Number.isInteger(followUpDays) ||
		followUpDays < MIN_FOLLOW_UP_DAYS ||
		followUpDays > MAX_FOLLOW_UP_DAYS
	) {
		return null;
	}
	return { channelId, pingRoleId, followUpDays };
}

// The command's channel option takes text channels only.
function isFollowUpChannel(guild: FollowUpsGuild, channelId: string) {
	const channel = guild.channels.cache.get(channelId);
	return channel && channel.type === ChannelType.GuildText ? channel : undefined;
}

/** Whether a member can ping the role in the channel: one anyone may mention, or Mention Everyone there. */
export function canPing(role: FollowUpRole, channel: PostChannelCandidate | undefined, who: object | null | undefined) {
	if (role.mentionable) return true;
	return !!who && !!channel?.permissionsFor?.(who)?.has(PermissionFlagsBits.MentionEveryone);
}

export type FollowUpRefusal = 'unusable-channel' | 'unknown-role' | 'role-not-pingable';

/**
 * Why the moderator can't save the change, or null. The role is checked against
 * the channel sent, where its pings go, as the command checks it: only when
 * either changes, as the page sends the setting whole and the command checks
 * only a role it's given, so a moderator without Mention Everyone can still
 * change the days under a role someone with it chose.
 */
export function followUpRefusal(
	guild: FollowUpsGuild,
	moderator: object,
	change: FollowUpChange,
	saved: RecruitSettings | undefined,
): FollowUpRefusal | null {
	const channel = isFollowUpChannel(guild, change.channelId);
	if (!channel || !canPost(channel.permissionsFor?.(moderator))) return 'unusable-channel';
	if (change.pingRoleId === null) return null;
	const role = guild.roles.cache.get(change.pingRoleId);
	if (!role || role.id === guild.id) return 'unknown-role';
	if (saved?.ping_role_id === change.pingRoleId && saved.channel_id === change.channelId) return null;
	return canPing(role, channel, moderator) ? null : 'role-not-pingable';
}

/** The channel set, as one moderator sees it: not named if they can't view it. */
type ChannelState = { state: 'missing' } | { state: 'hidden' } | ({ state: 'set' } & ChannelChoice);

/** Everything the follow-ups section shows, for this moderator. */
export function followUpsPage(guild: FollowUpsGuild, moderator: object, settings: RecruitSettings | undefined) {
	const channel = settings ? isFollowUpChannel(guild, settings.channel_id) : undefined;
	let current: ChannelState | null = null;
	if (settings) {
		if (!channel) current = { state: 'missing' };
		else if (!channel.permissionsFor?.(moderator)?.has(PermissionFlagsBits.ViewChannel)) current = { state: 'hidden' };
		else current = { state: 'set', id: channel.id, name: channel.name, botCanPost: botCanPostIn(guild, channel) };
	}
	const role = settings?.ping_role_id ? guild.roles.cache.get(settings.ping_role_id) : undefined;
	const choices: ChannelChoice[] = [];
	for (const candidate of guild.channels.cache.values()) {
		if (candidate.type === ChannelType.GuildText && canPost(candidate.permissionsFor?.(moderator))) {
			choices.push({ id: candidate.id, name: candidate.name, botCanPost: botCanPostIn(guild, candidate) });
		}
	}
	return {
		/** Null until a channel is set, by the command or here. */
		channel: current,
		pingRoleId: settings?.ping_role_id ?? null,
		/** False for a role deleted since, which the bot can't ping either. */
		pingRoleExists: !!role,
		/**
		 * Whether the bot's pings reach the role in the channel set (as the
		 * command warns); true while discord.js hasn't the bot's member, as the
		 * command says nothing when it can't tell.
		 */
		botCanPing: !!role && (!guild.members.me || canPing(role, channel, guild.members.me)),
		followUpDays: settings?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS,
		/** A refused post paused them; saving with a channel resumes them. */
		paused: settings?.enabled === 0,
		channels: choices.sort((a, b) => a.name.localeCompare(b.name)),
		// Every role but @everyone, highest first, each saying whether anyone
		// may mention it: one that doesn't takes Mention Everyone in the
		// channel, which the save checks.
		roles: [...guild.roles.cache.values()]
			.filter((r) => r.id !== guild.id)
			.sort(highestFirst)
			.map((r) => ({ id: r.id, name: r.name, mentionable: r.mentionable })),
		minDays: MIN_FOLLOW_UP_DAYS,
		maxDays: MAX_FOLLOW_UP_DAYS,
	};
}
