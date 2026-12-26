import type { Context, Hono } from 'hono';
import { LOOKUP_WAIT_MS, type MemberNames } from '../core/memberNames.ts';
import type { Usernames } from '../core/usernames.ts';
import { GENERATED_AVATARS } from '../minecraft/bridge/avatars.ts';
import {
	bridgeSettings,
	checkPictureChange,
	checkSettingsChange,
	hiddenPostsOf,
	readSettingsForm,
	type PictureField,
} from '../minecraft/bridgeSettings.ts';
import { MARK_PERMISSIONS, isUnknownEmoji } from '../minecraft/downMark.ts';
import { LEASE_MS, POLL_HOLD_MS, type HelperHub } from '../minecraft/helperHub.ts';
import { queueLinkChanged } from '../minecraft/linkedPictures.ts';
import { BOT_PERMISSIONS, type BotPermission } from '../minecraft/pairing.ts';
import {
	MAX_BRIDGES_PER_GUILD,
	MAX_DOWN_NOTICE_GAP_MINUTES,
	MAX_PICTURES_PER_BRIDGE,
	MIN_DOWN_NOTICE_GAP_MINUTES,
	deleteLink,
	downMarkSettingsOf,
	getBridge,
	getBridgeLinks,
	getGuildBridges,
	getPlayerPictures,
	setPlayerPicture,
	updateBridgeSettings,
	type MinecraftBridge,
} from '../minecraft/storage.ts';
import { getServerSettings } from '../settings/storage.ts';
import type { Env } from './app.ts';
import { fieldsOf, jsonBody, jsonLimit, notJson } from './requestBody.ts';
import type { RouteDeps } from './routeGuards.ts';

// A server's Minecraft bridges as its admins see them on /app (decision
// 0038): the list, each one's settings, its players' pictures and members'
// links. Registered by app.ts; pairing, regenerating and removing stay there
// for now (the plan's 2.6d).

// A bridge's settings: four short fields, the post switches and the down
// mark (an emoji is at most a few dozen bytes); far under 4 KiB.
const bridgeLimit = jsonLimit(4 * 1024);
// A player's picture, or a link to remove: a name of 16 letters and a picture's.
const playersLimit = jsonLimit(1024);

// The bridge in the path, if it's this server's: another server's is as
// unknown as one that doesn't exist, with the same 404.
export function bridgeIn(c: Context<Env>) {
	const bridge = getBridge(c.req.param('bridgeId') ?? '');
	return bridge && bridge.guild_id === c.get('server').id ? bridge : undefined;
}

/** What the routes use of createApp's (routeGuards.ts), the helpers' hub and the members' names. */
export interface MinecraftRouteOptions extends RouteDeps {
	/** The connected helpers: each one's state, and settings and links delivered to it. */
	hub: HelperHub;
	memberNames: MemberNames;
	/** Usernames of those who've left, asked of Discord by ID. */
	usernames: Usernames;
}

