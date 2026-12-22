import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { columnCount, hasHeader, numberOf, parseTable, withDelimiter, writeTable, type Row, type Table } from './csv';

export interface Cell {
	/** Index in the file's rows, not in the filtered view. */
	row: number;
	column: number;
}

const MAX_UNDO = 200;

/**
 * A table on top of the file's text. The text stays the document (saving,
 * searching and history see it); changes here write it, and a change of the
 * text elsewhere is read again.
 */
export class TableModel {
	table = $state.raw<Table>({ rows: [], format: { delimiter: ',', eol: '\n', finalBreak: true, bom: false } });
	header = $state(true);
	filter = $state('');
	/** Anchor and moving end of the selection. */
	anchor = $state.raw<Cell>({ row: 0, column: 0 });
	head = $state.raw<Cell>({ row: 0, column: 0 });
	canUndo = $state(false);
	canRedo = $state(false);

	#written: string | undefined;
	#undo: Table[] = [];
	#redo: Table[] = [];

	constructor(
		private readonly file: TextFileModel,
		private readonly path: () => string | undefined,
		private readonly changed: () => void
	) {}

	readonly columns = $derived(Math.max(columnCount(this.table.rows), 1));
	readonly titles = $derived(this.header ? (this.table.rows[0]?.cells ?? []) : []);
	readonly headerRows = $derived(this.header ? 1 : 0);

	/** Indexes of the rows shown: the filter's matches, without the header. */
	readonly visible = $derived.by(() => {
		const query = this.filter.trim().toLowerCase();
		const out: number[] = [];
		const { rows } = this.table;
		for (let i = this.headerRows; i < rows.length; i++) if (!query || rows[i]!.cells.some((c) => c.toLowerCase().includes(query))) out.push(i);
		return out;
	});

	/** Positions in `visible`, and columns, that are selected. */
	readonly range = $derived.by(() => {
		const a = this.position(this.anchor.row);
		const b = this.position(this.head.row);
		return {
			top: Math.min(a, b),
			bottom: Math.max(a, b),
			left: Math.min(this.anchor.column, this.head.column),
			right: Math.max(this.anchor.column, this.head.column)
		};
	});

	/** Where a row is in the view; a row the filter hides counts as the next one shown. */
	position(row: number): number {
		const list = this.visible;
		let low = 0;
		let high = list.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (list[middle]! < row) low = middle + 1;
			else high = middle;
		}
		return Math.min(low, Math.max(list.length - 1, 0));
	}

	/** Reads the text when it is not what this model wrote. */
	sync(): void {
		const { text } = this.file;
		if (text === this.#written) return;
		const first = this.#written === undefined;
		this.table = parseTable(text, { path: this.path() });
		this.#written = text;
		this.#undo = [];
		this.#redo = [];
		this.#flags();
		if (first) {
			this.header = hasHeader(this.table.rows);
			this.anchor = this.head = { row: this.headerRows, column: 0 };
		}
	}

	#write(table: Table): void {
		this.table = table;
		this.#written = writeTable(table);
		this.file.text = this.#written;
		this.#flags();
		this.changed();
	}

	#flags(): void {
		this.canUndo = this.#undo.length > 0;
		this.canRedo = this.#redo.length > 0;
	}

	#commit(table: Table): void {
		if (this.file.readOnly) return;
		this.#undo.push(this.table);
		if (this.#undo.length > MAX_UNDO) this.#undo.shift();
		this.#redo = [];
		this.#write(table);
	}

	change(run: (rows: readonly Row[]) => Row[]): void {
		this.#commit({ ...this.table, rows: run(this.table.rows) });
	}

	setDelimiter(delimiter: string): void {
		if (delimiter !== this.table.format.delimiter) this.#commit(withDelimiter(this.table, delimiter));
	}

	undo(): void {
		const table = this.#undo.pop();
		if (!table) return;
		this.#redo.push(this.table);
		this.#write(table);
	}

	redo(): void {
		const table = this.#redo.pop();
		if (!table) return;
		this.#undo.push(this.table);
		this.#write(table);
	}

	cell(row: number, column: number): string {
		return this.table.rows[row]?.cells[column] ?? '';
	}

	/** Rows of the file that are selected. */
	selectedRows(): number[] {
		return this.visible.slice(this.range.top, this.range.bottom + 1);
	}

	/** The selection as text for the clipboard: tab-separated, as spreadsheets expect. */
	copyText(): string {
		const { left, right } = this.range;
		const quote = (c: string) => (/["\t\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
		return this.selectedRows()
			.map((r) => Array.from({ length: right - left + 1 }, (_, i) => quote(this.cell(r, left + i))).join('\t'))
			.join('\n');
	}

	/** Count, sum and average of the selected cells. */
	readonly stats = $derived.by(() => {
		const { left, right } = this.range;
		const rows = this.visible.slice(this.range.top, this.range.bottom + 1);
		if (rows.length * (right - left + 1) < 2) return undefined;
		let filled = 0;
		let numbers = 0;
		let sum = 0;
		let min = Infinity;
		let max = -Infinity;
		for (const r of rows)
			for (let c = left; c <= right; c++) {
				const text = this.cell(r, c);
				if (!text.trim()) continue;
				filled++;
				const n = numberOf(text);
				if (n === undefined) continue;
				numbers++;
				sum += n;
				min = Math.min(min, n);
				max = Math.max(max, n);
			}
		return { filled, numbers, sum, average: numbers ? sum / numbers : 0, min, max };
	});
}
