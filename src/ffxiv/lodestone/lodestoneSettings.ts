import { PermissionFlagsBits } from 'discord.js';
import { highestFirst, isSnowflake } from '../../core/discord.ts';
import {
	adminMayChoose,
	isPostChannelType,
	type PostChannelCandidate,
	type PostChannelsGuild,
} from '../../core/postChannels.ts';
import { canPing, type FollowUpRole } from '../recruit/followUpSettings.ts';
import {
	DATA_CENTERS,
	EVENT_KINDS,
	EVENT_LOCALES,
	isDataCenter,
	isEventKind,
	type DataCenter,
	type EventKind,
} from './maintenance.ts';
import { ENGLISH_LOCALES } from './announcements.ts';
import { CATEGORIES, LOCALES, isLocale, type Category, type Locale } from './source.ts';
import {
	ANNOUNCEMENT_MODES,
	announcementModeOf,
	eventKindsOf,
	type AnnouncementMode,
	type AutoEventCounts,
	type NewsGuildSettings,
	type NewsSubscription,
} from './storage.ts';

// The FFXIV page's Lodestone section (decision 0030; docs/plans/ffxiv-page.md):
// the admins set it up, and the moderators see it read-only while the admins'
// toggle allows. A category's channel is one the admin can send in, as for the
// notices channel; its role one they could ping there, by /recruit's rule
// (never @everyone, checked only when the role or channel changes).

/** What this uses of a server; discord.js's Guild fits it. */
export interface LodestoneGuild extends PostChannelsGuild {
	id: string;
	/** The bot, whose server-wide permissions say whether it may make events; null before discord.js has it. */
	members: { me?: { permissions?: { has(permission: bigint): boolean } } | null };
	roles: { cache: { get(id: string): FollowUpRole | undefined; values(): Iterable<FollowUpRole> } };
}

/** A category on, with its channel and the role to ping; or off, with `channelId` null. */
export interface CategoryChange {
	category: Category;
	channelId: string | null;
	mentionRoleId: string | null;
}

/** `{ category, channelId, mentionRoleId }` whole, or null: off sends no role. */
export function readCategoryChange(body: Record<string, unknown>): CategoryChange | null {
	const { category, channelId, mentionRoleId } = body;
	if (typeof category !== 'string' || !(CATEGORIES as readonly string[]).includes(category)) return null;
	if (channelId !== null && !isSnowflake(channelId)) return null;
	if (mentionRoleId !== null && !isSnowflake(mentionRoleId)) return null;
	if (channelId === null && mentionRoleId !== null) return null;
	return { category: category as Category, channelId, mentionRoleId };
}

export interface GeneralChange {
	locale: Locale;
	moderatorsSee: boolean;
}

/** `{ locale, moderatorsSee }` whole, or null. */
export function readGeneralChange(body: Record<string, unknown>): GeneralChange | null {
	const { locale, moderatorsSee } = body;
	if (!isLocale(locale) || typeof moderatorsSee !== 'boolean') return null;
	return { locale, moderatorsSee };
}

export interface EventsChange {
	on: boolean;
	kinds: EventKind[];
	dataCenter: DataCenter | null;
}

/**
 * `{ on, kinds, dataCenter }` whole, or null: each kind known and once, and
 * a data center whenever its kind is ticked, as that kind means the server's own.
 */
export function readEventsChange(body: Record<string, unknown>): EventsChange | null {
	const { on, kinds, dataCenter } = body;
	if (typeof on !== 'boolean' || !Array.isArray(kinds) || !kinds.every(isEventKind)) return null;
	if (new Set(kinds).size !== kinds.length) return null;
	if (dataCenter !== null && !isDataCenter(dataCenter)) return null;
	if (kinds.includes('data-center') && dataCenter === null) return null;
	// In the order the page lists them, so the same choice is saved the same way.
	return { on, kinds: EVENT_KINDS.filter((kind) => kinds.includes(kind)), dataCenter };
}

/** `{ mode }`, for other announcements' Create event button, or null. */
export function readAnnouncementsChange(body: Record<string, unknown>): AnnouncementMode | null {
	const { mode } = body;
	return typeof mode === 'string' && (ANNOUNCEMENT_MODES as readonly string[]).includes(mode)
		? (mode as AnnouncementMode)
		: null;
}

/** `{ category }`, for the test post, or null. */
export function readTestCategory(body: Record<string, unknown>): Category | null {
	const { category } = body;
	return typeof category === 'string' && (CATEGORIES as readonly string[]).includes(category)
		? (category as Category)
		: null;
}

export type CategoryRefusal = 'unusable-channel' | 'unknown-role' | 'role-not-pingable';

/**
 * Why the admin can't turn the category on as sent, or null. A channel the
 * bot can't post in is accepted, and the section says so, as for the
 * notices channel: the admin may grant the bot its permissions after.
 */
export function categoryRefusal(
	guild: LodestoneGuild,
	admin: object,
	change: CategoryChange & { channelId: string },
	saved: NewsSubscription | undefined,
): CategoryRefusal | null {
	if (!adminMayChoose(guild, admin, change.channelId)) return 'unusable-channel';
	if (change.mentionRoleId === null) return null;
	const role = guild.roles.cache.get(change.mentionRoleId);
	if (!role || role.id === guild.id) return 'unknown-role';
	if (saved?.mention_role_id === change.mentionRoleId && saved.channel_id === change.channelId) return null;
	return canPing(role, guild.channels.cache.get(change.channelId), admin) ? null : 'role-not-pingable';
}