export function registerMinecraftRoutes(app: Hono<Env>, options: MinecraftRouteOptions): void {
	const { guildIn, requireAdmin, freshRights, notFound, hub, memberNames, usernames } = options;

	// A server's Minecraft bridges (decision 0038, P5), its admins' to see.
	// Built field by field: a bridge's row also holds its webhooks' URLs and
	// tokens and the keys derived from its pairing secret, none of which may
	// leave the bot here. Its id is in the links to its own pages already. The
	// state is as its helper last reported it, without when (no time beside it:
	// a join is a report too, so the last one isn't when the server went up).
	// An admin role the server no longer has makes nobody an admin, so it's left out.
	app.get('/api/servers/:guildId/minecraft', requireAdmin, (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		const channel = (id: string) => ({ id, name: guild?.channels.cache.get(id)?.name ?? null });
		return c.json({
			max: MAX_BRIDGES_PER_GUILD,
			adminRoles: getServerSettings(server.id).adminRoleIds.flatMap((id) => {
				const name = guild?.roles.cache.get(id)?.name;
				return name === undefined ? [] : [{ id, name }];
			}),
			bridges: getGuildBridges(server.id).map((bridge) => {
				const state = hub.stateOf(bridge.id);
				return {
					id: bridge.id,
					serverName: bridge.server_name,
					chat: channel(bridge.chat_channel_id),
					alerts: channel(bridge.alerts_channel_id),
					announced: bridge.announced_channel_id === bridge.chat_channel_id,
					state: state && { up: state.up, players: state.players, chat: state.chat ?? null },
				};
			}),
		});
	});

	// Bridges paired before pairing asked for Add Reactions may lack it
	// (decision 0015). Read from the cache; empty when it can't tell.
	const missingToMark = (bridge: MinecraftBridge): BotPermission[] => {
		if (bridge.down_reactions === 0) return [];
		const guild = guildIn(bridge.guild_id);
		const me = guild?.members.me;
		const ours = me ? guild.channels.cache.get(bridge.chat_channel_id)?.permissionsFor?.(me) : null;
		return ours ? MARK_PERMISSIONS.filter((name) => !ours.has(BOT_PERMISSIONS[name])) : [];
	};

	// A bridge's settings for `/app` (decision 0038, P7), built field by field:
	// the row also holds its webhooks' URLs and tokens and the keys derived from
	// its pairing secret, none of which may leave the bot here.
	const bridgeSettingsOf = (bridge: MinecraftBridge) => {
		const down = downMarkSettingsOf(bridge);
		return {
			id: bridge.id,
			settings: {
				serverName: bridge.server_name,
				prefix: bridge.prefix,
				colour: bridge.colour,
				// '' leaves it to the helper's config, as the select offers it.
				defaultPicture: bridge.default_picture ?? '',
				hiddenPosts: hiddenPostsOf(bridge),
				down: {
					reactions: down.reactions,
					notice: down.notice,
					noticeGapMinutes: down.noticeGapMinutes,
					emoji: down.emoji,
				},
			},
			gapMinutes: { min: MIN_DOWN_NOTICE_GAP_MINUTES, max: MAX_DOWN_NOTICE_GAP_MINUTES },
			missingToMark: missingToMark(bridge),
			markEmojiUnknown: bridge.down_reactions === 1 && isUnknownEmoji(bridge.down_emoji),
		};
	};

	// A bridge's players' pictures and members' links for `/app` (decision
	// 0038, P8), built field by field. A link names its member as the
	// collections page does (core/memberNames.ts), the cache alone being near
	// empty after a restart, with their username, as only admins see this
	// (decision 0029); no user ID, which the site never carries (decision
	// 0021). The database is read before the wait for names: shutdown closes
	// it after the dashboard's last answer.
	const playersOf = async (bridge: MinecraftBridge) => {
		const pictures = getPlayerPictures(bridge.id).map(({ name, picture }) => ({ name, picture }));
		const links = getBridgeLinks(bridge.id);
		const guild = guildIn(bridge.guild_id);
		const started = performance.now();
		const memberOf = guild
			? await memberNames.lookup(
					guild,
					links.map((link) => link.user_id),
				)
			: () => undefined;
		// Only those Discord said have left are asked about by ID (Get User), as
		// on the collections page (decision 0021): with no user ID shown, a
		// username is what tells an admin who they were. One wait for both, so
		// the answer stays within the dashboard's 2 s grace at shutdown.
		const left = links.map((link) => link.user_id).filter((userId) => memberOf(userId) === null);
		const usernameOf =
			left.length > 0 ? await usernames.lookup(left, LOOKUP_WAIT_MS - (performance.now() - started)) : () => undefined;
		return {
			id: bridge.id,
			serverName: bridge.server_name,
			pictures,
			maxPictures: MAX_PICTURES_PER_BRIDGE,
			generatedPictures: GENERATED_AVATARS,
			links: links.map((link) => {
				const member = memberOf(link.user_id);
				return {
					name: link.name,
					// `left` once Discord said they aren't in the server, with their
					// username once it's known; null while it hasn't named them yet.
					member: member
						? { displayName: member.displayName, username: member.user.username }
						: member === null
							? { left: true as const, username: usernameOf(link.user_id) ?? null }
							: null,
					linkedAt: link.linked_at,
				};
			}),
		};
	};
	// A connected helper applies them now, not at its next connect, which may
	// be days away; one not connected gets them when it connects. Held as long
	// as a session can live without polling (a helper backing off keeps its
	// session), not chat's 30 s: missed, they'd wait for the next connect.
	// Each is complete, and the helper keeps only the last.
	const queueSettings = (bridge: MinecraftBridge) => {
		if (!hub.deliver(bridge.id, bridgeSettings(bridge), LEASE_MS + POLL_HOLD_MS)) {
			console.error(`Dashboard: bridge ${bridge.id}'s settings were saved but not queued: too many messages waiting.`);
		}
	};

	app.get('/api/servers/:guildId/minecraft/bridges/:bridgeId', requireAdmin, (c) => {
		const bridge = bridgeIn(c);
		return bridge ? c.json(bridgeSettingsOf(bridge)) : notFound(c);
	});

	// No one-time token: saving the same settings twice changes nothing, and
	// the answer holds nothing secret. readSettingsForm types the body, so a
	// field missing is refused as an empty one is.
	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/settings', requireAdmin, bridgeLimit, async (c) => {
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		// Looked up after that await, as it may have been removed meanwhile.
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const checked = checkSettingsChange(readSettingsForm(fieldsOf(body)));
		if (!checked.ok) return c.json({ error: 'refused', refused: checked.refused }, 400);
		const updated = updateBridgeSettings(bridge.id, checked.change);
		if (!updated) return notFound(c);
		queueSettings(updated);
		return c.json(bridgeSettingsOf(updated));
	});

	app.get('/api/servers/:guildId/minecraft/bridges/:bridgeId/players', requireAdmin, async (c) => {
		const bridge = bridgeIn(c);
		return bridge ? c.json(await playersOf(bridge)) : notFound(c);
	});

	// One player's picture, set or removed (an empty picture). No token, as
	// for the settings: sending it twice changes nothing. Answers the players
	// afresh, or every field refused.
	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/pictures', requireAdmin, playersLimit, async (c) => {
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		// Looked up after the last await: a bridge removed meanwhile would get
		// a picture row no remove deletes, and settings saved meanwhile would be
		// overwritten on the helper by the older ones queued here.
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const { name, picture } = fieldsOf(body);
		// A picture left out is refused rather than read as empty, which would remove it.
		const checked = checkPictureChange({
			name: typeof name === 'string' ? name : '',
			picture: typeof picture === 'string' ? picture : '',
		});
		const refused: PictureField[] = checked.ok ? [] : [...checked.refused];
		if (typeof picture !== 'string' && !refused.includes('picture')) refused.push('picture');
		if (!checked.ok || refused.length > 0) return c.json({ error: 'refused', refused }, 400);
		if (!setPlayerPicture(bridge.id, checked.change.name, checked.change.picture)) {
			return c.json({ error: 'refused', refused: ['limit'] }, 400);
		}
		queueSettings(bridge);
		return c.json(await playersOf(bridge));
	});

	// Any member's link, by the player's name: the plan's A8 lets a bridge's
	// managers remove any, not only their own. No token or confirmation:
	// removing twice finds nothing, and the player can link again. A connected
	// helper is told, so the player's chat stops showing the member's picture.
	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/links/remove', requireAdmin, playersLimit, async (c) => {
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const { name } = fieldsOf(body);
		if (typeof name === 'string' && deleteLink(bridge.id, name)) queueLinkChanged(hub, bridge.id, name);
		return c.json(await playersOf(bridge));
	});
}
