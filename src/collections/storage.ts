import { db } from '../core/database.ts';
import { notifyChange } from '../core/liveUpdates.ts';

// Row shapes, written by hand: query results are cast to these unchecked,
// so a column change updates its interface in the same commit.
export interface Collection {
	id: number;
	guild_id: string;
	name: string;
	name_key: string;
	created_at: number;
}

export interface CollectionItem {
	id: number;
	collection_id: number;
	name: string;
	name_key: string;
	category: string;
	sort_order: number;
}

/** An item with the collection it belongs to, for lookups across a server. */
export interface GuildItem extends CollectionItem {
	collection_name: string;
}

export interface CollectionMember {
	collection_id: number;
	user_id: string;
	joined_at: number;
}

export interface CollectionEntry {
	item_id: number;
	user_id: string;
	obtained_at: number;
	updated_by: string;
}

export const MAX_COLLECTIONS_PER_GUILD = 10;
export const MAX_ITEMS_PER_COLLECTION = 500;
export const MAX_COLLECTION_NAME_LENGTH = 50;
// An autocomplete choice shows "item (collection)" in 100 characters.
export const MAX_ITEM_NAME_LENGTH = 80;
export const MAX_CATEGORY_LENGTH = 50;
export const DEFAULT_CATEGORY = 'Other';

export type Result<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };

// Spaces inside a name are collapsed too: a CSV cell or a phone keyboard
// easily doubles one, and "Kirin  " and "Kirin" are the same item.
export function cleanName(name: string): string {
	return name.trim().replace(/\s+/g, ' ');
}

export function nameKey(name: string): string {
	return cleanName(name).toLowerCase();
}

/** What the dashboard's open pages of a collection listen to (core/liveUpdates.ts). */
export function collectionTopic(collectionId: number): string {
	return `collection:${collectionId}`;
}

// Every write that changes what a collection's page shows tells its open
// pages here, after its transaction, so a command and the dashboard can't
// differ in whether they do (decision 0020). Told only when something
// changed, as each tells every open page to read the collection again.
function told<T>(collectionId: number | undefined, result: T): T {
	if (collectionId !== undefined) notifyChange(collectionTopic(collectionId));
	return result;
}

// Checked here rather than only by Discord's max_length: the dashboard and
// a CSV import write too, and a name of spaces only passes min_length.
function validName(name: string, max: number): boolean {
	const clean = cleanName(name);
	return clean.length > 0 && clean.length <= max;
}

// An empty category is allowed: it means Other.
function validCategory(category: string): boolean {
	return cleanName(category).length <= MAX_CATEGORY_LENGTH;
}

// --- Collections ---
export function getCollections(guildId: string): Collection[] {
	return db.prepare('SELECT * FROM collections WHERE guild_id = ? ORDER BY name_key').all(guildId) as Collection[];
}

// Scoped to the server: an id from autocomplete or a web form is only what
// the caller sent, and must not reach another server's collection.
export function getCollection(guildId: string, id: number): Collection | undefined {
	return db.prepare('SELECT * FROM collections WHERE guild_id = ? AND id = ?').get(guildId, id) as
		Collection | undefined;
}

export function getCollectionByName(guildId: string, name: string): Collection | undefined {
	return db.prepare('SELECT * FROM collections WHERE guild_id = ? AND name_key = ?').get(guildId, nameKey(name)) as
		Collection | undefined;
}

export function createCollection(
	guildId: string,
	name: string,
	now: number,
): Result<Collection, 'invalid' | 'duplicate' | 'limit'> {
	return db.transaction((): Result<Collection, 'invalid' | 'duplicate' | 'limit'> => {
		if (!validName(name, MAX_COLLECTION_NAME_LENGTH)) return { ok: false, error: 'invalid' };
		if (getCollectionByName(guildId, name)) return { ok: false, error: 'duplicate' };
		if (getCollections(guildId).length >= MAX_COLLECTIONS_PER_GUILD) return { ok: false, error: 'limit' };
		const clean = cleanName(name);
		const { lastInsertRowid } = db
			.prepare('INSERT INTO collections (guild_id, name, name_key, created_at) VALUES (?, ?, ?, ?)')
			.run(guildId, clean, nameKey(clean), now);
		return { ok: true, value: getCollection(guildId, Number(lastInsertRowid))! };
	})();
}

