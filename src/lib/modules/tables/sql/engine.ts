import { locale, t } from '#lib/i18n/index.ts';
import type { BindParams, Database, SqlJsStatic, Statement } from 'sql.js';

export type Value = null | number | bigint | string | Uint8Array;

/** A value as the grid shows it. Long texts are cut; `value()` has the whole. */
export interface Cell {
	type: 'null' | 'integer' | 'real' | 'text' | 'blob';
	text: string;
	cut?: boolean;
}

export interface Column {
	name: string;
	type: string;
	notNull: boolean;
	hasDefault: boolean;
	/** Position in the primary key from 1, or 0. */
	primary: number;
	generated: boolean;
}

export interface TableInfo {
	name: string;
	kind: 'table' | 'view';
	columns: Column[];
	/** What names one row: `rowid` or the primary key's columns; empty when rows cannot be changed. */
	key: string[];
	sql: string;
}

export interface View {
	table: string;
	filter?: string;
	sort?: { column: string; descending: boolean };
}

export interface Rows {
	cells: Cell[][];
	keys: Value[][];
}

/** One statement, run once for each list of values. */
export interface Step {
	sql: string;
	values?: Value[][];
	/** Each run has to change exactly one row; anything else undoes all of it. */
	one?: boolean;
}

export interface QueryResult {
	columns: string[];
	cells: Cell[][];
	/** More rows than are shown. */
	more: boolean;
	changed: number;
	/** True when it changed the database, so it can be undone. */
	wrote: boolean;
	milliseconds: number;
}

const LONGEST = 1000;
/** The name of the step for statements typed by a person. */
const RUN_SQL = 'Run SQL';
export const QUERY_ROWS = 10_000;
const MAGIC = 'SQLite format 3\0';

export const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

export function cellOf(value: Value): Cell {
	if (value === null) return { type: 'null', text: 'NULL' };
	if (value instanceof Uint8Array) return { type: 'blob', text: t(`${value.length.toLocaleString(locale())} bytes`) };
	if (typeof value === 'bigint') return { type: 'integer', text: String(value) };
	if (typeof value === 'number') return { type: 'real', text: Number.isInteger(value) && Math.abs(value) < 1e15 ? value.toFixed(1) : String(value) };
	return value.length > LONGEST ? { type: 'text', text: value.slice(0, LONGEST), cut: true } : { type: 'text', text: value };
}

/** What SQLite makes of text written to a column of this type (sqlite.org/datatype3.html, 3.1). */
export function affinity(type: string): 'integer' | 'text' | 'blob' | 'real' | 'numeric' {
	const t = type.toUpperCase();
	if (t.includes('INT')) return 'integer';
	if (/CHAR|CLOB|TEXT/.test(t)) return 'text';
	if (!t || t.includes('BLOB') || t === 'ANY') return 'blob';
	if (/REAL|FLOA|DOUB/.test(t)) return 'real';
	return 'numeric';
}

/** Typed text as a value. Columns that convert text themselves get the text; others keep the kind of value they had. */
export function valueOf(text: string, column: Pick<Column, 'type'>, before?: Cell['type']): Value {
	if (affinity(column.type) !== 'blob' || (before !== 'integer' && before !== 'real')) return text;
	if (/^[+-]?\d+$/.test(text.trim())) return BigInt.asIntN(64, BigInt(text.trim())) === BigInt(text.trim()) ? BigInt(text.trim()) : text;
	const n = Number(text);
	return text.trim() && Number.isFinite(n) ? n : text;
}

/** The first word of a statement, past comments. */
export function keyword(sql: string): string {
	return (
		sql
			.replace(/^(\s+|--[^\n]*(\n|$)|\/\*[\s\S]*?(\*\/|$))+/, '')
			.match(/^[a-z]+/i)?.[0]
			?.toUpperCase() ?? ''
	);
}

/** Undo rests on savepoints, which these would end; the others need files this copy does not have. */
const REFUSED: Record<string, string> = Object.fromEntries([
	...['BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE'].map((k) => [k, 'Leave out transactions: everything run here is one step that Undo takes back.']),
	...['ATTACH', 'DETACH'].map((k) => [k, 'Other database files cannot be attached here.']),
	['VACUUM', 'VACUUM cannot run here.']
]);

