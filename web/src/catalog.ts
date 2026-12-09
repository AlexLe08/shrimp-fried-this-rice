import { collectionsUrl, collectionUrl, type CollectionItem } from './collections.ts';

// The catalog's actions for a server's admins (B8e, decision 0025), as
// /collectionadmin's catalog subcommands: none pings anyone, so each applies
// at once, a delete after a confirmation.

/** As the bot's `MAX_COLLECTION_NAME_LENGTH`, so the form stops where the bot would refuse. */
export const MAX_COLLECTION_NAME_LENGTH = 50;
/** As the bot's `MAX_ITEM_NAME_LENGTH`, `MAX_CATEGORY_LENGTH` and `MAX_ITEMS_PER_COLLECTION`. */
export const MAX_ITEM_NAME_LENGTH = 80;
export const MAX_CATEGORY_LENGTH = 50;
export const MAX_ITEMS_PER_COLLECTION = 500;

/** An item as the catalog has it: with how many members have it, which goes when it's removed (B8f). */
export interface CatalogItem extends CollectionItem {
	obtained: number;
}

/** `GET …/collections/<id>/catalog`: the items without anyone's entries. */
export interface Catalog {
	collection: { id: number; name: string };
	/** In the items' order. */
	categories: string[];
	/** In the collection's order. */
	items: CatalogItem[];
	/** How many members, for the delete's confirmation. */
	members: number;
}

/** The Catalog page of a collection in `/app`, which its page links for an admin. */
export function catalogPagePath(guildId: string, collectionId: number): string {
	return `/app/servers/${guildId}/collections/${collectionId}/catalog`;
}

/**
 * Why a load or a change didn't work, nothing changed: the bot's error codes
 * (the catalog's routes in the README's Design notes), and those of any request.
 */
export type CatalogProblem =
	| 'signed-out'
	| 'not-found'
	| 'too-many-requests'
	| 'timed-out'
	| 'not-admin'
	| 'invalid'
	| 'duplicate'
	| 'limit'
	| 'too-large'
	| 'not-utf8'
	| 'unreachable'
	| 'failed';

const NAMED_ERRORS = new Set<string>([
	'timed-out',
	'not-admin',
	'invalid',
	'duplicate',
	'limit',
	'too-large',
	'not-utf8',
]);

export type CatalogAnswer<T> = { ok: true; value: T } | { ok: false; problem: CatalogProblem };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

async function ask<T>(
	fetchFn: typeof fetch,
	url: string,
	init: RequestInit,
	isResult: (body: unknown) => body is T,
): Promise<CatalogAnswer<T>> {
	let response: Response;
	let answer: unknown;
	try {
		response = await fetchFn(url, init);
		answer = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) return isResult(answer) ? { ok: true, value: answer } : { ok: false, problem: 'failed' };
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	const error = isObject(answer) ? answer['error'] : undefined;
	return {
		ok: false,
		problem: typeof error === 'string' && NAMED_ERRORS.has(error) ? (error as CatalogProblem) : 'failed',
	};
}

const post = (body?: object): RequestInit => ({
	method: 'POST',
	...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
});

function isCatalog(body: unknown): body is Catalog {
	if (!isObject(body) || !isObject(body['collection'])) return false;
	const { collection, categories, items, members } = body;
	return (
		typeof collection['id'] === 'number' &&
		typeof collection['name'] === 'string' &&
		Array.isArray(categories) &&
		categories.every((category) => typeof category === 'string') &&
		Array.isArray(items) &&
		items.every(
			(item: unknown) =>
				isObject(item) &&
				typeof item['id'] === 'number' &&
				typeof item['name'] === 'string' &&
				typeof item['category'] === 'string' &&
				typeof item['obtained'] === 'number',
		) &&
		typeof members === 'number'
	);
}