export function renameCollection(
	guildId: string,
	id: number,
	name: string,
): Result<Collection, 'invalid' | 'duplicate' | 'not_found'> {
	const result = db.transaction((): Result<Collection, 'invalid' | 'duplicate' | 'not_found'> => {
		if (!getCollection(guildId, id)) return { ok: false, error: 'not_found' };
		if (!validName(name, MAX_COLLECTION_NAME_LENGTH)) return { ok: false, error: 'invalid' };
		const clash = getCollectionByName(guildId, name);
		if (clash && clash.id !== id) return { ok: false, error: 'duplicate' };
		const clean = cleanName(name);
		db.prepare('UPDATE collections SET name = ?, name_key = ? WHERE id = ?').run(clean, nameKey(clean), id);
		return { ok: true, value: getCollection(guildId, id)! };
	})();
	return told(result.ok ? id : undefined, result);
}

function deleteCollectionRows(guildId: string, id: number): boolean {
	if (!getCollection(guildId, id)) return false;
	db.prepare(
		'DELETE FROM collection_entries WHERE item_id IN (SELECT id FROM collection_items WHERE collection_id = ?)',
	).run(id);
	db.prepare('DELETE FROM collection_items WHERE collection_id = ?').run(id);
	db.prepare('DELETE FROM collection_members WHERE collection_id = ?').run(id);
	db.prepare('DELETE FROM collections WHERE id = ?').run(id);
	return true;
}

/** Deletes a collection with its items, members and entries. False if it wasn't there. */
export function deleteCollection(guildId: string, id: number): boolean {
	const deleted = db.transaction(() => deleteCollectionRows(guildId, id))();
	return told(deleted ? id : undefined, deleted);
}

/** Deletes every collection in the server, and who may see usernames there, for when the bot leaves it. */
export function deleteGuildCollections(guildId: string): void {
	const ids = db.transaction(() => {
		db.prepare('DELETE FROM collection_guild_settings WHERE guild_id = ?').run(guildId);
		db.prepare('DELETE FROM collection_username_roles WHERE guild_id = ?').run(guildId);
		return getCollections(guildId)
			.map((collection) => collection.id)
			.filter((id) => deleteCollectionRows(guildId, id));
	})();
	for (const id of ids) told(id, undefined);
}

// --- Items ---
// Categories in the order their first item was added (the order of the
// spreadsheet they were imported from), then items in the order added.
const ITEM_ORDER = `MIN(sort_order) OVER (PARTITION BY category), sort_order`;

export function getItems(collectionId: number): CollectionItem[] {
	return db
		.prepare(`SELECT * FROM collection_items WHERE collection_id = ? ORDER BY ${ITEM_ORDER}`)
		.all(collectionId) as CollectionItem[];
}

export function getItemCount(collectionId: number): number {
	const row = db
		.prepare('SELECT COUNT(*) AS count FROM collection_items WHERE collection_id = ?')
		.get(collectionId) as {
		count: number;
	};
	return row.count;
}

/** A collection's categories, in the items' order. */
export function getCategories(collectionId: number): string[] {
	const rows = db
		.prepare(
			`SELECT category FROM collection_items WHERE collection_id = ?
			 GROUP BY category ORDER BY MIN(sort_order)`,
		)
		.all(collectionId) as { category: string }[];
	return rows.map((row) => row.category);
}

const GUILD_ITEM = `SELECT i.*, c.name AS collection_name
	FROM collection_items i JOIN collections c ON c.id = i.collection_id`;

/** Every item in the server, by collection then in order. */
export function getGuildItems(guildId: string): GuildItem[] {
	return db
		.prepare(
			`${GUILD_ITEM} WHERE c.guild_id = ?
			 ORDER BY c.name_key, MIN(i.sort_order) OVER (PARTITION BY i.collection_id, i.category), i.sort_order`,
		)
		.all(guildId) as GuildItem[];
}

export function getItem(guildId: string, itemId: number): GuildItem | undefined {
	return db.prepare(`${GUILD_ITEM} WHERE c.guild_id = ? AND i.id = ?`).get(guildId, itemId) as GuildItem | undefined;
}

