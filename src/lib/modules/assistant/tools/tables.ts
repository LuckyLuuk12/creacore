import { columnCount, deleteRows, insertRows, parseTable, setCells, writeTable, type Row } from '#lib/modules/tables/csv.ts';
import type { Cell } from '#lib/modules/tables/sql/engine.ts';
import { statPath } from '#lib/app/native-project.ts';
import { Access } from './access';
import { never } from './files';
import { capped, number, PATH, string, type Input, type Tool } from './tool';

const TEXT = /\.(csv|tsv|tab)$/i;
const DATABASE = /\.(sqlite|sqlite3|db|db3|s3db|sl3|gpkg)$/i;
const MOST_DATABASE = 200 * 1024 * 1024;

/** Rows with their number in the file (from 1) and cells as JSON, so that commas and quotes are no question. */
export const showRows = (rows: readonly Row[], from: number, count: number) => rows.slice(from - 1, from - 1 + count).map((r, i) => `${from + i}: ${JSON.stringify(r.cells)}`);

/** A column by its number (from 1) or by its name in the first row. */
export function columnOf(rows: readonly Row[], value: unknown): number {
	const byNumber = Number(value);
	if (Number.isInteger(byNumber) && byNumber >= 1 && byNumber <= columnCount(rows) + 1) return byNumber - 1;
	const at = rows[0]?.cells.findIndex((c) => c.trim().toLowerCase() === String(value).trim().toLowerCase()) ?? -1;
	if (at < 0) throw new Error(`There is no column "${String(value)}". The first row is ${JSON.stringify(rows[0]?.cells ?? [])}.`);
	return at;
}

export function changeRows(rows: readonly Row[], input: Input): Row[] {
	let out = [...rows];
	for (const s of input.items('set')) {
		const row = s.need('row');
		if (!Number.isInteger(row) || row < 1 || row > rows.length) throw new Error(`There is no row ${row}: there are ${rows.length}.`);
		out = setCells(out, row - 1, columnOf(rows, s.values.column), [[s.text('value', '')]]);
	}
	// By the numbers the model saw, so rows go before others are added.
	const gone = new Set(input.list('delete_rows').map((n) => Number(n) - 1));
	for (const n of gone) if (!Number.isInteger(n) || n < 0 || n >= rows.length) throw new Error(`There is no row ${n + 1}: there are ${rows.length}.`);
	if (gone.size) out = deleteRows(out, gone);
	const added = input.list('add_rows');
	if (added.some((r) => !Array.isArray(r))) throw new Error('Each new row has to be a list of cells.');
	if (added.length) {
		const at = out.length;
		out = setCells(insertRows(out, at, added.length), at, 0, (added as unknown[][]).map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c)))));
	}
	return out;
}

const cellText = (cell: Cell) => (cell.type === 'null' ? null : cell.text);

/** Opens a copy in memory. Nothing that is done to it reaches the file. */
async function withDatabase<T>(full: string, signal: AbortSignal, work: (database: import('#lib/modules/tables/sql/database-model.svelte.ts').DatabaseModel) => Promise<T>): Promise<T> {
	const entry = await statPath(full).catch(() => null);
	if (!entry) throw new Error('There is no such file.');
	if (entry.size > MOST_DATABASE) throw new Error('This database is too large.');
	const { DatabaseModel } = await import('#lib/modules/tables/sql/database-model.svelte.ts');
	const database = new DatabaseModel(() => full);
	const end = () => database.dispose();
	const both = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
	both.addEventListener('abort', end, { once: true });
	try {
		await database.load();
		if (database.error) throw new Error(database.error);
		return await work(database);
	} catch (error) {
		throw both.aborted && !signal.aborted ? new Error('This took more than a minute. Ask for less.') : error;
	} finally {
		both.removeEventListener('abort', end);
		end();
	}
}

export const tableTools: Tool[] = [
	{
		name: 'read_table',
		kind: 'read',
		description: 'Reads a table: rows of a CSV or TSV file, each with its number, or the tables and columns of an SQLite database.',
		input: { type: 'object', properties: { path: PATH, from_row: number('First row, counted from 1. The first row often holds the names.'), rows: number('How many rows, 100 without it.') }, required: ['path'] },
		about: (input) => input.text('path', ''),
		async run({ app, signal }, input) {
			const access = new Access({ app, approve: never });
			const full = await access.path(input.text('path'));
			if (DATABASE.test(full)) {
				return withDatabase(full, signal, async (database) => {
					const out: string[] = [];
					for (const table of database.tables) out.push(`${table.kind} ${table.name} (${await database.call('count', { table: table.name })} rows): ${table.columns.map((c) => `${c.name} ${c.type}${c.primary ? ' primary key' : ''}`.trim()).join(', ')}`);
					return capped(out.join('\n') || 'The database has no tables.');
				});
			}
			if (!TEXT.test(full)) throw new Error('Only .csv, .tsv and SQLite files can be read as a table.');
			const { rows } = parseTable(await access.needText(full), { path: full });
			const from = Math.max(1, Math.round(input.number('from_row') ?? 1));
			const count = Math.min(2000, Math.max(1, Math.round(input.number('rows') ?? 100)));
			return capped(`${rows.length} rows, ${columnCount(rows)} columns\n${showRows(rows, from, count).join('\n')}`);
		}
	},
	{
		name: 'query_database',
		kind: 'read',
		description: 'Runs SQL on a copy of an SQLite database and gives the rows. The file never changes.',
		input: { type: 'object', properties: { path: PATH, sql: string('SQL for SQLite, such as SELECT name FROM people LIMIT 20') }, required: ['path', 'sql'] },
		about: (input) => input.text('sql', ''),
		async run({ app, signal }, input) {
			const access = new Access({ app, approve: never });
			const full = await access.path(input.text('path'));
			if (!DATABASE.test(full)) throw new Error('This is no SQLite database.');
			return withDatabase(full, signal, async (database) => {
				const result = await database.call('query', input.text('sql'));
				if (!result.columns.length) return 'It gave no rows.';
				const rows = result.cells.slice(0, 500).map((r) => JSON.stringify(r.map(cellText)));
				return capped(`${JSON.stringify(result.columns)}\n${rows.join('\n')}${result.more || result.cells.length > 500 ? '\n[There are more rows.]' : ''}`);
			});
		}
	},
	{
		name: 'edit_table',
		kind: 'edit',
		description: 'Changes a CSV or TSV file: sets cells, deletes rows and adds rows at the end. Row numbers are those read_table gives.',
		input: {
			type: 'object',
			properties: {
				path: PATH,
				set: { type: 'array', items: { type: 'object', properties: { row: number('Number of the row.'), column: string('Name in the first row, or number from 1.'), value: string('New text of the cell.') }, required: ['row', 'column', 'value'] } },
				delete_rows: { type: 'array', items: { type: 'number' } },
				add_rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } }
			},
			required: ['path']
		},
		about: (input) => input.text('path', ''),
		async run(context, input) {
			const access = new Access(context);
			const full = await access.path(input.text('path'));
			if (!TEXT.test(full)) throw new Error('Only .csv and .tsv files can be changed this way.');
			const before = await access.needText(full);
			const table = parseTable(before, { path: full });
			return access.write(full, before, writeTable({ ...table, rows: changeRows(table.rows, input) }));
		}
	}
];
