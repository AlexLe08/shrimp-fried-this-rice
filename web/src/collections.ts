/** A server's collection, as `GET /api/servers/<id>/collections` lists it. */
export interface CollectionSummary {
	id: number;
	name: string;
	items: number;
	members: number;
}

/** A member as the page's data has them: no user ID, for anyone (decision 0021). */
export interface PageMember {
	/** Null for one the bot can't name: "Unknown member", by their place (`memberLabel`). */
	name: string | null;
	/** Only for a viewer who may see usernames (decision 0021). */
	username?: string;
	/** Their ticks, a bitset in base64: bit `i` is `items[i]` (`decodeTicks`). */
	obtained: string;
}

export interface CollectionItem {
	id: number;
	name: string;
	category: string;
}

/** A collection as everyone who sees the same thing sees it (src/dashboard/collectionsApi.ts). */
export interface CollectionPage {
	collection: { id: number; name: string };
	categories: string[];
	items: CollectionItem[];
	/** Longest-standing first. */
	members: PageMember[];
}

/** `GET /api/servers/<id>/collections/<id>` and its stream's `page` events. */
export interface ViewerPage {
	/** The viewer's place in `page.members`; null until they join. */
	you: number | null;
	/** May edit other members' entries (decision 0024), from the bot's 30 s answer; each Save checks afresh. */
	canModerate: boolean;
	/** May edit the catalog (B8e, decision 0025), from the bot's 30 s answer; each change checks afresh. Absent from a bot before B8e. */
	canAdmin?: boolean;
	/** For a moderator only: when each member joined, in `page.members`' order, which a Save names them by. */
	joinedAt?: number[];
	page: CollectionPage;
}

export function collectionsUrl(guildId: string): string {
	return `/api/servers/${guildId}/collections`;
}

export function collectionUrl(guildId: string, collectionId: number): string {
	return `${collectionsUrl(guildId)}/${collectionId}`;
}

/** The page of a collection in `/app`, where the list links it. */
export function collectionPagePath(guildId: string, collectionId: number): string {
	return `/app/servers/${guildId}/collections/${collectionId}`;
}

/** Which of `count` items a member has: bit `i % 8` of byte `i / 8` (the bot's `encodeTicks`). */
export function decodeTicks(obtained: string, count: number): boolean[] {
	let bytes: string;
	try {
		bytes = atob(obtained);
	} catch {
		bytes = '';
	}
	return Array.from({ length: count }, (_, i) => ((bytes.charCodeAt(i >> 3) || 0) >> (i & 7)) % 2 === 1);
}

/**
 * How the page names a member: their name in the server, else "Unknown
 * member" numbered by their place among all the members, which stays put
 * when another becomes known.
 */
export function memberLabel(member: PageMember, index: number): string {
	return member.name ?? `Unknown member ${index + 1}`;
}

/**
 * Why a load or a save didn't work, from the bot's JSON answers:
 * - `signed-out`: 401, the session has ended.
 * - `not-found`: 404, a server or collection the viewer can't open, or Discord failing.
 * - `timed-out`: 403, the member is in timeout, as Discord refuses them `/collection add`.
 * - `not-joined`: 403, ticks from a member not in the collection (never joined, or taken out since).
 * - `too-many-requests`: 429, the dashboard's rate limits.
 * - `unreachable`: no answer from the bot (restarting, the tunnel down, or Cloudflare's page).
 * - `failed`: anything else.
 */
export type CollectionsProblem =
	'signed-out' | 'not-found' | 'timed-out' | 'not-joined' | 'too-many-requests' | 'unreachable' | 'failed';

export type Answer<T> = { ok: true; value: T } | { ok: false; problem: CollectionsProblem };

function problemOf(status: number, body: unknown): CollectionsProblem {
	if (status === 401) return 'signed-out';
	if (status === 404) return 'not-found';
	if (status === 429) return 'too-many-requests';
	const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
	if (status === 403 && (error === 'timed-out' || error === 'not-joined')) return error;
	return 'failed';
}

async function ask<T>(
	fetchFn: typeof fetch,
	url: string,
	init: RequestInit,
	valid: (body: unknown) => body is T,
): Promise<Answer<T>> {
	let response: Response;
	let body: unknown;
	try {
		response = await fetchFn(url, init);
		body = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (!response.ok) return { ok: false, problem: problemOf(response.status, body) };
	return valid(body) ? { ok: true, value: body } : { ok: false, problem: 'failed' };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function isCollectionList(body: unknown): body is { collections: CollectionSummary[] } {
	return (
		isObject(body) &&
		Array.isArray(body['collections']) &&
		body['collections'].every(
			(c: unknown) => isObject(c) && typeof c['id'] === 'number' && typeof c['name'] === 'string',
		)
	);
}

/** `GET /api/servers/<id>/collections`. */
export interface CollectionList {
	collections: CollectionSummary[];
	/** May create and edit collections (B8e, decision 0025), from the bot's 30 s answer; each change checks afresh. */
	canAdmin: boolean;
}

export async function loadCollections(guildId: string, fetchFn: typeof fetch = fetch): Promise<Answer<CollectionList>> {
	const answer = await ask(fetchFn, collectionsUrl(guildId), { cache: 'no-store' }, isCollectionList);
	if (!answer.ok) return answer;
	const { collections } = answer.value;
	// A bot from before B8e doesn't say: no admin's tools, then.
	const canAdmin = (answer.value as { canAdmin?: unknown }).canAdmin === true;
	return { ok: true, value: { collections, canAdmin } };
}

function isJoinResult(body: unknown): body is { joined: boolean } {
	return isObject(body) && typeof body['joined'] === 'boolean';
}

/**
 * The Join button: the member's rows only once they opt in (the owner's call,
 * 2026-12-06). The page learns of it from its stream, as every open page does.
 */
export function joinCollection(
	guildId: string,
	collectionId: number,
	fetchFn: typeof fetch = fetch,
): Promise<Answer<{ joined: boolean }>> {
	return ask(fetchFn, `${collectionUrl(guildId, collectionId)}/join`, { method: 'POST' }, isJoinResult);
}

/** A batch of the member's own ticks: what changed, not the whole column, so a stale page undoes nothing. */
export interface TickBatch {
	obtained: number[];
	missing: number[];
}

/** What the bot made of a batch. */
export interface TickResult {
	changed: number;
	/** Items deleted since the page loaded. */
	skipped: number;
}

function isTickResult(body: unknown): body is TickResult {
	return isObject(body) && typeof body['changed'] === 'number' && typeof body['skipped'] === 'number';
}

/**
 * Saves a batch. Always `keepalive`, so the browser finishes sending it if
 * the page is closed meanwhile, the batch sent as it hides included; such
 * requests' bodies are capped at 64 KB in all, far above a batch of a
 * 500-item collection's ids.
 */
export function sendTicks(
	guildId: string,
	collectionId: number,
	batch: TickBatch,
	fetchFn: typeof fetch = fetch,
): Promise<Answer<TickResult>> {
	return ask(
		fetchFn,
		`${collectionUrl(guildId, collectionId)}/entries`,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(batch),
			keepalive: true,
		},
		isTickResult,
	);
}
