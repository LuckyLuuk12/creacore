/** Runs one database off the main thread, so a slow query neither freezes the app nor has to be waited for. */
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { Engine, importRows, insertRow, type Step, type Value, type View } from './engine';

let engine: Engine;

const calls = {
	async open(bytes: Uint8Array, journal: { label: string; steps: Step[] }[]) {
		const sql = await initSqlJs({ locateFile: () => wasmUrl });
		engine = new Engine(sql, bytes);
		engine.replay(journal);
	},
	tables: () => engine.tables(),
	count: (view: View) => engine.count(view),
	rows: (view: View, offset: number, limit: number) => engine.rows(view, offset, limit),
	value: (table: string, key: Value[], column: string) => engine.value(table, key, column),
	texts: (view: View) => engine.texts(view),
	query: (sql: string) => engine.query(sql),
	setCells: (label: string, table: string, cells: { key: Value[]; column: string; value: Value }[]) => engine.change(label, engine.setCells(table, cells)),
	deleteRows: (table: string, keys: Value[][]) => engine.change('Delete Rows', engine.deleteRows(table, keys)),
	insertRow: (table: string, values: Record<string, Value>) => engine.change('Add Row', insertRow(table, values)),
	importRows: (table: string, rows: string[][]) => engine.change('Import', importRows(table, rows)),
	undo: () => engine.undo(),
	redo: () => engine.redo(),
	save: () => engine.save()
};
export type Calls = typeof calls;

export interface Reply {
	id: number;
	result?: unknown;
	error?: string;
	/** What can be undone and redone now, and the newest step when there is a new one. */
	undo?: string;
	redo?: string;
	depth: number;
	added?: { label: string; steps: Step[] };
}

let queue: Promise<unknown> = Promise.resolve();
self.onmessage = (event: MessageEvent<{ id: number; call: keyof Calls; args: unknown[] }>) => {
	const { id, call, args } = event.data;
	queue = queue.then(async () => {
		const before = engine?.journal.length ?? 0;
		const reply: Reply = { id, depth: 0 };
		try {
			reply.result = await (calls[call] as (...a: unknown[]) => unknown)(...args);
		} catch (error) {
			reply.error = error instanceof Error ? error.message : String(error);
		}
		if (engine) {
			reply.undo = engine.canUndo;
			reply.redo = engine.canRedo;
			reply.depth = engine.journal.length;
			if (reply.depth > before && call !== 'open') reply.added = engine.journal.at(-1);
		}
		self.postMessage(reply);
	});
};
