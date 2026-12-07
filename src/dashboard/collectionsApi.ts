import type { CachedMember } from './access.ts';
import {
	MAX_ITEMS_PER_COLLECTION,
	getCategories,
	getCollection,
	getCollectionEntries,
	getCollections,
	getItemCount,
	getItems,
	getMembers,
	type UsernameSettings,
} from '../collections/storage.ts';

/** A server's collections, for `/app`'s list of them. */
export interface CollectionSummary {
	id: number;
	name: string;
	items: number;
	members: number;
}

export function collectionList(guildId: string): CollectionSummary[] {
	return getCollections(guildId).map((collection) => ({
		id: collection.id,
		name: collection.name,
		items: getItemCount(collection.id),
		members: getMembers(collection.id).length,
	}));
}

/**
 * A member as the page shows them. No user ID, for anyone (decision 0021):
 * members are told apart by their place in `members`, the order they joined.
 */
export interface PageMember {
	/**
	 * Their name in the server from the bot's member cache; null when the bot
	 * hasn't seen them since it restarted, or they've left. The page calls
	 * them "Unknown member" with their place among all the members, so the
	 * number stays put when another becomes known.
	 */
	name: string | null;
	/**
	 * Only for a viewer who may see usernames (decision 0021): a member the
	 * bot knows by their member, and an "Unknown member" by asking Discord for
	 * the account (core/usernames.ts), absent until it has answered.
	 */
	username?: string;
	/**
	 * The items they have, as a bitset in base64 (`encodeTicks`): bit `i` is
	 * `items[i]`. A list of ids would be about 190 KB a page for 150 members
	 * of a 500-item collection, sent again on each live update; this is 84
	 * characters a member (the owner's call, 2026-12-06, for a server of up
	 * to 3000 members).
	 */
	obtained: string;
}

export interface CollectionPage {
	collection: { id: number; name: string };
	/** In the items' order. */
	categories: string[];
	/** In the collection's order, as `/collection view` lists them. */
	items: { id: number; name: string; category: string }[];
	/** Longest-standing first. */
	members: PageMember[];
}

/**
 * What the data route and each `page` event send: the page as everyone who
 * sees the same thing sees it, and the viewer's place in its `members`, null
 * until they join. Apart, so the page is serialised once for all the streams
 * (`SharedPage`): at 3000 members it's 400 KB, up to 9 ms to serialise.
 */
export interface ViewerPage {
	you: number | null;
	page: CollectionPage;
}

export interface PageViewer {
	userId: string;
	/** Decision 0021: the server's owner, and those the owner chose (`ServerRights.seeUsernames`). */
	showUsernames: boolean;
}

/** The members to name for a collection's page, or undefined if it isn't in the server. */
export function collectionMemberIds(guildId: string, collectionId: number): string[] | undefined {
	if (!getCollection(guildId, collectionId)) return undefined;
	return getMembers(collectionId).map((member) => member.user_id);
}

/**
 * Item `i` of `count` is bit `i % 8` of byte `i / 8`, in base64; always
 * `ceil(count / 8)` bytes, so a member with nothing is all zeros.
 */
export function encodeTicks(indexes: Iterable<number>, count: number): string {
	const bytes = new Uint8Array(Math.ceil(count / 8));
	for (const index of indexes) bytes[index >> 3]! |= 1 << (index & 7);
	return Buffer.from(bytes).toString('base64');
}

/**
 * What a collection's page shows, read from the database at once, before
 * anything is awaited: a page shared between streams (`sharedPage`) is put
 * together after the wait for names, which may outlast the streams, and
 * nothing may touch the database once shutdown has closed it.
 */
export interface CollectionSnapshot {
	collection: { id: number; name: string };
	categories: string[];
	items: { id: number; name: string; category: string }[];
	/** Longest-standing first. */
	memberIds: string[];
	/** Each member's ticks (`encodeTicks`), in `memberIds`' order. */
	obtained: string[];
}

