import { getCollectionEntries, getItems, getMembers, type Collection } from './storage.ts';

// Spreadsheets run a cell starting with one of these as a formula, so an
// item named "=HYPERLINK(…)" or a member's display name could act when the
// file is opened. A leading apostrophe makes the cell text.
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: string): string {
	const text = FORMULA_START.test(value) ? `'${value}` : value;
	return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function row(values: string[]): string {
	return values.map(cell).join(',');
}

/** What a collection's CSV is written from, read in one go (`readExport`). */
export interface CollectionExport {
	/** The items' names, in the collection's order. */
	items: string[];
	/** Longest-standing first, as the page has them, with which items each has. */
	members: { userId: string; has: boolean[] }[];
}

/**
 * The rows of a collection's CSV, from the database. Apart from writing it,
 * so the dashboard reads the database before waiting on Discord for names:
 * shutdown closes the database after the requests it waited for.
 */
export function readExport(collection: Pick<Collection, 'id'>): CollectionExport {
	const items = getItems(collection.id);
	const has = new Set(getCollectionEntries(collection.id).map((entry) => `${entry.user_id}:${entry.item_id}`));
	return {
		items: items.map((item) => item.name),
		members: getMembers(collection.id).map(({ user_id: userId }) => ({
			userId,
			has: items.map((item) => has.has(`${userId}:${item.id}`)),
		})),
	};
}

/**
 * The CSV text, the spreadsheet view the group kept before: one row per
 * member (longest-standing first), with their name, ID unless `memberIds` is
 * false, and count, then one column per item, `x` where they have it.
 * `nameOf` gives a member's name from their ID and place among the members.
 */
export function exportCsv(
	data: CollectionExport,
	nameOf: (userId: string, place: number) => string,
	{ memberIds }: { memberIds: boolean },
): string {
	const lines = [row(['Member', ...(memberIds ? ['Member ID'] : []), 'Obtained', ...data.items])];
	data.members.forEach(({ userId, has }, place) => {
		const marks = has.map((mark) => (mark ? 'x' : ''));
		const obtained = has.filter(Boolean).length;
		lines.push(row([nameOf(userId, place), ...(memberIds ? [userId] : []), String(obtained), ...marks]));
	});
	// CRLF, as RFC 4180 has it.
	return lines.join('\r\n') + '\r\n';
}

/**
 * A collection as CSV for `/collectionadmin export`, with each member's ID.
 * `nameOf` gives a member's name as the bot last saw them, or '' when it
 * hasn't: the ID column always says who it is.
 */
export function collectionCsv(collection: Pick<Collection, 'id'>, nameOf: (userId: string) => string): string {
	return exportCsv(readExport(collection), (userId) => nameOf(userId), { memberIds: true });
}

/** A file name from the collection's name: "FF14 Mounts" → ff14-mounts.csv. */
export function exportFileName(name: string): string {
	const slug = name
		// Accents split off and dropped: "Été" is ete, not e-te.
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return `${slug || 'collection'}.csv`;
}
