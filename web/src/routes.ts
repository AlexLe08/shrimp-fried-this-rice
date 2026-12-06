/** The app's pages, by path. Cloudflare serves index.html for every path under /app (wrangler.jsonc). */
export type Route = { page: 'home' } | { page: 'collection-settings'; guildId: string } | { page: 'not-found' };

// A Discord ID: digits only, so it can go into an /api/ path as it is.
const SNOWFLAKE = /^\d{17,20}$/;

/**
 * Which page a path is. Matched by hand rather than with a router library:
 * a runtime dependency is the owner's call, and a handful of paths don't need one.
 */
export function routeOf(pathname: string): Route {
	const parts = pathname.split('/').filter((part) => part !== '');
	if (parts[0] !== 'app') return { page: 'not-found' };
	const [, ...rest] = parts;
	if (rest.length === 0) return { page: 'home' };
	const [servers, guildId, page] = rest;
	if (
		rest.length === 3 &&
		servers === 'servers' &&
		guildId !== undefined &&
		SNOWFLAKE.test(guildId) &&
		page === 'collection-settings'
	) {
		return { page: 'collection-settings', guildId };
	}
	return { page: 'not-found' };
}
