import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { isSnowflake } from '../../core/discord.ts';
import {
	botCanPostIn,
	canPing,
	canPost,
	choiceOf,
	choosableChannels,
	pingableRoles,
	pingRoleRefusal,
	type ChannelChoice,
	type PingRolesGuild,
} from '../../core/postChannels.ts';
import {
	DEFAULT_FOLLOW_UP_DAYS,
	isFollowUpDays,
	MAX_FOLLOW_UP_DAYS,
	MIN_FOLLOW_UP_DAYS,
	type RecruitSettings,
} from './storage.ts';

// Trial member follow-ups as the FFXIV page sets them (decision 0030), for
// the server's moderators: a text channel they can send in, as for the
// notices channel, a role they could ping themselves (so /recruit can't be
// used to ping a role its user can't), never @everyone, 1 to 365 days.
// Choosing the channel resumes follow-ups paused by a refused post
// (storage.ts's setRecruitSettings). The page took these rules over from
// /recruit config, which was removed (F2).

/** What this uses of a server; discord.js's Guild fits it. */
export type FollowUpsGuild = PingRolesGuild;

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
	if (!isFollowUpDays(followUpDays)) return null;
	return { channelId, pingRoleId, followUpDays };
}

// Text channels only, as /recruit config's channel option took.
const isFollowUpChannelType = (type: ChannelType) => type === ChannelType.GuildText;

function isFollowUpChannel(guild: FollowUpsGuild, channelId: string) {
	const channel = guild.channels.cache.get(channelId);
	return channel && isFollowUpChannelType(channel.type) ? channel : undefined;
}

export type FollowUpRefusal = 'unusable-channel' | 'unknown-role' | 'role-not-pingable';

/**
 * Why the moderator can't save the change, or null. The role is checked against
 * the channel sent, where its pings go: only when either changes, as the page
 * sends the setting whole, so a moderator without Mention Everyone can still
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
	return pingRoleRefusal(
		guild,
		moderator,
		{ roleId: change.pingRoleId, channelId: change.channelId },
		saved && { roleId: saved.ping_role_id, channelId: saved.channel_id },
	);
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
	return {
		/** Null until a channel is set. */
		channel: current,
		pingRoleId: settings?.ping_role_id ?? null,
		/** False for a role deleted since, which the bot can't ping either. */
		pingRoleExists: !!role,
		/**
		 * Whether the bot's pings reach the role in the channel set; true
		 * while discord.js hasn't the bot's member, rather than warn when it
		 * can't tell.
		 */
		botCanPing: !!role && (!guild.members.me || canPing(role, channel, guild.members.me)),
		followUpDays: settings?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS,
		/** A refused post paused them; saving with a channel resumes them. */
		paused: settings?.enabled === 0,
		channels: choosableChannels(guild, moderator, isFollowUpChannelType).map((channel) => choiceOf(guild, channel)),
		roles: pingableRoles(guild),
		minDays: MIN_FOLLOW_UP_DAYS,
		maxDays: MAX_FOLLOW_UP_DAYS,
	};
}
