/** What the bot's /health says, or that it didn't answer. */
export type BotHealth = { reachable: true; version: string | null } | { reachable: false };

/** The commit the bot runs, from /health (BOT_VERSION_HEADER in src/dashboard/app.ts). */
const VERSION_HEADER = 'Bot-Version';

/**
 * Asks the bot whether it's up. Any failure (the bot restarting, the VM or
 * the tunnel down, an error page from Cloudflare) is "not reachable": the
 * site is served by Cloudflare and stays up when the bot isn't (decision 0019).
 */
export async function checkBot(fetchFn: typeof fetch = fetch): Promise<BotHealth> {
	try {
		const response = await fetchFn('/health', { cache: 'no-store' });
		if (!response.ok || (await response.text()).trim() !== 'ok') return { reachable: false };
		return { reachable: true, version: response.headers.get(VERSION_HEADER) || null };
	} catch {
		return { reachable: false };
	}
}