/** The server's items with this name: one per collection at most. */
export function getItemsByName(guildId: string, name: string): GuildItem[] {
	return db
		.prepare(`${GUILD_ITEM} WHERE c.guild_id = ? AND i.name_key = ? ORDER BY c.name_key`)
		.all(guildId, nameKey(name)) as GuildItem[];
}

// "dawntrail trials" joins an existing "Dawntrail Trials" rather than
// starting a second category that differs only in case. Compared in JS, as
// SQLite's lower() folds only A to Z ("Été" would stay apart from "été").
// `exceptItem` is the item being edited: its own category doesn't count, so
// renaming the only item's "hunts" to "Hunts" takes.
function categoryIn(collectionId: number, category: string, exceptItem?: number): string {
	const clean = cleanName(category) || DEFAULT_CATEGORY;
	const rows = db
		.prepare('SELECT DISTINCT category FROM collection_items WHERE collection_id = ? AND id != ?')
		.all(collectionId, exceptItem ?? -1) as { category: string }[];
	return rows.find((row) => nameKey(row.category) === nameKey(clean))?.category ?? clean;
}

function insertItem(collectionId: number, name: string, category: string): number {
	const { next } = db
		.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM collection_items WHERE collection_id = ?')
		.get(collectionId) as { next: number };
	const clean = cleanName(name);
	const { lastInsertRowid } = db
		.prepare(
			'INSERT INTO collection_items (collection_id, name, name_key, category, sort_order) VALUES (?, ?, ?, ?, ?)',
		)
		.run(collectionId, clean, nameKey(clean), categoryIn(collectionId, category), next);
	return Number(lastInsertRowid);
}

function itemNamed(collectionId: number, name: string): CollectionItem | undefined {
	return db
		.prepare('SELECT * FROM collection_items WHERE collection_id = ? AND name_key = ?')
		.get(collectionId, nameKey(name)) as CollectionItem | undefined;
}

export function addItem(
	guildId: string,
	collectionId: number,
	item: { name: string; category: string },
): Result<GuildItem, 'not_found' | 'invalid' | 'duplicate' | 'limit'> {
	const result = db.transaction((): Result<GuildItem, 'not_found' | 'invalid' | 'duplicate' | 'limit'> => {
		if (!getCollection(guildId, collectionId)) return { ok: false, error: 'not_found' };
		if (!validName(item.name, MAX_ITEM_NAME_LENGTH) || !validCategory(item.category)) {
			return { ok: false, error: 'invalid' };
		}
		if (itemNamed(collectionId, item.name)) return { ok: false, error: 'duplicate' };
		if (getItemCount(collectionId) >= MAX_ITEMS_PER_COLLECTION) return { ok: false, error: 'limit' };
		return { ok: true, value: getItem(guildId, insertItem(collectionId, item.name, item.category))! };
	})();
	return told(result.ok ? collectionId : undefined, result);
}

export interface ImportResult {
	added: number;
	/** Already in the collection, or repeated in the import. */
	duplicates: number;
	/** Left out because the collection was full. */
	overLimit: number;
	/** Left out for an empty or too long name, or too long a category. */
	invalid: number;
}

/**
 * Adds the items not already there, in the order given, until the
 * collection is full; all or nothing. Undefined if the collection isn't in
 * the server. A caller wanting to name the rows left out as invalid checks
 * them itself first.
 */
export function importItems(
	guildId: string,
	collectionId: number,
	items: { name: string; category: string }[],
): ImportResult | undefined {
	const result = db.transaction((): ImportResult | undefined => {
		if (!getCollection(guildId, collectionId)) return undefined;
		const result: ImportResult = { added: 0, duplicates: 0, overLimit: 0, invalid: 0 };
		let count = getItemCount(collectionId);
		for (const item of items) {
			if (!validName(item.name, MAX_ITEM_NAME_LENGTH) || !validCategory(item.category)) {
				result.invalid++;
			} else if (itemNamed(collectionId, item.name)) {
				result.duplicates++;
			} else if (count >= MAX_ITEMS_PER_COLLECTION) {
				result.overLimit++;
			} else {
				insertItem(collectionId, item.name, item.category);
				count++;
				result.added++;
			}
		}
		return result;
	})();
	return told(result?.added ? collectionId : undefined, result);
}

