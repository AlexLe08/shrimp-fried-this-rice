import type { Hono, MiddlewareHandler } from 'hono';
import { hashName, skinUrl } from '../minecraft/bridge/avatars.ts';
import { isPlayerName } from '../minecraft/bridge/shapes.ts';
import type { HelperHub } from '../minecraft/helperHub.ts';
import { queueLinkChanged } from '../minecraft/linkedPictures.ts';
import { LINK_CODE_TTL_MS, type LinkCodes } from '../minecraft/linking.ts';
import {
	deleteOwnLink,
	getBridge,
	getGuildBridges,
	getMemberLinks,
	getPlayerPictures,
	setLinkPicture,
	type LinkPicture,
	type MinecraftBridge,
} from '../minecraft/storage.ts';
import type { ServerRights } from './access.ts';
import type { Env } from './app.ts';
import { MINUTE_MS, setRetryAfter, type RateLimiter } from './rateLimit.ts';
import { fieldsOf, jsonBody, jsonLimit, notJson } from './requestBody.ts';
import type { RouteDeps } from './routeGuards.ts';

// A member's own Minecraft accounts (decision 0014): the member tier, any
// member reaching their own links and nobody else's. Registered by app.ts.

/** Where the generated pictures are served: the dashboard's own copies, as `/app`'s CSP allows images only from listed places. */
function generatedPicturePath(index: number): string {
	return `/pictures/generated/${index}.png`;
}

/**
 * What `default` shows for a linked player, as the helper's avatarFor would:
 * none for no picture or the helper's config's own choice.
 */
function serverPreview(picture: string | null, link: { uuid: string; name: string }): string | null {
	if (picture === null || picture === 'none') return null;
	if (picture === 'skin') return skinUrl(link.uuid);
	const index = picture === 'generated' ? hashName(link.name) : Number(picture.slice('generated:'.length));
	return generatedPicturePath(index);
}

/** The pictures a linked member may choose, in the order offered. */
const LINK_PICTURES: readonly LinkPicture[] = ['discord', 'skin', 'generated', 'default'];

const bridgeRef = (bridge: MinecraftBridge) => ({ id: bridge.id, serverName: bridge.server_name });

// My Minecraft accounts' writes: a bridge's id, a name of 16 letters and a picture's.
const accountsLimit = jsonLimit(1024);

/** What the routes use of createApp's (routeGuards.ts), and the Minecraft helpers' hub and link codes. */
export interface MinecraftAccountsRouteOptions extends RouteDeps {
	/** `requires('member')`: anyone in the server (decision 0014). */
	requireMember: MiddlewareHandler<Env>;
	/** The connected helpers, told of a link changed. */
	hub: HelperHub;
	linkCodes: LinkCodes;
	/** Link codes one account may ask for (createLinkCodeRequests). */
	codeRequests: RateLimiter;
}

