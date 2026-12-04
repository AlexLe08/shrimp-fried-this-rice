import { parseCsv } from './csv.ts';
import { cleanName, importItems, MAX_CATEGORY_LENGTH, MAX_ITEM_NAME_LENGTH, type ImportResult } from './storage.ts';

// Discord's attachment carries its size, so a file over this is refused
// before it's downloaded. 256 KiB holds thousands of rows, far more than
// the 500 items a collection takes.
export const MAX_IMPORT_BYTES = 256 * 1024;

export interface CatalogItem {
	name: string;
	category: string;
}

export interface Catalog {
	items: CatalogItem[];
	/** The lines of rows left out: an empty or too long name, too long a category, or a third column. */
	invalidLines: number[];
}

function isHeader(cells: string[]): boolean {
	const [name, category] = cells.map((cell) => cell.trim().toLowerCase());
	return name === 'name' && (category === undefined || category === 'category');
}

/**
 * A catalog's items from CSV text, one `name,category` per row, the
 * category optional (empty means Other) and a `name,category` header row
 * skipped. Rows that storage would refuse are checked here, so the reply
 * can name their lines.
 */
export function readCatalog(text: string): Catalog {
	const rows = parseCsv(text).filter((row) => row.cells.some((cell) => cell.trim() !== ''));
	if (rows[0] && isHeader(rows[0].cells)) rows.shift();
	const catalog: Catalog = { items: [], invalidLines: [] };
	for (const { line, cells } of rows) {
		const [name = '', category = '', ...rest] = cells;
		// A third column filled in is most likely a name with an unquoted comma,
		// split in two: refused rather than imported under a wrong category.
		const valid =
			cleanName(name).length > 0 &&
			cleanName(name).length <= MAX_ITEM_NAME_LENGTH &&
			cleanName(category).length <= MAX_CATEGORY_LENGTH &&
			rest.every((cell) => cell.trim() === '');
		if (valid) catalog.items.push({ name, category });
		else catalog.invalidLines.push(line);
	}
	return catalog;
}

export interface CatalogImport extends ImportResult {
	invalidLines: number[];
}

/** Imports the CSV's items into the collection. Undefined if the collection isn't in the server. */
export function importCatalog(guildId: string, collectionId: number, text: string): CatalogImport | undefined {
	const catalog = readCatalog(text);
	const result = importItems(guildId, collectionId, catalog.items);
	if (!result) return undefined;
	return { ...result, invalid: result.invalid + catalog.invalidLines.length, invalidLines: catalog.invalidLines };
}