/**
 * Renames an item or moves it to another category, keeping everyone's
 * entries. With `collectionId`, an item of another collection is not_found:
 * the dashboard names the collection in its path and the item by an id the
 * page sent (B8f).
 */
export function updateItem(
	guildId: string,
	itemId: number,
	updates: { name?: string; category?: string },
	collectionId?: number,
): Result<GuildItem, 'not_found' | 'invalid' | 'duplicate'> {
	let unchanged = false;
	const result = db.transaction((): Result<GuildItem, 'not_found' | 'invalid' | 'duplicate'> => {
		const existing = getItem(guildId, itemId);
		if (!existing || (collectionId !== undefined && existing.collection_id !== collectionId)) {
			return { ok: false, error: 'not_found' };
		}
		if (
			(updates.name !== undefined && !validName(updates.name, MAX_ITEM_NAME_LENGTH)) ||
			(updates.category !== undefined && !validCategory(updates.category))
		) {
			return { ok: false, error: 'invalid' };
		}
		const name = updates.name === undefined ? existing.name : cleanName(updates.name);
		const clash = itemNamed(existing.collection_id, name);
		if (clash && clash.id !== itemId) return { ok: false, error: 'duplicate' };
		const category =
			updates.category === undefined ? existing.category : categoryIn(existing.collection_id, updates.category, itemId);
		unchanged = name === existing.name && category === existing.category;
		db.prepare('UPDATE collection_items SET name = ?, name_key = ?, category = ? WHERE id = ?').run(
			name,
			nameKey(name),
			category,
			itemId,
		);
		return { ok: true, value: getItem(guildId, itemId)! };
	})();
	return told(result.ok && !unchanged ? result.value.collection_id : undefined, result);
}

/** Deletes an item and everyone's entry for it. False if it wasn't there. */
export function deleteItem(guildId: string, itemId: number): boolean {
	const collectionId = db.transaction(() => {
		const item = getItem(guildId, itemId);
		if (!item) return undefined;
		db.prepare('DELETE FROM collection_entries WHERE item_id = ?').run(itemId);
		db.prepare('DELETE FROM collection_items WHERE id = ?').run(itemId);
		return item.collection_id;
	})();
	return told(collectionId, collectionId !== undefined);
}

/**
 * Deletes several items of one collection and everyone's entries for them,
 * in one transaction: the dashboard's Remove N items, after a bad import
 * (B8f). Ids not in the collection (another's, or deleted meanwhile) are
 * skipped. The number deleted; undefined if the collection isn't in the server.
 */
export function deleteItems(guildId: string, collectionId: number, itemIds: number[]): number | undefined {
	const deleted = db.transaction((): number | undefined => {
		if (!getCollection(guildId, collectionId)) return undefined;
		const entries = db.prepare(
			'DELETE FROM collection_entries WHERE item_id IN (SELECT id FROM collection_items WHERE id = ? AND collection_id = ?)',
		);
		const item = db.prepare('DELETE FROM collection_items WHERE id = ? AND collection_id = ?');
		let count = 0;
		for (const itemId of itemIds) {
			entries.run(itemId, collectionId);
			count += item.run(itemId, collectionId).changes;
		}
		return count;
	})();
	return told(deleted ? collectionId : undefined, deleted);
}

/** How many members have each item of a collection, by item id; an item no one has is absent. */
export function getObtainedCounts(collectionId: number): Map<number, number> {
	const rows = db
		.prepare(
			`SELECT e.item_id AS itemId, COUNT(*) AS count FROM collection_entries e
			 JOIN collection_items i ON i.id = e.item_id WHERE i.collection_id = ? GROUP BY e.item_id`,
		)
		.all(collectionId) as { itemId: number; count: number }[];
	return new Map(rows.map((row) => [row.itemId, row.count]));
}

// --- Members ---
// Writes take the server's id and check, in their own transaction, that the
// collection or item is still there: a member's change can come after a
// confirmation or a Discord check, and a moderator may have deleted it
// meanwhile. Written then, the row would outlive what it belongs to, as the
// deletes find rows through their collection and items.
function insertMember(collectionId: number, userId: string, now: number): boolean {
	return (
		db
			.prepare('INSERT OR IGNORE INTO collection_members (collection_id, user_id, joined_at) VALUES (?, ?, ?)')
			.run(collectionId, userId, now).changes > 0
	);
}