export function registerMinecraftAccountsRoutes(app: Hono<Env>, options: MinecraftAccountsRouteOptions): void {
	const { requireMember, freshRights, notFound, hub, linkCodes, codeRequests } = options;

	// My Minecraft accounts (decision 0007): any member's own links on this
	// server's bridges, and codes to link more. Never anyone else's. Built field
	// by field (decision 0038): the bridge's keys stay out, and a link's UUID is
	// sent only inside its skin preview's address, which the page loads only once
	// the member asks (the owner's call, 2026-11-30). Previews are worked out
	// here, from the helper's own rules (avatars.ts), so the page and Discord agree.
	const accountsOf = (server: ServerRights, userId: string) => {
		const guildId = server.id;
		const guildBridges = new Map(getGuildBridges(guildId).map((bridge) => [bridge.id, bridge]));
		const pictures = new Map<string, ReturnType<typeof getPlayerPictures>>();
		const links = getMemberLinks(guildId, userId).map((link) => {
			const bridge = guildBridges.get(link.bridge_id);
			if (!pictures.has(link.bridge_id)) pictures.set(link.bridge_id, getPlayerPictures(link.bridge_id));
			const own = pictures.get(link.bridge_id)?.find((picture) => picture.name_key === link.name_key);
			const serverPicture = own?.picture ?? bridge?.default_picture ?? null;
			return {
				bridgeId: link.bridge_id,
				serverName: bridge?.server_name ?? '',
				name: link.name,
				linkedAt: link.linked_at,
				picture: link.picture,
				// What `default` gives this player: the bridge's picture for them,
				// else its default; null leaves it to the helper's config.
				serverPicture,
				previews: {
					skin: skinUrl(link.uuid),
					generated: generatedPicturePath(hashName(link.name)),
					server: serverPreview(serverPicture, link),
				},
			};
		});
		return {
			bridges: [...guildBridges.values()].map(bridgeRef),
			links,
			// The member's picture in this server, from the access check's own fetch of them.
			discordPicture: server.avatarUrl,
		};
	};
	// The bridge a request names, if it's this server's.
	const bridgeOf = (guildId: string, value: unknown) => {
		const bridge = typeof value === 'string' ? getBridge(value) : undefined;
		return bridge && bridge.guild_id === guildId ? bridge : undefined;
	};

	app.get('/api/servers/:guildId/minecraft/accounts', requireMember, (c) =>
		c.json(accountsOf(c.get('server'), c.get('session').user_id)),
	);

	// The code is in this answer alone, held in the page's memory (decision
	// 0038, item 7), so a reload can't show it again. No token: sending it
	// again only replaces the member's code for that name, and the per-member
	// limit (LinkCodes caps nothing itself) bounds how many.
	app.post('/api/servers/:guildId/minecraft/accounts/code', requireMember, accountsLimit, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		// A code changes what the bot will accept, so membership is asked afresh.
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const fields = fieldsOf(body);
		const bridge = bridgeOf(server.id, fields['bridge']);
		if (!bridge) return c.json({ error: 'bridge' }, 400);
		const name = typeof fields['name'] === 'string' ? fields['name'].trim() : '';
		if (!isPlayerName(name)) return c.json({ error: 'name' }, 400);
		const wait = codeRequests.take(userId);
		if (wait > 0) {
			setRetryAfter(c, wait);
			return c.json({ error: 'too-many-codes' }, 429);
		}
		return c.json({
			code: linkCodes.issue(bridge.id, name, userId),
			player: name,
			serverName: bridge.server_name,
			minutes: LINK_CODE_TTL_MS / MINUTE_MS,
		});
	});

	// Only the member's own link: someone else's to that name is left alone.
	// No token or confirmation, as unlinking twice finds nothing and they can
	// link again. A connected helper is told, as for a manager's. Answers the
	// page afresh.
	app.post('/api/servers/:guildId/minecraft/accounts/unlink', requireMember, accountsLimit, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const fields = fieldsOf(body);
		const bridge = bridgeOf(server.id, fields['bridge']);
		const name = fields['name'];
		if (bridge && typeof name === 'string' && deleteOwnLink(bridge.id, name, userId)) {
			queueLinkChanged(hub, bridge.id, name);
		}
		return c.json(accountsOf(fresh, userId));
	});

	// Only the member's own link. No token: saving twice changes nothing.
	// A connected helper is told, so it applies while they're on.
	app.post('/api/servers/:guildId/minecraft/accounts/picture', requireMember, accountsLimit, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const fields = fieldsOf(body);
		const picture = fields['picture'];
		const name = fields['name'];
		const bridge = bridgeOf(server.id, fields['bridge']);
		if (typeof picture !== 'string' || !LINK_PICTURES.includes(picture as LinkPicture)) {
			return c.json({ error: 'picture' }, 400);
		}
		if (!bridge || typeof name !== 'string' || !setLinkPicture(bridge.id, name, userId, picture as LinkPicture)) {
			return c.json({ error: 'link' }, 400);
		}
		queueLinkChanged(hub, bridge.id, name);
		return c.json(accountsOf(fresh, userId));
	});
}
