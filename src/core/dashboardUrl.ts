/**
 * The dashboard's public origin from `DASHBOARD_URL`, or null if it's unset or
 * not one: an https origin with no path, or plain http on this machine only,
 * which would otherwise send the session cookie unencrypted. Login
 * (dashboard/auth.ts) and commands linking a page read it the same way.
 */
export function dashboardOrigin(url: string | undefined): string | null {
	if (!url) return null;
	const parsed = URL.parse(url);
	const local = parsed?.hostname === '127.0.0.1' || parsed?.hostname === 'localhost';
	if (
		!parsed ||
		parsed.origin !== url.replace(/\/$/, '') ||
		!(parsed.protocol === 'https:' || (local && parsed.protocol === 'http:'))
	) {
		return null;
	}
	return parsed.origin;
}

/**
 * A dashboard page as a Discord link, `[text](<url>)` (the angle brackets keep
 * Discord from previewing it), or the text alone where the bot has no
 * dashboard (a dev bot, a self-host), so a hint still names the page.
 */
export function dashboardLink(text: string, path: string, env: NodeJS.ProcessEnv = process.env): string {
	const origin = dashboardOrigin(env['DASHBOARD_URL']);
	return origin ? `[${text}](<${origin}${path}>)` : text;
}