/**
 * True if the member wasn't in the collection before, false if they were,
 * undefined if the collection isn't in the server.
 */
export function joinCollection(
	guildId: string,
	collectionId: number,
	userId: string,
	now: number,
): boolean | undefined {
	const joined = db.transaction(() => {
		if (!getCollection(guildId, collectionId)) return undefined;
		return insertMember(collectionId, userId, now);
	})();
	return told(joined ? collectionId : undefined, joined);
}

// The member's entries and membership, in the caller's transaction.
function deleteMember(collectionId: number, userId: string): { entries: number; member: number } {
	const entries = db
		.prepare(
			`DELETE FROM collection_entries WHERE user_id = ?
			 AND item_id IN (SELECT id FROM collection_items WHERE collection_id = ?)`,
		)
		.run(userId, collectionId).changes;
	const member = db
		.prepare('DELETE FROM collection_members WHERE collection_id = ? AND user_id = ?')
		.run(collectionId, userId).changes;
	return { entries, member };
}

/**
 * Takes the member out with all their entries: true if they were in it,
 * false if not, undefined if the collection isn't in the server.
 */
export function leaveCollection(guildId: string, collectionId: number, userId: string): boolean | undefined {
	const left = db.transaction(() => {
		if (!getCollection(guildId, collectionId)) return undefined;
		const { entries, member } = deleteMember(collectionId, userId);
		return entries + member > 0;
	})();
	return told(left ? collectionId : undefined, left);
}

/**
 * A moderator taking a member out on the dashboard (decision 0024): only if
 * they're still in it with the joining time the page named them by, as they
 * may have left, or left and joined again, while Discord was asked. How many
 * entries went with them, for the notice; 'not-member' if they're not
 * there so; undefined if the collection isn't in the server.
 */
export function takeOutMember(
	guildId: string,
	collectionId: number,
	userId: string,
	joinedAt: number,
): number | 'not-member' | undefined {
	const result = db.transaction((): number | 'not-member' | undefined => {
		if (!getCollection(guildId, collectionId)) return undefined;
		const member = db
			.prepare('SELECT 1 FROM collection_members WHERE collection_id = ? AND user_id = ? AND joined_at = ?')
			.get(collectionId, userId, joinedAt);
		if (member === undefined) return 'not-member';
		return deleteMember(collectionId, userId).entries;
	})();
	return told(typeof result === 'number' ? collectionId : undefined, result);
}

export function isCollectionMember(collectionId: number, userId: string): boolean {
	return (
		db.prepare('SELECT 1 FROM collection_members WHERE collection_id = ? AND user_id = ?').get(collectionId, userId) !==
		undefined
	);
}

/** The collection's members, longest-standing first. */
export function getMemberCount(collectionId: number): number {
	const row = db
		.prepare('SELECT COUNT(*) AS count FROM collection_members WHERE collection_id = ?')
		.get(collectionId) as {
		count: number;
	};
	return row.count;
}

export function getMembers(collectionId: number): CollectionMember[] {
	return db
		.prepare('SELECT * FROM collection_members WHERE collection_id = ? ORDER BY joined_at, user_id')
		.all(collectionId) as CollectionMember[];
}

// --- Entries ---
/**
 * Records that the member has the item, joining them to its collection.
 * `updatedBy` is whoever made the change: a moderator, editing someone
 * else's. True if it changed, false if they already had it, undefined if
 * the item isn't in the server.
 */
export function markObtained(
	guildId: string,
	itemId: number,
	userId: string,
	updatedBy: string,
	now: number,
): boolean | undefined {
	let changedIn: number | undefined;
	const changed = db.transaction(() => {
		const item = getItem(guildId, itemId);
		if (!item) return undefined;
		const joined = insertMember(item.collection_id, userId, now);
		const added =
			db
				.prepare(
					'INSERT OR IGNORE INTO collection_entries (item_id, user_id, obtained_at, updated_by) VALUES (?, ?, ?, ?)',
				)
				.run(itemId, userId, now, updatedBy).changes > 0;
		if (joined || added) changedIn = item.collection_id;
		return added;
	})();
	return told(changedIn, changed);
}

/**
 * Records that the member doesn't have the item, joining them to its
 * collection: they are taking part. True if it changed, false if they
 * didn't have it, undefined if the item isn't in the server.
 */