/** Undefined if the collection isn't in the server. */
export function collectionSnapshot(guildId: string, collectionId: number): CollectionSnapshot | undefined {
	const collection = getCollection(guildId, collectionId);
	if (!collection) return undefined;
	const items = getItems(collection.id);
	const place = new Map(items.map((item, index) => [item.id, index]));
	const placesBy = new Map<string, number[]>();
	for (const entry of getCollectionEntries(collection.id)) {
		const index = place.get(entry.item_id);
		if (index === undefined) continue;
		const list = placesBy.get(entry.user_id) ?? [];
		list.push(index);
		placesBy.set(entry.user_id, list);
	}
	const memberIds = getMembers(collection.id).map((member) => member.user_id);
	return {
		collection: { id: collection.id, name: collection.name },
		categories: getCategories(collection.id),
		items: items.map(({ id, name, category }) => ({ id, name, category })),
		memberIds,
		obtained: memberIds.map((userId) => encodeTicks(placesBy.get(userId) ?? [], items.length)),
	};
}

/**
 * A page as every viewer who sees the same thing (usernames or not) sees it,
 * built and serialised once and shared by their streams, so a change to a
 * busy collection is a build or two, not one per stream.
 */
export interface SharedPage {
	/** The `CollectionPage`, as JSON. */
	json: string;
	/** Never sent: for each viewer's `you`. */
	memberIds: readonly string[];
}

/**
 * `memberOf` names each member: from Discord by ID (core/memberNames.ts),
 * else the bot's cache. `usernameOf` gives the username of one it doesn't
 * name, for a viewer who may see usernames (core/usernames.ts).
 */
export function sharedPage(
	snapshot: CollectionSnapshot,
	showUsernames: boolean,
	memberOf: (userId: string) => CachedMember | null | undefined,
	usernameOf: (userId: string) => string | undefined = () => undefined,
): SharedPage {
	const { collection, categories, items, memberIds, obtained } = snapshot;
	const page: CollectionPage = {
		collection,
		categories,
		items,
		members: memberIds.map((userId, index) => {
			const known = memberOf(userId);
			const username = showUsernames ? (known?.user.username ?? usernameOf(userId)) : undefined;
			return {
				name: known?.displayName ?? null,
				...(username !== undefined && { username }),
				obtained: obtained[index]!,
			};
		}),
	};
	return { json: JSON.stringify(page), memberIds };
}

/** The `ViewerPage` for one viewer, as JSON: the shared page, unparsed, with their place. */
export function pageFor(shared: SharedPage, userId: string): string {
	const you = shared.memberIds.indexOf(userId);
	return `{"you":${you < 0 ? 'null' : you},"page":${shared.json}}`;
}

export interface EntryBatch {
	obtained: number[];
	missing: number[];
}

const isItemId = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/**
 * A batch of ticks as the page sends it, `{ obtained: [ids], missing: [ids] }`,
 * or null if it isn't one: ids that aren't positive integers, an id twice
 * or in both lists, none at all, or more than a collection holds.
 */
export function readEntryChanges(body: unknown): EntryBatch | null {
	if (typeof body !== 'object' || body === null) return null;
	const { obtained, missing } = body as Record<string, unknown>;
	if (!Array.isArray(obtained) || !Array.isArray(missing)) return null;
	const ids: unknown[] = [...obtained, ...missing];
	if (ids.length === 0 || ids.length > MAX_ITEMS_PER_COLLECTION) return null;
	if (!ids.every(isItemId) || new Set(ids).size !== ids.length) return null;
	return { obtained: obtained as number[], missing: missing as number[] };
}

// Bounded only: the route checks each against the server's roles.
const isRoleId = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= 20;

/**
 * Who sees usernames as the owner's page sends it, `{ manageServer: boolean,
 * roleIds: [ids] }`, or null if it isn't that: whether each role is one the
 * server offers, and how many, are the route's to check.
 */
export function readUsernameSettings(body: unknown): UsernameSettings | null {
	if (typeof body !== 'object' || body === null) return null;
	const { manageServer, roleIds } = body as Record<string, unknown>;
	if (typeof manageServer !== 'boolean' || !Array.isArray(roleIds)) return null;
	if (!roleIds.every(isRoleId) || new Set(roleIds).size !== roleIds.length) return null;
	return { manageServer, roleIds };
}
