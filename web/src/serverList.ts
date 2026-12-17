import { askBot, isRecord, type BotAnswer } from './api.ts';
import { isServerPages, type ServerPages } from './serverNav.ts';

/** A server in the list: one where the viewer may open at least one page. */
export interface ServerListEntry {
	id: string;
	name: string;
	pages: ServerPages;
}

/** `GET /api/servers` (decision 0038): who is signed in, and their servers. */
export interface ServerList {
	user: { name: string };
	servers: ServerListEntry[];
}

function isEntry(value: unknown): value is ServerListEntry {
	return (
		isRecord(value) &&
		typeof value['id'] === 'string' &&
		typeof value['name'] === 'string' &&
		isServerPages(value['pages'])
	);
}

function isServerList(body: unknown): body is ServerList {
	if (!isRecord(body) || !isRecord(body['user']) || typeof body['user']['name'] !== 'string') return false;
	const servers = body['servers'];
	return Array.isArray(servers) && servers.every(isEntry);
}

/** The home page's data; `signed-out` is how it learns to offer Login. */
export function loadServerList(fetchFn: typeof fetch = fetch): Promise<BotAnswer<ServerList>> {
	return askBot(fetchFn, '/api/servers', { cache: 'no-store' }, isServerList);
}
