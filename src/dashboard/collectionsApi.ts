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
	/** The ids of the items they have, in the items' order. */
	obtained: number[];
}

export interface CollectionPage {
	collection: { id: number; name: string };
	/** In the items' order. */
	categories: string[];
	/** In the collection's order, as `/collection view` lists them. */
	items: { id: number; name: string; category: string }[];
	/** Longest-standing first. */
	members: PageMember[];
	/** The signed-in member's place in `members`; null until they join, with their first tick. */
	you: number | null;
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
 * The page's data, or undefined if the collection isn't in the server.
 * `memberOf` names each member: from Discord by ID (core/memberNames.ts),
 * else the bot's cache. `usernameOf` gives the username of one it doesn't
 * name, for a viewer who may see usernames (core/usernames.ts).
 */
export function collectionPage(
	guildId: string,
	collectionId: number,
	viewer: PageViewer,
	memberOf: (userId: string) => CachedMember | null | undefined,
	usernameOf: (userId: string) => string | undefined = () => undefined,
): CollectionPage | undefined {
	const collection = getCollection(guildId, collectionId);
	if (!collection) return undefined;
	const items = getItems(collection.id);
	const order = new Map(items.map((item, index) => [item.id, index]));
	const obtainedBy = new Map<string, number[]>();
	for (const entry of getCollectionEntries(collection.id)) {
		const list = obtainedBy.get(entry.user_id) ?? [];
		list.push(entry.item_id);
		obtainedBy.set(entry.user_id, list);
	}
	const members = getMembers(collection.id);
	const you = members.findIndex((member) => member.user_id === viewer.userId);
	return {
		collection: { id: collection.id, name: collection.name },
		categories: getCategories(collection.id),
		items: items.map(({ id, name, category }) => ({ id, name, category })),
		members: members.map(({ user_id: userId }) => {
			const known = memberOf(userId);
			const obtained = (obtainedBy.get(userId) ?? []).sort((a, b) => order.get(a)! - order.get(b)!);
			const username = viewer.showUsernames ? (known?.user.username ?? usernameOf(userId)) : undefined;
			return {
				name: known?.displayName ?? null,
				...(username !== undefined && { username }),
				obtained,
			};
		}),
		you: you < 0 ? null : you,
	};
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