/** What the bot needs in a channel to post there: the posts are embeds, which Send Messages alone doesn't allow. */
const BOT_NEEDS = {
	ViewChannel: PermissionFlagsBits.ViewChannel,
	SendMessages: PermissionFlagsBits.SendMessages,
	EmbedLinks: PermissionFlagsBits.EmbedLinks,
};
export type BotPermission = keyof typeof BOT_NEEDS;

/** What the bot lacks in the channel; null while discord.js hasn't the bot's member, when it can't tell. */
export function botMissingIn(guild: PostChannelsGuild, channel: PostChannelCandidate): BotPermission[] | null {
	const me = guild.members.me;
	if (!me) return null;
	const permissions = channel.permissionsFor?.(me);
	return (Object.keys(BOT_NEEDS) as BotPermission[]).filter((name) => !permissions?.has(BOT_NEEDS[name]));
}

/** A channel set, as one viewer sees it: not named if they can't view it. */
type ChannelState =
	| { state: 'missing' }
	| { state: 'hidden' }
	| { state: 'set'; id: string; name: string; botMissing: BotPermission[] | null };

function channelState(guild: LodestoneGuild, viewer: object, channelId: string): ChannelState {
	const channel = guild.channels.cache.get(channelId);
	if (!channel || !isPostChannelType(channel.type)) return { state: 'missing' };
	if (!channel.permissionsFor?.(viewer)?.has(PermissionFlagsBits.ViewChannel)) return { state: 'hidden' };
	return { state: 'set', id: channel.id, name: channel.name, botMissing: botMissingIn(guild, channel) };
}

/**
 * Everything the section shows, for this viewer: the controls' choices only
 * when they may change it (`canEdit`, an admin), so the read-only view gives
 * a moderator no list of the server's channels.
 */
export function lodestonePage(
	guild: LodestoneGuild,
	viewer: object,
	settings: NewsGuildSettings,
	subscriptions: NewsSubscription[],
	counts: AutoEventCounts,
	canEdit: boolean,
) {
	const byCategory = new Map(subscriptions.map((s) => [s.category, s]));
	const me = guild.members.me;
	const categories = CATEGORIES.map((category) => {
		const s = byCategory.get(category);
		if (!s) return { category, subscription: null };
		const channel = guild.channels.cache.get(s.channel_id);
		const role = s.mention_role_id ? guild.roles.cache.get(s.mention_role_id) : undefined;
		return {
			category,
			subscription: {
				channel: channelState(guild, viewer, s.channel_id),
				mentionRole: s.mention_role_id ? { id: s.mention_role_id, name: role?.name ?? null } : null,
				/**
				 * Whether the bot's pings reach the role in the channel set; true
				 * while discord.js hasn't the bot's member, as the follow-ups say.
				 */
				botCanPing: !s.mention_role_id || (!!role && (!me || canPing(role, channel, me))),
				/** The poller paused it; saving it with a channel resumes it. */
				paused: s.enabled === 0 ? (s.paused_reason ?? 'channel-gone') : null,
			},
		};
	});
	return {
		canEdit,
		locale: settings.locale,
		locales: LOCALES,
		moderatorsSee: settings.moderators_see === 1,
		// Maintenance events (C3): made from maintenance posts the server is
		// sent, so they need the Maintenance category on too.
		events: {
			on: settings.events_on === 1,
			kinds: eventKindsOf(settings),
			dataCenter: settings.data_center,
			/** False in a region whose posts have no usable times (`fr`, `de`, `jp`), where none are made. */
			offered: EVENT_LOCALES.includes(settings.locale),
			/** Whether the bot has Create Events; null while discord.js hasn't the bot's member. */
			botCanCreate: me?.permissions ? me.permissions.has(PermissionFlagsBits.CreateEvents) : null,
			allKinds: EVENT_KINDS,
			dataCenters: DATA_CENTERS,
		},
		// Other announcements (C4): whether one that looks dated carries a
		// Create event button, which members with Create Events may press.
		announcements: {
			mode: announcementModeOf(settings),
			modes: ANNOUNCEMENT_MODES,
			/** False outside `na` and `eu`, whose English titles the bot reads; no post gets the button there. */
			offered: ENGLISH_LOCALES.includes(settings.locale),
			/**
			 * The events `auto` made from posts' times (C5b), how many a member
			 * corrected with Fix times, and how many were removed or found
			 * deleted in Discord: Track C's evidence for staying on `auto`.
			 * Over the last 90 days, as older events are pruned.
			 */
			autoEvents: counts,
		},
		categories,
		channels: canEdit ? channelChoices(guild, viewer) : [],
		// Every role but @everyone, highest first, each saying whether anyone
		// may mention it: one that doesn't takes Mention Everyone in the
		// channel, which the save checks.
		roles: canEdit
			? [...guild.roles.cache.values()]
					.filter((r) => r.id !== guild.id)
					.sort(highestFirst)
					.map((r) => ({ id: r.id, name: r.name, mentionable: r.mentionable }))
			: [],
	};
}

// The text and announcement channels the admin can post in, as the notices
// channel's, with what the bot lacks in each.
function channelChoices(guild: LodestoneGuild, admin: object) {
	const choices: { id: string; name: string; botMissing: BotPermission[] | null }[] = [];
	for (const channel of guild.channels.cache.values()) {
		if (adminMayChoose(guild, admin, channel.id)) {
			choices.push({ id: channel.id, name: channel.name, botMissing: botMissingIn(guild, channel) });
		}
	}
	return choices.sort((a, b) => a.name.localeCompare(b.name));
}