/** Null when the bytes can be opened. A file of no bytes is a new database. */
export function problemWith(bytes: Uint8Array): string | null {
	if (!bytes.length) return null;
	const head = new TextDecoder('latin1').decode(bytes.subarray(0, 16));
	return head === MAGIC && bytes.length >= 100 ? null : 'This is not an SQLite database, or it is encrypted.';
}

/**
 * An SQLite database in memory. Every change is a savepoint, so undo is
 * exact whatever a statement did; what was done is also kept as a list, to
 * redo it, or to do it again after a query was stopped.
 */
export class Engine {
	#db!: Database;
	#done: { label: string; steps: Step[] }[] = [];
	#undone: { label: string; steps: Step[] }[] = [];
	#wal = false;

	constructor(
		private readonly sql: SqlJsStatic,
		bytes: Uint8Array
	) {
		const problem = problemWith(bytes);
		if (problem) throw new Error(problem);
		const copy = bytes.slice();
		// Write-ahead logging needs shared memory. With an empty log the file itself is complete, so only the mark is changed, and put back on save.
		this.#wal = copy.length > 100 && copy[18] === 2 && copy[19] === 2;
		if (this.#wal) copy[18] = copy[19] = 1;
		this.#open(copy);
	}

	#open(bytes: Uint8Array): void {
		this.#db = new this.sql.Database(bytes.length ? bytes : undefined);
		this.#prepare();
		// Damage shows here instead of halfway through.
		this.#all('SELECT count(*) FROM sqlite_schema');
	}

