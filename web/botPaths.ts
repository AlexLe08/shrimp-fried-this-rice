// Every path the bot serves, as Vite's proxy keys: a key starting with ^ is a
// regular expression, any other a prefix. In production Cloudflare sends
// everything but /app to the bot; locally Vite does the same with these, so
// sign-in, the bot's pages and the helpers' routes work through Vite as they
// do there, which the development hostname needs (decision 0038). A test
// (test/dashboard/botPaths.test.ts) fails if a route of the bot's is missing.
export const BOT_PATHS = [
	'/health',
	'/api',
	'/login',
	'/auth/',
	'/logout',
	'/minecraft/',
	'/pictures/generated/',
	// The bot's pages until each moves to /app (docs/plans/dashboard-pages-to-app.md).
	'/servers',
	// The bare address alone, with or without a query: a prefix would catch
	// /app too. Vite tests keys against the URL with its query.
	'^/(\\?|$)',
] as const;
