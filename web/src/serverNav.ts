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
	if (typeof name !== 'string' || typeof pages !== 'object' || pages === null) return false;
	return PAGE_KEYS.every((key) => typeof (pages as Record<string, unknown>)[key] === 'boolean');
}