	#prepare(): void {
		this.#db.exec('PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF; PRAGMA journal_mode = MEMORY;');
	}

	close(): void {
		this.#db.close();
	}

	#all(sql: string, values: Value[] = []): Value[][] {
		const statement = this.#db.prepare(sql, values as BindParams);
		try {
			const out: Value[][] = [];
			while (statement.step()) out.push(row(statement));
			return out;
		} finally {
			statement.free();
		}
	}

	tables(): TableInfo[] {
		return this.#all("SELECT name, type, coalesce(sql, '') FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name COLLATE NOCASE").map(([n, kind, sql]) => {
			const name = String(n);
			let columns: Column[] = [];
			try {
				columns = this.#all('SELECT name, type, "notnull", dflt_value IS NOT NULL, pk, hidden FROM pragma_table_xinfo(?) WHERE hidden <> 1', [name]).map((c) => ({
					name: String(c[0]),
					type: String(c[1]),
					notNull: Number(c[2]) === 1,
					hasDefault: Number(c[3]) === 1,
					primary: Number(c[4]),
					generated: Number(c[5]) > 1
				}));
			} catch {
				// A view of a table that is gone, or a virtual table whose module is missing.
			}
			return { name, kind: kind as TableInfo['kind'], columns, key: kind === 'table' && columns.length ? this.#key(name, columns) : [], sql: String(sql) };
		});
	}

	#key(name: string, columns: Column[]): string[] {
		const taken = new Set(columns.map((c) => c.name.toLowerCase()));
		for (const id of ['rowid', '_rowid_', 'oid']) {
			if (taken.has(id)) continue;
			try {
				this.#all(`SELECT ${id} FROM ${quote(name)} LIMIT 0`);
				return [id];
			} catch {
				break;
			}
		}
		return columns
			.filter((c) => c.primary)
			.sort((a, b) => a.primary - b.primary)
			.map((c) => c.name);
	}

	#table(name: string): TableInfo {
		const table = this.tables().find((t) => t.name === name);
		if (!table) throw new Error(`There is no table "${name}" any more.`);
		return table;
	}

	#where(table: TableInfo, filter: string | undefined): { sql: string; values: Value[] } {
		const text = filter?.trim();
		if (!text || !table.columns.length) return { sql: '', values: [] };
		return { sql: ` WHERE ${table.columns.map((c) => `instr(lower(CAST(${quote(c.name)} AS TEXT)), lower(?1))`).join(' OR ')}`, values: [text] };
	}

	count(view: View): number {
		const where = this.#where(this.#table(view.table), view.filter);
		return Number(this.#all(`SELECT count(*) FROM ${quote(view.table)}${where.sql}`, where.values)[0]![0]);
	}

	rows(view: View, offset: number, limit: number): Rows {
		const table = this.#table(view.table);
		const where = this.#where(table, view.filter);
		// The key last, so that equal values keep one order from page to page.
		const order = [...(view.sort ? [`${quote(view.sort.column)}${view.sort.descending ? ' DESC' : ''}`] : []), ...(view.sort ? table.key.map(quote) : [])];
		const list = [...table.key.map(quote), ...table.columns.map((c) => quote(c.name))].join(', ');
		const found = this.#all(`SELECT ${list || '*'} FROM ${quote(view.table)}${where.sql}${order.length ? ` ORDER BY ${order.join(', ')}` : ''} LIMIT ${Math.floor(limit)} OFFSET ${Math.floor(offset)}`, where.values);
		const n = table.key.length;
		return { cells: found.map((r) => r.slice(n).map(cellOf)), keys: found.map((r) => r.slice(0, n)) };
	}

	/** The whole value of one cell. */
	value(name: string, key: Value[], column: string): Value {
		const table = this.#table(name);
		return this.#all(`SELECT ${quote(column)} FROM ${quote(name)} WHERE ${same(table.key)}`, key)[0]?.[0] ?? null;
	}

	/** All rows as text, for a CSV file. */
	texts(view: View): string[][] {
		const table = this.#table(view.table);
		const where = this.#where(table, view.filter);
		const order = view.sort ? ` ORDER BY ${quote(view.sort.column)}${view.sort.descending ? ' DESC' : ''}` : '';
		return [table.columns.map((c) => c.name), ...this.#all(`SELECT ${table.columns.map((c) => quote(c.name)).join(', ')} FROM ${quote(view.table)}${where.sql}${order}`, where.values).map((r) => r.map(textOf))];
	}

	// ---- changes ------------------------------------------------------------------

	get canUndo(): string | undefined {
		return this.#done.at(-1)?.label;
	}
	get canRedo(): string | undefined {
		return this.#undone.at(-1)?.label;
	}
	/** What was changed since the file was read or saved. */
	get journal(): readonly { label: string; steps: Step[] }[] {
		return this.#done;
	}

	change(label: string, steps: Step[]): void {
		this.#within(label, steps, () => {
			for (const step of steps) {
				const statement = this.#db.prepare(step.sql);
				try {
					for (const values of step.values ?? [[]]) {
						statement.run(values as BindParams);
						if (step.one && this.#db.getRowsModified() !== 1) throw new Error('This row is not there any more, or is not the only one with this key.');
					}
				} finally {
					statement.free();
				}
			}
		});
		this.#undone = [];
	}

	/** Runs `work` in a savepoint; it is only kept, and can only be undone, as a whole. */
	#within<T>(label: string, steps: Step[], work: () => T, keep: (result: T) => boolean = () => true): T {
		const name = `cc_${this.#done.length}`;
		this.#db.exec(`SAVEPOINT ${name}`);
		try {
			const result = work();
			if (keep(result)) this.#done.push({ label, steps });
			else this.#db.exec(`RELEASE ${name}`);
			return result;
		} catch (error) {
			this.#db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
			throw error;
		}
	}

	undo(): void {
		const last = this.#done.pop();
		if (!last) return;
		const name = `cc_${this.#done.length}`;
		this.#db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
		this.#undone.push(last);
	}

	redo(): void {
		const next = this.#undone.pop();
		if (!next) return;
		const rest = this.#undone;
		this.replay([next]);
		this.#undone = rest;
	}

	replay(entries: readonly { label: string; steps: Step[] }[]): void {
		for (const { label, steps } of entries) {
			if (label === RUN_SQL) this.query(steps[0]!.sql);
			else this.change(label, steps);
		}
	}

	/** Runs what a person wrote. Several statements are one step; the last one that gives rows is shown. */
	query(sql: string, limit = QUERY_ROWS): QueryResult {
		const started = performance.now();
		const out: QueryResult = { columns: [], cells: [], more: false, changed: 0, wrote: false, milliseconds: 0 };
		const total = () => Number(this.#all('SELECT total_changes()')[0]![0]);
		this.#within(
			RUN_SQL,
			[{ sql }],
			() => {
				const before = total();
				let any = false;
				for (const statement of this.#db.iterateStatements(sql)) {
					const word = keyword(statement.getSQL());
					if (REFUSED[word]) throw new Error(REFUSED[word]);
					any = true;
					if (!['SELECT', 'VALUES', 'EXPLAIN', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(word) && !(word === 'PRAGMA' && !statement.getSQL().includes('='))) out.wrote = true;
					const columns = statement.getColumnNames();
					const cells: Cell[][] = [];
					let more = false;
					while (statement.step()) {
						// Statements that write run to their end; reading may stop early.
						if (cells.length < limit) cells.push(row(statement).map(cellOf));
						else {
							more = true;
							if (word === 'SELECT' || word === 'VALUES') break;
						}
					}
					if (columns.length) Object.assign(out, { columns, cells, more });
				}
				if (!any) throw new Error('There is nothing to run.');
				out.changed = total() - before;
				if (out.changed) out.wrote = true;
			},
			() => out.wrote
		);
		if (out.wrote) this.#undone = [];
		out.milliseconds = performance.now() - started;
		return out;
	}

	/** The database as a file. Undo starts anew from here. */
	save(): Uint8Array {
		if (this.#done.length) this.#db.exec('RELEASE cc_0');
		this.#done = [];
		this.#undone = [];
		const bytes = this.#db.export();
		// Exporting closes and opens it, which forgets the settings.
		this.#prepare();
		if (this.#wal && bytes.length > 100) bytes[18] = bytes[19] = 2;
		return bytes;
	}

	// ---- steps for the grid -------------------------------------------------------

	/** Sets cells; each is a row's key, a column and a value. */
	setCells(name: string, cells: { key: Value[]; column: string; value: Value }[]): Step[] {
		const { key } = this.#table(name);
		return cells.map((c) => ({ sql: `UPDATE ${quote(name)} SET ${quote(c.column)} = ? WHERE ${same(key)}`, values: [[c.value, ...c.key]], one: true }));
	}

	deleteRows(name: string, keys: Value[][]): Step[] {
		return [{ sql: `DELETE FROM ${quote(name)} WHERE ${same(this.#table(name).key)}`, values: keys, one: true }];
	}
}

/** Columns left out get their default. */
export function insertRow(table: string, values: Record<string, Value>): Step[] {
	const names = Object.keys(values);
	if (!names.length) return [{ sql: `INSERT INTO ${quote(table)} DEFAULT VALUES` }];
	return [{ sql: `INSERT INTO ${quote(table)} (${names.map(quote).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values: [names.map((n) => values[n]!)] }];
}

/** A new table from rows of text, the first being the titles. Types are chosen so that no text is lost. */
export function importRows(name: string, rows: readonly (readonly string[])[]): Step[] {
	const [head = [], ...body] = rows;
	const width = Math.max(1, ...rows.map((r) => r.length));
	const used = new Set<string>();
	const columns = Array.from({ length: width }, (_, i) => {
		const base = head[i]?.trim() || `Column ${i + 1}`;
		let title = base;
		for (let n = 2; used.has(title.toLowerCase()); n++) title = `${base} ${n}`;
		used.add(title.toLowerCase());
		const cells = body.map((r) => r[i] ?? '').filter((c) => c !== '');
		// "007" and "+31" are not numbers to lose digits of, and larger ones would be rounded.
		const type = !cells.length ? 'TEXT' : cells.every((c) => /^(0|-?[1-9]\d{0,17})$/.test(c)) ? 'INTEGER' : cells.every((c) => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(c) && c.replace(/\D/g, '').length <= 15) ? 'REAL' : 'TEXT';
		return { title, type };
	});
	return [
		{ sql: `CREATE TABLE ${quote(name)} (${columns.map((c) => `${quote(c.title)} ${c.type}`).join(', ')})` },
		...(body.length ? [{ sql: `INSERT INTO ${quote(name)} VALUES (${columns.map(() => '?').join(', ')})`, values: body.map((r) => columns.map((_, i) => (r[i] ? r[i]! : null))) }] : [])
	];
}

const same = (key: string[]) => {
	if (!key.length) throw new Error('Rows of this table have no key, so they cannot be changed here.');
	return key.map((k) => `${quote(k)} IS ?`).join(' AND ');
};
const row = (statement: Statement) => (statement as unknown as { get(values: null, config: { useBigInt: boolean }): Value[] }).get(null, { useBigInt: true });
const textOf = (v: Value) => (v === null ? '' : v instanceof Uint8Array ? `x'${Array.from(v, (b) => b.toString(16).padStart(2, '0')).join('')}'` : typeof v === 'number' ? cellOf(v).text : String(v));