export function markMissing(guildId: string, itemId: number, userId: string, now: number): boolean | undefined {
	let changedIn: number | undefined;
	const changed = db.transaction(() => {
		const item = getItem(guildId, itemId);
		if (!item) return undefined;
		const joined = insertMember(item.collection_id, userId, now);
		const removed =
			db.prepare('DELETE FROM collection_entries WHERE item_id = ? AND user_id = ?').run(itemId, userId).changes > 0;
		if (joined || removed) changedIn = item.collection_id;
		return removed;
	})();
	return told(changedIn, changed);
}

export interface EntryChanges {
	/** Entries added or removed; an item already as asked isn't counted. */
	changed: number;
	/** Ids not in this collection: deleted since the page loaded, or never its own. */
	skipped: number;
}

/** The ids a batch changed, apart from those already as asked. */
export interface ChangedEntries {
	obtained: number[];
	missing: number[];
	/** Ids not in this collection: deleted since the page loaded, or never its own. */
	skipped: number;
}

// A batch from the dashboard, the member's own or a moderator's, in one
// transaction: only the items named change, so a change made meanwhile
// elsewhere (a command, another tab) to an item the batch doesn't name
// stays. Each id is checked against this collection, as the page's ids are
// only what it sent. An id in both lists ends missing. It never joins
// anyone: 'not-joined' for someone not in the collection.
function changeEntries(
	guildId: string,
	collectionId: number,
	userId: string,
	updatedBy: string,
	obtained: readonly number[],
	missing: readonly number[],
	now: number,
): ChangedEntries | 'not-joined' | undefined {
	const result = db.transaction((): ChangedEntries | 'not-joined' | undefined => {
		if (!getCollection(guildId, collectionId)) return undefined;
		if (!isCollectionMember(collectionId, userId)) return 'not-joined';
		const inCollection = db.prepare('SELECT 1 FROM collection_items WHERE collection_id = ? AND id = ?');
		const add = db.prepare(
			'INSERT OR IGNORE INTO collection_entries (item_id, user_id, obtained_at, updated_by) VALUES (?, ?, ?, ?)',
		);
		const remove = db.prepare('DELETE FROM collection_entries WHERE item_id = ? AND user_id = ?');
		const result: ChangedEntries = { obtained: [], missing: [], skipped: 0 };
		const apply = (itemId: number, changed: number[], write: () => number) => {
			if (inCollection.get(collectionId, itemId) === undefined) result.skipped++;
			else if (write() > 0) changed.push(itemId);
		};
		for (const itemId of obtained) {
			apply(itemId, result.obtained, () => add.run(itemId, userId, now, updatedBy).changes);
		}
		for (const itemId of missing) apply(itemId, result.missing, () => remove.run(itemId, userId).changes);
		return result;
	})();
	const changed = typeof result === 'object' && result.obtained.length + result.missing.length > 0;
	return told(changed ? collectionId : undefined, result);
}

/**
 * A batch of the member's own ticks from the dashboard (`changeEntries`).
 * Only for a member who has joined: the page's Join button joins them,
 * rather than their first tick, so no one has rows they didn't opt into
 * (the owner's call, 2026-12-06; the commands still join on use, as typing
 * one is the member's own act). Undefined if the collection isn't in the
 * server.
 */
export function applyEntryChanges(
	guildId: string,
	collectionId: number,
	userId: string,
	obtained: readonly number[],
	missing: readonly number[],
	now: number,
): EntryChanges | 'not-joined' | undefined {
	const result = changeEntries(guildId, collectionId, userId, userId, obtained, missing, now);
	if (typeof result !== 'object') return result;
	return { changed: result.obtained.length + result.missing.length, skipped: result.skipped };
}

/**
 * A moderator's Save of another member's entries on the dashboard
 * (`changeEntries`, decision 0024), recording the moderator in `updated_by`
 * on items marked obtained: the ids it changed, for the notice to name.
 * 'not-joined' if the member has left the collection since the page named
 * them: the dashboard edits only those who joined. Undefined if the
 * collection isn't in the server.
 */
