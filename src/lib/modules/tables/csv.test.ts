import { describe, expect, it } from 'vitest';
import { columnName, deleteColumns, hasHeader, insertColumns, insertRows, numberOf, parseTable, setCells, sortRows, withDelimiter, writeTable } from './csv';

const cells = (text: string, path?: string) => parseTable(text, { path }).rows.map((r) => [...r.cells]);

describe('parseTable', () => {
	it('reads quotes, line breaks in cells and empty cells', () => {
		expect(cells('a,"b ""x"", y",\r\n"1\n2",,3\r\n')).toEqual([['a', 'b "x", y', ''], ['1\n2', '', '3']]);
		expect(cells('')).toEqual([]);
		expect(cells('a,b\n\nc,d')).toEqual([['a', 'b'], [''], ['c', 'd']]);
		expect(cells('"open,1\n2')).toEqual([['open,1\n2']]);
	});

	it('finds the delimiter', () => {
		expect(parseTable('a;b;c\n1,5;2;3\n').format.delimiter).toBe(';');
		expect(parseTable('a\tb\n1,2\t3,4\n').format.delimiter).toBe('\t');
		expect(parseTable('one\ntwo\n', { path: 'x.tsv' }).format.delimiter).toBe('\t');
		expect(parseTable('name,note\nx,"a;b;c"\n').format.delimiter).toBe(',');
	});

	it('writes back exactly what it read', () => {
		for (const text of ['a, "b" ,c\r\n"x",y\r\n', '\uFEFFa;b\n1;2', 'a,b\n\n', '"q""q",1\n', 'x', '', 'a,b\r1,2\r', '"broken']) expect(writeTable(parseTable(text))).toBe(text);
	});
});

describe('changes', () => {
	it('touch only the lines they change', () => {
		const table = parseTable('"a",b\r\n"1",2\r\n"3",4\r\n');
		expect(writeTable({ ...table, rows: setCells(table.rows, 1, 1, [['x, y']]) })).toBe('"a",b\r\n1,"x, y"\r\n"3",4\r\n');
		expect(setCells(table.rows, 1, 0, [['1']])[1]).toBe(table.rows[1]);
	});

	it('grow the table for pasted blocks', () => {
		const { rows } = parseTable('a,b\n');
		expect(setCells(rows, 1, 1, [['1', '2'], ['3', '4']]).map((r) => r.cells)).toEqual([['a', 'b'], ['', '1', '2'], ['', '3', '4']]);
	});

	it('insert and delete rows and columns', () => {
		const { rows } = parseTable('a,b\n1\n');
		expect(insertRows(rows, 1).map((r) => r.cells)).toEqual([['a', 'b'], ['', ''], ['1']]);
		expect(insertColumns(rows, 1).map((r) => r.cells)).toEqual([['a', '', 'b'], ['1', '']]);
		expect(deleteColumns(rows, 1, 1).map((r) => r.cells)).toEqual([['a'], ['1']]);
	});

	it('sort numbers as numbers, with empty cells last', () => {
		const { rows } = parseTable('n\n10\n9\n\nx\n1,5\n', { delimiter: ';' });
		const order = (descending: boolean) => sortRows(rows, 0, descending, 1).map((r) => r.cells[0]);
		expect(order(false)).toEqual(['n', '1,5', '9', '10', 'x', '']);
		expect(order(true)).toEqual(['n', 'x', '10', '9', '1,5', '']);
	});

	it('change the delimiter', () => {
		expect(writeTable(withDelimiter(parseTable('a,"b;c"\n'), ';'))).toBe('a;"b;c"\n');
	});
});

it('numbers, headers and column names', () => {
	expect(['12', '-1.5e3', '1,234.5', '1.234,5', '3,5', '50%', '€ 1.50', '', 'a1', '1-2', '2024-01-02', '1.2.3'].map(numberOf)).toEqual([12, -1500, 1234.5, 1234.5, 3.5, 50, 1.5, undefined, undefined, undefined, undefined, undefined]);
	expect(hasHeader(parseTable('name,age\nx,1\n').rows)).toBe(true);
	expect(hasHeader(parseTable('x,1\ny,2\n').rows)).toBe(false);
	expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
});
