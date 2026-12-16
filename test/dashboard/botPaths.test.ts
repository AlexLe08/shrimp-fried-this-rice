import { describe, expect, it } from 'vitest';
import { BOT_PATHS } from '../../web/botPaths.ts';
import { ROUTE_ACCESS } from '../../src/dashboard/app.ts';

// Vite's proxy rule: a key starting with ^ is a regular expression, any other
// a prefix of the URL.
const proxied = (url: string) =>
	BOT_PATHS.some((key) => (key.startsWith('^') ? new RegExp(key).test(url) : url.startsWith(key)));

// The development hostname reaches the bot only through Vite's proxy (decision
// 0038), so a route left off the list works in production and not there.
describe("Vite's proxy list (web/botPaths.ts)", () => {
	it('passes every route the bot serves on to it', () => {
		const paths = Object.keys(ROUTE_ACCESS).map((route) => route.split(' ')[1] ?? '');

		expect(paths.filter((path) => !proxied(path.replaceAll(':', 'x')))).toEqual([]);
	});

	it('passes the bare address on with or without a query', () => {
		for (const url of ['/', '/?utm_source=discord']) expect(proxied(url)).toBe(true);
	});

	// /app is the site's, which Vite serves itself, as Cloudflare does.
	it('keeps /app and its pages for the site', () => {
		for (const url of ['/app', '/app/', '/app/servers/1', '/app/assets/index.js']) expect(proxied(url)).toBe(false);
	});
});