export function applyModeratorEntryChanges(
	guildId: string,
	collectionId: number,
	userId: string,
	moderatorId: string,
	obtained: readonly number[],
	missing: readonly number[],
	now: number,
): ChangedEntries | 'not-joined' | undefined {
	return changeEntries(guildId, collectionId, userId, moderatorId, obtained, missing, now);
}

/** The ids of the items in the collection the member has. */
export function getObtainedItemIds(collectionId: number, userId: string): Set<number> {
	const rows = db
		.prepare(
			`SELECT e.item_id FROM collection_entries e JOIN collection_items i ON i.id = e.item_id
			 WHERE i.collection_id = ? AND e.user_id = ?`,
		)
		.all(collectionId, userId) as { item_id: number }[];
	return new Set(rows.map((row) => row.item_id));
}

/** The members of the item's collection who don't have it, longest-standing first. */
export function getMembersMissing(item: Pick<CollectionItem, 'id' | 'collection_id'>): string[] {
	const rows = db
		.prepare(
			`SELECT m.user_id FROM collection_members m
			 WHERE m.collection_id = ?
			 AND NOT EXISTS (SELECT 1 FROM collection_entries e WHERE e.item_id = ? AND e.user_id = m.user_id)
			 ORDER BY m.joined_at, m.user_id`,
		)
		.all(item.collection_id, item.id) as { user_id: string }[];
	return rows.map((row) => row.user_id);
}

/** Every entry in the collection: for the export and the dashboard's grid. */
export function getCollectionEntries(collectionId: number): CollectionEntry[] {
	return db
		.prepare(
			`SELECT e.* FROM collection_entries e JOIN collection_items i ON i.id = e.item_id
			 WHERE i.collection_id = ? ORDER BY e.user_id, e.item_id`,
		)
		.all(collectionId) as CollectionEntry[];
}

// --- Who sees usernames on the dashboard's page (decision 0021) ---

export interface CollectionGuildSettings {
	guild_id: string;
	manage_server_sees_usernames: number;
}

export interface CollectionUsernameRole {
	guild_id: string;
	role_id: string;
}

// Checked against a member's roles on every rights answer; ten covers a
// server's moderator, officer and helper roles together.
export const MAX_USERNAME_ROLES = 10;

/** Who besides the server's owner, who always does. */
export interface UsernameSettings {
	/** Members with Manage Server; off until the owner turns it on. */
	manageServer: boolean;
	/** Members with any of these roles, in the order the owner chose them. */
	roleIds: string[];
}

export function getUsernameSettings(guildId: string): UsernameSettings {
	const settings = db.prepare('SELECT * FROM collection_guild_settings WHERE guild_id = ?').get(guildId) as
		CollectionGuildSettings | undefined;
	const roles = db
		.prepare('SELECT * FROM collection_username_roles WHERE guild_id = ? ORDER BY rowid')
		.all(guildId) as CollectionUsernameRole[];
	return {
		manageServer: settings?.manage_server_sees_usernames === 1,
		roleIds: roles.map((role) => role.role_id),
	};
}

/** Replaces the server's settings whole, as the owner's page sends them. */
export function setUsernameSettings(
	guildId: string,
	settings: UsernameSettings,
): Result<UsernameSettings, 'too-many-roles'> {
	const roleIds = [...new Set(settings.roleIds)];
	if (roleIds.length > MAX_USERNAME_ROLES) return { ok: false, error: 'too-many-roles' };
	db.transaction(() => {
		db.prepare(
			`INSERT INTO collection_guild_settings (guild_id, manage_server_sees_usernames) VALUES (?, ?)
			 ON CONFLICT (guild_id) DO UPDATE SET manage_server_sees_usernames = excluded.manage_server_sees_usernames`,
		).run(guildId, settings.manageServer ? 1 : 0);
		db.prepare('DELETE FROM collection_username_roles WHERE guild_id = ?').run(guildId);
		const insert = db.prepare('INSERT INTO collection_username_roles (guild_id, role_id) VALUES (?, ?)');
		for (const roleId of roleIds) insert.run(guildId, roleId);
	})();
	return { ok: true, value: { manageServer: settings.manageServer, roleIds } };
}

/** A role Discord reports deleted, so the owner's page never offers one that's gone. */
export function removeUsernameRole(roleId: string): void {
	db.prepare('DELETE FROM collection_username_roles WHERE role_id = ?').run(roleId);
}
