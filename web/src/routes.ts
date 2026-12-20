import { BRIDGE_ID } from './minecraftServers.ts';

/** The app's pages, by path. Cloudflare serves index.html for every path under /app (wrangler.jsonc). */
export type Route =
	| { page: 'home' }
	| { page: 'reminders'; guildId: string }
	| { page: 'minecraft'; guildId: string }
	| { page: 'minecraftAccounts'; guildId: string }
	| { page: 'pairing'; guildId: string }
	| { page: 'bridge'; guildId: string; bridgeId: string }
	| { page: 'regenerate'; guildId: string; bridgeId: string }
	| { page: 'removeBridge'; guildId: string; bridgeId: string }
	| { page: 'settings'; guildId: string }
	| { page: 'automations'; guildId: string }
	| { page: 'ffxiv'; guildId: string }
	| { page: 'collections'; guildId: string }
	| { page: 'collection'; guildId: string; collectionId: number }
	| { page: 'catalog'; guildId: string; collectionId: number }
	| { page: 'not-found' };

/**
 * The home page: the server list, or Login (decision 0038). With the slash,
 * which `vite preview` needs and Cloudflare's Worker serves too.
 */
export const HOME_PATH = '/app/';

// A Discord ID: digits only, so it can go into an /api/ path as it is.
const SNOWFLAKE = /^\d{17,20}$/;
// As the bot reads one (collectionIdOf in src/dashboard/app.ts): bounded, so it stays a precise number.
const COLLECTION_ID = /^\d{1,15}$/;

/**
 * Which page a path is. Matched by hand rather than with a router library:
 * a runtime dependency is the owner's call, and a handful of paths don't need one.
 */
export function routeOf(pathname: string): Route {
	const parts = pathname.split('/').filter((part) => part !== '');
	if (parts[0] !== 'app') return { page: 'not-found' };
	const [, ...rest] = parts;
	if (rest.length === 0) return { page: 'home' };
	const [servers, guildId, page, collectionId, sub] = rest;
	if (servers !== 'servers' || guildId === undefined || !SNOWFLAKE.test(guildId)) return { page: 'not-found' };
	// Who sees usernames had a page of its own before decision 0029: a link kept from then opens the collections.
	if (rest.length === 3 && page === 'collection-settings') return { page: 'collections', guildId };
	if (rest.length === 3 && page === 'collections') return { page: 'collections', guildId };
	if (rest.length === 3 && page === 'reminders') return { page: 'reminders', guildId };
	if (rest.length === 3 && page === 'minecraft') return { page: 'minecraft', guildId };
	if (rest.length === 4 && page === 'minecraft' && rest[3] === 'accounts') {
		return { page: 'minecraftAccounts', guildId };
	}
	if (rest.length === 4 && page === 'minecraft' && rest[3] === 'new') return { page: 'pairing', guildId };
	if (page === 'minecraft' && rest[3] === 'bridges' && BRIDGE_ID.test(rest[4] ?? '')) {
		const bridgeId = rest[4] as string;
		if (rest.length === 5) return { page: 'bridge', guildId, bridgeId };
		if (rest.length === 6 && rest[5] === 'regenerate') return { page: 'regenerate', guildId, bridgeId };
		if (rest.length === 6 && rest[5] === 'remove') return { page: 'removeBridge', guildId, bridgeId };
	}
	if (rest.length === 3 && page === 'settings') return { page: 'settings', guildId };
	if (rest.length === 3 && page === 'automations') return { page: 'automations', guildId };
	if (rest.length === 3 && page === 'ffxiv') return { page: 'ffxiv', guildId };
	if (rest.length === 4 && page === 'collections' && collectionId !== undefined && COLLECTION_ID.test(collectionId)) {
		return { page: 'collection', guildId, collectionId: Number(collectionId) };
	}
	if (
		rest.length === 5 &&
		page === 'collections' &&
		sub === 'catalog' &&
		collectionId !== undefined &&
		COLLECTION_ID.test(collectionId)
	) {
		return { page: 'catalog', guildId, collectionId: Number(collectionId) };
	}
	return { page: 'not-found' };
}
