export interface CsvRow {
	/** The line the row starts on, counting from 1, to name it in a reply. */
	line: number;
	cells: string[];
}

/**
 * Splits CSV text into rows of cells (RFC 4180): fields in double quotes
 * may hold commas, line breaks and doubled quotes. Spreadsheets save with
 * CRLF or LF, and Excel's "CSV UTF-8" starts with a byte order mark, so
 * both are accepted. Blank lines are skipped. Cells are returned as
 * written, spaces included.
 *
 * Lenient where the RFC isn't: a quote inside an unquoted field is kept as
 * text, text after a closing quote is added to the field, and a quote left
 * open runs to the end of the file. A row gone wrong this way still has
 * its line, so the caller can name it, rather than the whole file being
 * refused.
 */
export function parseCsv(text: string): CsvRow[] {
	const input = text.startsWith('\uFEFF') ? text.slice(1) : text;
	const rows: CsvRow[] = [];
	let line = 1;
	let rowLine = 1;
	let cells: string[] = [];
	let field = '';
	// Whether the row has anything in it, so a blank line isn't a row of one
	// empty cell, while a line of `""` or `,` is.
	let started = false;
	let quoted = false;

	const endRow = () => {
		if (started) rows.push({ line: rowLine, cells: [...cells, field] });
		cells = [];
		field = '';
		started = false;
	};

	for (let i = 0; i < input.length; i++) {
		const char = input[i]!;
		if (quoted) {
			if (char === '"') {
				if (input[i + 1] === '"') {
					field += '"';
					i++;
				} else {
					quoted = false;
				}
			} else {
				if (char === '\n' || (char === '\r' && input[i + 1] !== '\n')) line++;
				field += char;
			}
			continue;
		}
		if (char === '\r' || char === '\n') {
			if (char === '\r' && input[i + 1] === '\n') i++;
			endRow();
			line++;
			rowLine = line;
			continue;
		}
		started = true;
		if (char === ',') {
			cells.push(field);
			field = '';
		} else if (char === '"' && field === '') {
			quoted = true;
		} else {
			field += char;
		}
	}
	endRow();
	return rows;
}
