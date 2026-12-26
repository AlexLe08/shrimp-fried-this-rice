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
import type { BridgePairing } from '../minecraft/dashboardPairing.ts';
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
import type { AuthConfig } from './auth.ts';
import type { FormTokens } from './formTokens.ts';
import { fieldsOf, jsonBody, jsonLimit, notJson } from './requestBody.ts';
import type { RouteDeps } from './routeGuards.ts';

// A server's Minecraft bridges as its admins see them on /app (decision
// 0038): the list, pairing one, each one's settings, its players' pictures
// and members' links, regenerating its config and removing it. Registered by
// app.ts.

// A bridge's settings: four short fields, the post switches and the down
// mark (an emoji is at most a few dozen bytes); far under 4 KiB.
const bridgeLimit = jsonLimit(4 * 1024);
// Pairing: a token, two channel ids and a name of at most 80 characters.
// Regenerating a config takes the token alone, and removing a bridge nothing.
const pairingLimit = jsonLimit(2048);
// A player's picture, or a link to remove: a name of 16 letters and a picture's.
const playersLimit = jsonLimit(1024);

// The bridge in the path, if it's this server's: another server's is as
// unknown as one that doesn't exist, with the same 404.
function bridgeIn(c: Context<Env>) {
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
	/** One-time tokens, so a second send of a form can't pair or regenerate twice. */
	formTokens: FormTokens;
	/** Pairing, regenerating and removing; absent, they answer 503. */
	pairing?: BridgePairing;
	/** The dashboard's login, whose origin a new config names; absent, pairing and regenerating answer 503. */
	auth?: AuthConfig;
}

