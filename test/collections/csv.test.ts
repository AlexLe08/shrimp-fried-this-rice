import { describe, it, expect } from 'vitest';
import { parseCsv } from '../../src/collections/csv.ts';

const cells = (text: string) => parseCsv(text).map((row) => row.cells);

describe('parseCsv', () => {
	it('splits rows on LF and CRLF, and cells on commas', () => {
		expect(cells('a,b\nc,d\r\ne,f')).toEqual([
			['a', 'b'],
			['c', 'd'],
			['e', 'f'],
		]);
	});

	it('takes a lone CR as a line break', () => {
		expect(parseCsv('a\rb')).toEqual([
			{ line: 1, cells: ['a'] },
			{ line: 2, cells: ['b'] },
		]);
	});

	it('adds no row for a final line break', () => {
		expect(cells('a,b\r\n')).toEqual([['a', 'b']]);
		expect(cells('a,b\n')).toEqual([['a', 'b']]);
	});

	it('returns no rows for an empty file', () => {
		expect(parseCsv('')).toEqual([]);
		expect(parseCsv('\uFEFF')).toEqual([]);
		expect(parseCsv('\n\r\n')).toEqual([]);
	});

	it('keeps empty cells, leading, trailing and between commas', () => {
		expect(cells(',a,,b,')).toEqual([['', 'a', '', 'b', '']]);
		expect(cells('a,')).toEqual([['a', '']]);
	});

	it('keeps spaces in cells as written', () => {
		expect(cells(' a , b ')).toEqual([[' a ', ' b ']]);
	});

	it('skips blank lines, numbering rows by the line they start on', () => {
		expect(parseCsv('a\n\n\r\nb\n')).toEqual([
			{ line: 1, cells: ['a'] },
			{ line: 4, cells: ['b'] },
		]);
	});

	it('keeps a line of only a comma, or of an empty quoted cell, as a row', () => {
		expect(cells(',\n""')).toEqual([['', ''], ['']]);
	});

	it('drops a byte order mark at the start only', () => {
		expect(cells('\uFEFFname,category')).toEqual([['name', 'category']]);
		expect(cells('a\uFEFF')).toEqual([['a\uFEFF']]);
	});

	it('reads commas, line breaks and doubled quotes inside quotes', () => {
		expect(cells('"Kirin, the Holy","say ""hi"""\n"two\r\nlines",x')).toEqual([
			['Kirin, the Holy', 'say "hi"'],
			['two\r\nlines', 'x'],
		]);
	});

	it('counts the line breaks inside quotes for the rows after', () => {
		expect(parseCsv('"a\nb\r\nc\rd",x\ny').map((row) => row.line)).toEqual([1, 5]);
	});

	it('keeps a quote inside an unquoted cell as text', () => {
		expect(cells('5" figure,b')).toEqual([['5" figure', 'b']]);
		expect(cells(' "a",b')).toEqual([[' "a"', 'b']]);
	});

	it('adds text after a closing quote to the cell', () => {
		expect(cells('"a"b,c')).toEqual([['ab', 'c']]);
	});

	it('runs a quote left open to the end of the file, keeping the row', () => {
		expect(parseCsv('a\n"b,c\nd')).toEqual([
			{ line: 1, cells: ['a'] },
			{ line: 2, cells: ['b,c\nd'] },
		]);
	});
});
