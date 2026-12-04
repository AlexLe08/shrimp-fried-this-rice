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

/**
 * A collection as CSV, the spreadsheet view the group kept before: one row
 * per member (longest-standing first), with their name, ID and count, then
 * one column per item in the collection's order, `x` where they have it.
 * `nameOf` gives a member's name as the bot last saw them, or '' when it
 * hasn't: the ID column always says who it is.
 */
export function collectionCsv(collection: Pick<Collection, 'id'>, nameOf: (userId: string) => string): string {
	const items = getItems(collection.id);
	const has = new Set(getCollectionEntries(collection.id).map((entry) => `${entry.user_id}:${entry.item_id}`));
	const lines = [row(['Member', 'Member ID', 'Obtained', ...items.map((item) => item.name)])];
	for (const { user_id: userId } of getMembers(collection.id)) {
		const marks = items.map((item) => (has.has(`${userId}:${item.id}`) ? 'x' : ''));
		const obtained = marks.filter((mark) => mark !== '').length;
		lines.push(row([nameOf(userId), userId, String(obtained), ...marks]));
	}
	// CRLF, as RFC 4180 has it.
	return lines.join('\r\n') + '\r\n';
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