export function registerMinecraftRoutes(app: Hono<Env>, options: MinecraftRouteOptions): void {
	const { guildIn, requireAdmin, asksDiscord, freshRights, notFound, hub, memberNames, usernames, formTokens, auth } =
		options;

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

	const atLimit = (guildId: string) => getGuildBridges(guildId).length >= MAX_BRIDGES_PER_GUILD;
	const pairForm = (guildId: string, userId: string) => `pair:${guildId}:${userId}`;

	// Pairing a Minecraft server from /app (decision 0038, P6). The secret is
	// only in the POST's answer, so the GET issues a one-time token the POST
	// uses up before anything changes (item 7): a second send of the same
	// form, a double click or a retry after a lost answer, can't pair twice.
	// The channels offered are asked of Discord, not the access cache, so the
	// form offers exactly those pairing would accept from the member now.
	const pairingForm = async (guildId: string, userId: string) => {
		const choices = await options.pairing?.channelChoices(guildId, userId);
		return choices ? { token: formTokens.issue(pairForm(guildId, userId)), choices } : null;
	};

	app.get('/api/servers/:guildId/minecraft/new', requireAdmin, asksDiscord, async (c) => {
		const server = c.get('server');
		if (!options.pairing) return c.json({ error: 'pairing-off' }, 503);
		if (atLimit(server.id)) return c.json({ error: 'bridge-limit', max: MAX_BRIDGES_PER_GUILD }, 409);
		const form = await pairingForm(server.id, c.get('session').user_id);
		return form ? c.json(form) : notFound(c);
	});

	app.post('/api/servers/:guildId/minecraft/new', requireAdmin, pairingLimit, async (c) => {
		const server = c.get('server');
		const pairing = options.pairing;
		if (!pairing || !auth) return c.json({ error: 'pairing-off' }, 503);
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fields = fieldsOf(body);
		const text = (name: string) => {
			const value = fields[name];
			return typeof value === 'string' ? value.trim() : '';
		};
		// Used up before anything else, synchronously, so a second send of the
		// same token can't pair a second bridge.
		if (!formTokens.take(text('token'), pairForm(server.id, userId))) return c.json({ error: 'sent' }, 409);

		// A refusal comes with a new token and the member's channels afresh.
		// It names a channel by id alone, for the page to name from those
		// choices: pairing refuses some channels before checking the member
		// can see them, so the bot's cache could name one they can't.
		const again = async (refusal: Record<string, unknown>, status: 400 | 502) => {
			const form = await pairingForm(server.id, userId);
			return form ? c.json({ ...refusal, ...form }, status) : notFound(c);
		};
		const chat = text('chat');
		const alerts = text('alerts');
		if (!chat || !alerts) return again({ error: 'no-channel' }, 400);

		const answer = await pairing.pair({
			guildId: server.id,
			userId,
			chatChannelId: chat,
			alertsChannelId: alerts,
			serverName: text('serverName'),
			dashboardUrl: auth.origin,
		});
		// Every bot answer is `no-store`, this one with the secret included.
		if (answer.ok) return c.json({ serverName: answer.bridge.server_name, config: answer.config });
		// Checked fresh, they may no longer: the same 404 as the guard's.
		if (answer.reason === 'not-allowed') return notFound(c);
		if (answer.reason === 'bridge-limit') return c.json({ error: 'bridge-limit', max: answer.max }, 409);
		switch (answer.reason) {
			case 'bad-name':
				return again({ error: 'bad-name' }, 400);
			case 'unusable-channel':
			case 'member-cant-manage-channel':
				return again({ error: answer.reason, channelId: answer.channelId }, 400);
			case 'bot-missing-permissions':
				return again({ error: answer.reason, channelId: answer.channelId, missing: answer.missing }, 400);
			case 'webhook-limit':
				return again({ error: answer.reason, channelId: answer.channelId, scope: answer.scope }, 400);
			// Only regenerating gives the others; pairing never should.
			default:
				return again({ error: 'error' }, 502);
		}
	});

	const channelNameIn = (guildId: string) => (id: string) => guildIn(guildId)?.channels.cache.get(id)?.name ?? null;
	// An old webhook Discord wouldn't delete still posts for anyone with the
	// old config, so it's named for the admin to delete by hand.
	const undeletedIn = (guildId: string, webhooks: { channelId: string; webhookId: string }[]) =>
		webhooks.map(({ channelId, webhookId }) => ({
			channel: { id: channelId, name: channelNameIn(guildId)(channelId) },
			webhookId,
		}));
	const regenerateForm = (guildId: string, userId: string, bridgeId: string) =>
		`regenerate:${guildId}:${userId}:${bridgeId}`;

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

	// Regenerating a bridge's config from /app (decision 0038, P9). As with
	// pairing, the new secret is only in the POST's answer, so the GET issues a
	// one-time token the POST uses up before anything changes (item 7): a
	// second send would revoke the config the first one showed.
	app.get('/api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate', requireAdmin, (c) => {
		// As its POST: the new config names the dashboard's public origin.
		if (!options.pairing || !auth) return c.json({ error: 'pairing-off' }, 503);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const token = formTokens.issue(regenerateForm(c.get('server').id, c.get('session').user_id, bridge.id));
		return c.json({ serverName: bridge.server_name, token });
	});

	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate', requireAdmin, pairingLimit, async (c) => {
		const server = c.get('server');
		const pairing = options.pairing;
		if (!pairing || !auth) return c.json({ error: 'pairing-off' }, 503);
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const userId = c.get('session').user_id;
		const { token } = fieldsOf(body);
		// Used up before anything else, synchronously, so a second send of the
		// same token can't regenerate twice.
		if (!formTokens.take(typeof token === 'string' ? token : '', regenerateForm(server.id, userId, bridge.id))) {
			return c.json({ error: 'sent' }, 409);
		}

		const answer = await pairing.regenerate({
			guildId: server.id,
			userId,
			bridgeId: bridge.id,
			dashboardUrl: auth.origin,
		});
		if (answer.ok) {
			// Its helper's poll held with the old keys would still get chat.
			hub.end(bridge.id);
			// Every bot answer is `no-store`, this one with the secret included.
			return c.json({
				serverName: answer.bridge.server_name,
				config: answer.config,
				undeleted: undeletedIn(server.id, answer.undeletedWebhooks),
			});
		}
		// Checked fresh, they may no longer, or it was removed meanwhile.
		if (answer.reason === 'not-allowed' || answer.reason === 'unknown-bridge') return notFound(c);
		// A refusal comes with a new token, to try again. Its channel is one of
		// the bridge's own, named from the bot's cache as its Minecraft list
		// names them: unlike pairing's, the admin didn't pick it.
		const again = formTokens.issue(regenerateForm(server.id, userId, bridge.id));
		const channel = (id: string) => ({ id, name: channelNameIn(server.id)(id) });
		switch (answer.reason) {
			case 'unusable-channel':
			case 'member-cant-manage-channel':
				return c.json({ error: answer.reason, channel: channel(answer.channelId), token: again }, 400);
			case 'bot-missing-permissions':
				return c.json(
					{ error: answer.reason, channel: channel(answer.channelId), missing: answer.missing, token: again },
					400,
				);
			case 'webhook-limit':
				return c.json(
					{ error: answer.reason, channel: channel(answer.channelId), scope: answer.scope, token: again },
					400,
				);
			case 'bridge-changed':
				return c.json({ error: answer.reason, token: again }, 400);
			// Only pairing gives the others; regenerating never should.
			default:
				return c.json({ error: 'error', token: again }, 502);
		}
	});

	// No one-time token: nothing in the answer is secret, and removing twice
	// finds nothing the second time. A JSON body, though it carries nothing, as
	// /api's other writes take: a page elsewhere can't send one unasked.
	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/remove', requireAdmin, pairingLimit, async (c) => {
		const server = c.get('server');
		if (!options.pairing) return c.json({ error: 'pairing-off' }, 503);
		if ((await jsonBody(c)) === undefined) return notJson(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const answer = await options.pairing.remove({
			guildId: server.id,
			userId: c.get('session').user_id,
			bridgeId: bridge.id,
		});
		if (answer.ok) {
			hub.end(bridge.id);
			return c.json({
				serverName: answer.bridge.server_name,
				undeleted: undeletedIn(server.id, answer.undeletedWebhooks),
			});
		}
		if (answer.reason === 'error') return c.json({ error: 'error' }, 502);
		return notFound(c);
	});
}
