/**
 * CSV and TSV as rows of cells, and changes to them. Rows that were not
 * changed are written back exactly as they were read, so editing one cell
 * changes one line of the file.
 */

export interface Row {
	readonly cells: readonly string[];
	/** The row as it stands in the file, until it is changed. */
	readonly raw?: string;
}

export interface Format {
	delimiter: string;
	eol: string;
	/** The file ends with a line break. */
	finalBreak: boolean;
	bom: boolean;
}

export interface Table {
	rows: readonly Row[];
	format: Format;
}

export const DELIMITERS = [',', ';', '\t', '|'];

/** The delimiter that splits the first lines most evenly. */
export function detectDelimiter(text: string, path = ''): string {
	const sample = text.slice(0, 64 * 1024);
	let best = /\.(tsv|tab)$/i.test(path) ? '\t' : ',';
	let bestScore = 0;
	for (const d of DELIMITERS) {
		const counts = parseRows(sample, d, 30).map((r) => r.cells.length).filter((n, i, all) => n > 1 || all.length === 1 || i < all.length - 1);
		const usual = counts[0] ?? 1;
		if (usual < 2) continue;
		const score = (counts.filter((n) => n === usual).length / counts.length) * 100 + Math.min(usual, 50) / 100;
		if (score > bestScore) {
			bestScore = score;
			best = d;
		}
	}
	return best;
}

function parseRows(text: string, delimiter: string, limit = Infinity): Row[] {
	const rows: Row[] = [];
	const n = text.length;
	let i = 0;
	while (i < n && rows.length < limit) {
		const start = i;
		const cells: string[] = [];
		for (;;) {
			let cell = '';
			if (text[i] === '"') {
				i++;
				for (;;) {
					const quote = text.indexOf('"', i);
					if (quote < 0) {
						cell += text.slice(i);
						i = n;
						break;
					}
					cell += text.slice(i, quote);
					i = quote + 1;
					if (text[i] !== '"') break;
					cell += '"';
					i++;
				}
			}
			// The rest of the cell (all of it when it is not quoted).
			const from = i;
			while (i < n && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') i++;
			cells.push(cell + text.slice(from, i));
			if (text[i] !== delimiter || i >= n) break;
			i++;
		}
		rows.push({ cells, raw: text.slice(start, i) });
		if (text[i] === '\r') i++;
		if (text[i] === '\n') i++;
	}
	return rows;
}

export function parseTable(text: string, options: { delimiter?: string; path?: string } = {}): Table {
	const bom = text.startsWith('\uFEFF');
	const body = bom ? text.slice(1) : text;
	const delimiter = options.delimiter ?? detectDelimiter(body, options.path);
	const eol = /\r\n|\n|\r/.exec(body)?.[0] ?? '\n';
	return { rows: parseRows(body, delimiter), format: { delimiter, eol, finalBreak: body === '' || /[\r\n]$/.test(body), bom } };
}

function writeCell(cell: string, delimiter: string): string {
	return cell.includes(delimiter) || /["\r\n]|^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export function writeTable({ rows, format }: Table): string {
	if (!rows.length) return format.bom ? '\uFEFF' : '';
	const lines = rows.map((r) => r.raw ?? r.cells.map((c) => writeCell(c, format.delimiter)).join(format.delimiter));
	return (format.bom ? '\uFEFF' : '') + lines.join(format.eol) + (format.finalBreak ? format.eol : '');
}

/** The same table with another delimiter; every row is written anew. */
export function withDelimiter(table: Table, delimiter: string): Table {
	return { rows: table.rows.map((r) => ({ cells: r.cells })), format: { ...table.format, delimiter } };
}

export function columnCount(rows: readonly Row[]): number {
	let count = 0;
	for (const r of rows) if (r.cells.length > count) count = r.cells.length;
	return count;
}

// ---- changes (each returns new rows) ------------------------------------------------

/** Writes a block of values with its top left at `row`, `column`; the table grows when needed. */
export function setCells(rows: readonly Row[], row: number, column: number, values: readonly (readonly string[])[]): Row[] {
	const out = [...rows];
	const width = Math.max(columnCount(rows), 1);
	values.forEach((line, i) => {
		while (out.length <= row + i) out.push({ cells: Array<string>(width).fill('') });
		const cells = [...out[row + i]!.cells];
		let changed = false;
		line.forEach((value, j) => {
			while (cells.length <= column + j) {
				cells.push('');
				changed = true;
			}
			if (cells[column + j] !== value) {
				cells[column + j] = value;
				changed = true;
			}
		});
		if (changed) out[row + i] = { cells };
	});
	return out;
}

export function insertRows(rows: readonly Row[], at: number, count = 1): Row[] {
	const width = Math.max(columnCount(rows), 1);
	return [...rows.slice(0, at), ...Array.from({ length: count }, () => ({ cells: Array<string>(width).fill('') })), ...rows.slice(at)];
}

export function deleteRows(rows: readonly Row[], indexes: ReadonlySet<number>): Row[] {
	return rows.filter((_, i) => !indexes.has(i));
}

export function insertColumns(rows: readonly Row[], at: number, count = 1): Row[] {
	const blank = Array<string>(count).fill('');
	return rows.map((r) => {
		const cells = [...r.cells];
		while (cells.length < at) cells.push('');
		cells.splice(at, 0, ...blank);
		return { cells };
	});
}

export function deleteColumns(rows: readonly Row[], from: number, count: number): Row[] {
	return rows.map((r) => (r.cells.length <= from ? r : { cells: [...r.cells.slice(0, from), ...r.cells.slice(from + count)] }));
}

/**
 * The number a cell shows, if it is one: "12", "-1.5e3", "1,234.5", "50%",
 * and "1.234,5" or "3,5" as much of Europe writes them.
 */
export function numberOf(cell: string): number | undefined {
	let s = cell.trim().replace(/[\u00a0\u202f ]/g, '');
	if (!s || !/^[-+(]?[$€£]?[\d.,]/.test(s)) return undefined;
	s = s.replace(/[$€£]|[$€£%]$/g, '');
	if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
	else if (/^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
	else if (/^[-+]?\d+,\d+$/.test(s)) s = s.replace(',', '.');
	return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : undefined;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Sorts by a column: numbers before text, empty cells last in both directions. The first `header` rows stay. */
export function sortRows(rows: readonly Row[], column: number, descending: boolean, header: number): Row[] {
	const keyed = rows.slice(header).map((row) => {
		const text = row.cells[column] ?? '';
		return { row, text, number: numberOf(text) };
	});
	const sign = descending ? -1 : 1;
	keyed.sort((a, b) => {
		if (!a.text.trim() || !b.text.trim()) return Number(!a.text.trim()) - Number(!b.text.trim());
		if (a.number !== undefined && b.number !== undefined) return sign * (a.number - b.number);
		if (a.number !== undefined || b.number !== undefined) return sign * (a.number !== undefined ? -1 : 1);
		return sign * collator.compare(a.text, b.text);
	});
	return [...rows.slice(0, header), ...keyed.map((k) => k.row)];
}

/** Whether the first row looks like titles: all filled, all different, and no numbers. */
export function hasHeader(rows: readonly Row[]): boolean {
	const cells = rows[0]?.cells ?? [];
	return rows.length > 1 && cells.length > 0 && cells.every((c) => c.trim() && numberOf(c) === undefined) && new Set(cells).size === cells.length;
}

/** A, B, ... Z, AA, as in spreadsheets. */
export function columnName(index: number): string {
	let name = '';
	for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26)) name = String.fromCharCode(65 + ((i - 1) % 26)) + name;
	return name;
}
