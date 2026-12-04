import { MAX_CHOICE_NAME, fitTo, rankChoices } from '../core/discord.ts';
import {
	getCategories,
	getCollection,
	getCollectionByName,
	getCollections,
	getGuildItems,
	getItem,
	getItemsByName,
	nameKey,
	type Collection,
	type GuildItem,
} from './storage.ts';

// Plain functions of what was typed, shared by /collection, /collectionadmin
// and the dashboard. Autocomplete sends an id as the option's value, but a
// member can also type a name and send it without picking a choice, so
// either is accepted. Neither is trusted: storage scopes both to the server.

export type CollectionLookup =
	{ ok: true; collection: Collection } | { ok: false; error: 'none' | 'pick' | 'not_found' };

// Ids are sent as digits only; anything else is a name, even a name such
// as "Ivalice 2" that contains digits.
function asId(value: string): number | undefined {
	return /^\d{1,15}$/.test(value) ? Number(value) : undefined;
}

/**
 * The collection named or picked, or with none given the server's only
 * one. 'none': the server has no collections; 'pick': it has several and
 * none was given.
 */
export function resolveCollection(guildId: string, value: string | null): CollectionLookup {
	if (value === null || value.trim() === '') {
		const [only, ...others] = getCollections(guildId);
		if (only && others.length === 0) return { ok: true, collection: only };
		return { ok: false, error: only ? 'pick' : 'none' };
	}
	const id = asId(value);
	const collection = (id === undefined ? undefined : getCollection(guildId, id)) ?? getCollectionByName(guildId, value);
	return collection ? { ok: true, collection } : { ok: false, error: 'not_found' };
}

export type ItemLookup =
	| { ok: true; item: GuildItem }
	| { ok: false; error: 'not_found' }
	| { ok: false; error: 'ambiguous'; items: GuildItem[] };

/**
 * The item picked (its id) or named, in any of the server's collections.
 * 'ambiguous': several collections have an item of that name, so the
 * member must pick one from the list.
 */
export function resolveItem(guildId: string, value: string): ItemLookup {
	const id = asId(value);
	const byId = id === undefined ? undefined : getItem(guildId, id);
	if (byId) return { ok: true, item: byId };
	const named = getItemsByName(guildId, value);
	const [only, ...others] = named;
	if (!only) return { ok: false, error: 'not_found' };
	return others.length === 0 ? { ok: true, item: only } : { ok: false, error: 'ambiguous', items: named };
}

export interface Choice {
	name: string;
	value: string;
}

export function collectionChoices(guildId: string, typed: string): Choice[] {
	return rankChoices(getCollections(guildId), typed, (c) => c.name_key).map((c) => ({
		name: fitTo(c.name, MAX_CHOICE_NAME),
		value: String(c.id),
	}));
}

/**
 * The server's items matching what was typed, across its collections. The
 * collection's name is added only when there are several, where two can
 * hold items of the same name. `keep` narrows the list, for example to the
 * items a member doesn't have yet.
 */
export function itemChoices(guildId: string, typed: string, keep: (item: GuildItem) => boolean = () => true): Choice[] {
	const items = getGuildItems(guildId).filter(keep);
	const several = new Set(items.map((item) => item.collection_id)).size > 1 || getCollections(guildId).length > 1;
	return rankChoices(items, typed, (item) => item.name_key).map((item) => ({
		name: fitTo(several ? `${item.name} (${item.collection_name})` : item.name, MAX_CHOICE_NAME),
		value: String(item.id),
	}));
}

/**
 * A collection's categories matching what was typed. A category is offered
 * by name, as a new one can also be typed in; MAX_CATEGORY_LENGTH keeps it
 * within a choice's 100 characters.
 */
export function categoryChoices(collectionId: number, typed: string): Choice[] {
	return rankChoices(getCategories(collectionId), typed, nameKey).map((category) => ({
		name: category,
		value: category,
	}));
}
