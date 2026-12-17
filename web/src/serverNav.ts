/** The server's pages the viewer may open: `GET /api/servers/<id>`, any member's. */
export interface ServerPages {
	settings: boolean;
	automations: boolean;
	reminders: boolean;
	minecraft: boolean;
	minecraftAccounts: boolean;
	/** The FFXIV page: its sections are the moderators' (decision 0030). */
	ffxiv: boolean;
	collections: boolean;
}

export interface ServerSummary {
	name: string;
	pages: ServerPages;
}

const PAGE_KEYS: (keyof ServerPages)[] = [
	'settings',
	'automations',
	'reminders',
	'minecraft',
	'minecraftAccounts',
	'ffxiv',
	'collections',
];

/**
 * Each of a server's pages, in the order the server list and the navigation
 * give them. The Minecraft servers' pages are still the bot's own (Hono), not /app's,
 * so they're plain links to the dashboard until each moves
 * (docs/plans/dashboard-pages-to-app.md).
 */
export const SERVER_PAGE_LINKS: readonly {
	page: keyof ServerPages;
	label: string;
	href: (guildId: string) => string;
}[] = [
	{ page: 'reminders', label: 'Reminders', href: (id) => `/app/servers/${id}/reminders` },
	{ page: 'minecraft', label: 'Minecraft servers', href: (id) => `/servers/${id}/minecraft` },
	{ page: 'settings', label: 'Settings', href: (id) => `/app/servers/${id}/settings` },
	{ page: 'automations', label: 'Automations', href: (id) => `/app/servers/${id}/automations` },
	{ page: 'minecraftAccounts', label: 'My Minecraft accounts', href: (id) => `/app/servers/${id}/minecraft/accounts` },
	{ page: 'ffxiv', label: 'FFXIV', href: (id) => `/app/servers/${id}/ffxiv` },
	{ page: 'collections', label: 'Collections', href: (id) => `/app/servers/${id}/collections` },
];

/** Whether an answer's `pages` names every page, each true or false. */
export function isServerPages(pages: unknown): pages is ServerPages {
	if (typeof pages !== 'object' || pages === null) return false;
	return PAGE_KEYS.every((key) => typeof (pages as Record<string, unknown>)[key] === 'boolean');
}

/**
 * The server's name and pages, or null if they can't be had. The page beside
 * the navigation asks the bot itself and says why, so a failure here only
 * leaves the navigation out.
 */
export async function loadServerSummary(guildId: string, fetchFn: typeof fetch = fetch): Promise<ServerSummary | null> {
	try {
		const response = await fetchFn(`/api/servers/${guildId}`, { cache: 'no-store' });
		if (!response.ok) return null;
		const body: unknown = await response.json();
		return isSummary(body) ? body : null;
	} catch {
		return null;
	}
}

function isSummary(body: unknown): body is ServerSummary {
	if (typeof body !== 'object' || body === null) return false;
	const { name, pages } = body as Record<string, unknown>;
	return typeof name === 'string' && isServerPages(pages);
}