export function loadCatalog(
	guildId: string,
	collectionId: number,
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<Catalog>> {
	return ask(fetchFn, `${collectionUrl(guildId, collectionId)}/catalog`, { cache: 'no-store' }, isCatalog);
}

function isCreated(body: unknown): body is { id: number; name: string } {
	return isObject(body) && typeof body['id'] === 'number' && typeof body['name'] === 'string';
}

export function createCollection(
	guildId: string,
	name: string,
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<{ id: number; name: string }>> {
	return ask(fetchFn, collectionsUrl(guildId), post({ name }), isCreated);
}

function isRenamed(body: unknown): body is { name: string } {
	return isObject(body) && typeof body['name'] === 'string';
}

export function renameCollection(
	guildId: string,
	collectionId: number,
	name: string,
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<{ name: string }>> {
	return ask(fetchFn, `${collectionUrl(guildId, collectionId)}/rename`, post({ name }), isRenamed);
}

function isDeleted(body: unknown): body is { deleted: boolean } {
	return isObject(body) && typeof body['deleted'] === 'boolean';
}

/** `deleted` is false if it had gone already: another admin may have deleted it meanwhile. */
export function deleteCollection(
	guildId: string,
	collectionId: number,
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<{ deleted: boolean }>> {
	return ask(fetchFn, `${collectionUrl(guildId, collectionId)}/delete`, post(), isDeleted);
}

function isItem(body: unknown): body is CollectionItem {
	return (
		isObject(body) &&
		typeof body['id'] === 'number' &&
		typeof body['name'] === 'string' &&
		typeof body['category'] === 'string'
	);
}

/** Adds an item; an empty category is Other, and one matching an existing category whatever its case joins it. */
export function addItem(
	guildId: string,
	collectionId: number,
	item: { name: string; category: string },
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<CollectionItem>> {
	return ask(fetchFn, `${collectionUrl(guildId, collectionId)}/items`, post(item), isItem);
}

/** Renames or moves an item, keeping everyone's entries: only what changed is sent. */
export function editItem(
	guildId: string,
	collectionId: number,
	edit: { item: number; name?: string; category?: string },
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<CollectionItem>> {
	return ask(fetchFn, `${collectionUrl(guildId, collectionId)}/items/edit`, post(edit), isItem);
}

function isRemoved(body: unknown): body is { removed: number } {
	return isObject(body) && typeof body['removed'] === 'number';
}

/** Removes several items with everyone's entries; `removed` leaves out those gone meanwhile. */
export function removeItems(
	guildId: string,
	collectionId: number,
	items: number[],
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<{ removed: number }>> {
	return ask(fetchFn, `${collectionUrl(guildId, collectionId)}/items/remove`, post({ items }), isRemoved);
}

/** A refused change to an item in words, `name` being the item's name asked for. */
export function itemProblemText(problem: CatalogProblem, name = ''): string {
	switch (problem) {
		case 'invalid':
			return `An item's name needs 1 to ${MAX_ITEM_NAME_LENGTH} characters, and its category at most ${MAX_CATEGORY_LENGTH}.`;
		case 'duplicate':
			return `This collection already has an item named “${name.trim()}”.`;
		case 'limit':
			return `This collection has ${MAX_ITEMS_PER_COLLECTION} items, the most it can hold.`;
		case 'not-found':
			return 'That item, or the collection, was removed meanwhile, so nothing changed.';
		default:
			return catalogProblemText(problem);
	}
}

/** As the bot's `MAX_IMPORT_BYTES`: checked before sending, so a large file isn't uploaded only to be refused. */
export const MAX_IMPORT_BYTES = 256 * 1024;

/** What an import did (B8g), as `/collectionadmin item import` tells it. */
export interface ImportResult {
	added: number;
	/** Already in the collection, or repeated in the file. */
	duplicates: number;
	/** Left out as the collection was full. */
	overLimit: number;
	/** Rows left out for an empty or too long name or category, or a third column. */
	invalid: number;
	/** The first 100 of those rows' lines. */
	invalidLines: number[];
}

function isImportResult(body: unknown): body is ImportResult {
	return (
		isObject(body) &&
		['added', 'duplicates', 'overLimit', 'invalid'].every((key) => typeof body[key] === 'number') &&
		Array.isArray(body['invalidLines']) &&
		body['invalidLines'].every((line) => typeof line === 'number')
	);
}

/**
 * Imports a CSV file's items, one per row as `name,category`. Sent as
 * text/csv whatever the file's own type: Excel on Windows types a .csv as
 * application/vnd.ms-excel, which the bot refuses.
 */
export function importCsv(
	guildId: string,
	collectionId: number,
	file: Blob,
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<ImportResult>> {
	return ask(
		fetchFn,
		`${collectionUrl(guildId, collectionId)}/import`,
		{ method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: file },
		isImportResult,
	);
}

const SHOWN_LINES = 5;

/** An import's outcome in words, as the command words it. */
export function importSummary(result: ImportResult): string[] {
	const { added, duplicates, overLimit, invalid, invalidLines } = result;
	const items = (count: number) => `${count} item${count === 1 ? '' : 's'}`;
	if (added + duplicates + overLimit + invalid === 0)
		return ['The file has no items: put one per row, as name,category.'];
	const lines = [`Added ${items(added)}.`];
	if (duplicates > 0) lines.push(`${items(duplicates)} already there, or repeated in the file, left as they were.`);
	if (overLimit > 0)
		lines.push(`${items(overLimit)} left out: a collection holds at most ${MAX_ITEMS_PER_COLLECTION}.`);
	if (invalid > 0) {
		const shown = invalidLines.slice(0, SHOWN_LINES).join(', ');
		const more = invalid - Math.min(invalidLines.length, SHOWN_LINES);
		lines.push(
			`${invalid} row${invalid === 1 ? '' : 's'} left out for an empty or too long name or category, or a third column (put a name with a comma in double quotes): line${invalid === 1 ? '' : 's'} ${shown}${more > 0 ? ` and ${more} more` : ''}.`,
		);
	}
	return lines;
}

/** The export as the bot answers it: the file, its name, and how many members it couldn't name yet. */
export interface CsvDownload {
	file: Blob;
	fileName: string;
	unnamed: number;
}

/**
 * The collection as a spreadsheet, without member IDs (decision 0021).
 * Fetched rather than linked, so the page can say how many members Discord
 * hadn't named yet (`Unnamed-Members`), as soon after a restart a large
 * collection's names take it a minute.
 */
export async function downloadCsv(
	guildId: string,
	collectionId: number,
	fetchFn: typeof fetch = fetch,
): Promise<CatalogAnswer<CsvDownload>> {
	let response: Response;
	let file: Blob;
	try {
		response = await fetchFn(`${collectionUrl(guildId, collectionId)}/export`, { cache: 'no-store' });
		file = await response.blob();
	} catch {
		return { ok: false, problem: 'unreachable' };
	}
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	// Anything but the CSV is not the bot's answer: Cloudflare's page while
	// the bot restarts comes as a 502 or 530, read so by every other request
	// here too (`ask`), as the bot answers its own refusals in JSON.
	if (!response.ok || !response.headers.get('content-type')?.startsWith('text/csv')) {
		return { ok: false, problem: 'unreachable' };
	}
	const fileName =
		/filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'collection.csv';
	const unnamed = Number(response.headers.get('unnamed-members') ?? 0);
	return { ok: true, value: { file, fileName, unnamed: Number.isSafeInteger(unnamed) ? unnamed : 0 } };
}

/** A refused load or change in words; `name` is the name the admin asked for, where it matters. */
export function catalogProblemText(problem: CatalogProblem, name = ''): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out, so nothing changed. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found: the collection may have been deleted, or this page is for the server's admins. If that's you, Discord may not have answered: try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests, so nothing changed. Wait a minute, then try again.';
		case 'timed-out':
			return "You're in timeout in this server, so nothing changed. Try again when it ends.";
		case 'not-admin':
			return "You're no longer one of the server's admins, so nothing changed.";
		case 'invalid':
			return `A collection's name needs 1 to ${MAX_COLLECTION_NAME_LENGTH} characters.`;
		case 'duplicate':
			return `This server already has a collection named “${name.trim()}”.`;
		case 'limit':
			return 'This server has as many collections as it can have. Delete one to make room.';
		case 'too-large':
			return `The file is over ${MAX_IMPORT_BYTES / 1024} KiB, the most an import takes. Split it in two.`;
		case 'not-utf8':
			return "The file isn't UTF-8 text. In Excel, save it as CSV UTF-8; Google Sheets' CSV download already is.";
		case 'unreachable':
			return "The bot didn't answer, so nothing may have changed. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}
