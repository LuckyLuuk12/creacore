import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { affinity, cellOf, Engine, importRows, insertRow, keyword, problemWith, valueOf } from './engine';

let sql: SqlJsStatic;
beforeAll(async () => {
	sql = await initSqlJs();
});

const made = (script: string) => {
	const engine = new Engine(sql, new Uint8Array());
	engine.query(script);
	return engine;
};
const texts = (e: Engine, table: string) => e.rows({ table }, 0, 100).cells.map((r) => r.map((c) => c.text));
const people = "CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT NOT NULL, age INT); INSERT INTO people VALUES (1, 'Ada', 36), (2, 'Bo', NULL), (9007199254740993, 'Big', 1);";

describe('reading', () => {
	it('lists tables with their keys, and pages, filters and sorts', () => {
		const e = made(`${people} CREATE TABLE pairs (a TEXT, b TEXT, PRIMARY KEY (b, a)) WITHOUT ROWID; CREATE VIEW old AS SELECT * FROM people WHERE age > 30; CREATE TABLE odd (rowid TEXT);`);
		expect(e.tables().map((t) => [t.name, t.kind, t.key])).toEqual([
			['odd', 'table', ['_rowid_']],
			['pairs', 'table', ['b', 'a']],
			['people', 'table', ['rowid']],
			['old', 'view', []]
		]);
		expect(e.count({ table: 'people' })).toBe(3);
		expect(e.count({ table: 'people', filter: 'AD' })).toBe(1);
		expect(e.rows({ table: 'people', sort: { column: 'name', descending: true } }, 0, 1).cells[0]![1]!.text).toBe('Bo');
		expect(texts(e, 'old')).toEqual([['1', 'Ada', '36']]);
	});

	it('keeps whole 64-bit numbers', () => {
		const e = made(people);
		const { cells, keys } = e.rows({ table: 'people' }, 2, 1);
		expect(cells[0]![0]!.text).toBe('9007199254740993');
		e.change('Edit', e.setCells('people', [{ key: keys[0]!, column: 'name', value: 'Bigger' }]));
		expect(texts(e, 'people')[2]).toEqual(['9007199254740993', 'Bigger', '1']);
	});

	it('refuses what is not a database', () => {
		expect(problemWith(new TextEncoder().encode('hello'))).toMatch(/not an SQLite/);
		expect(() => new Engine(sql, new Uint8Array(200))).toThrow(/not an SQLite/);
	});
});

describe('changing', () => {
	it('undoes and redoes anything, also statements a person wrote', () => {
		const e = made(people);
		e.change('Add Row', insertRow('people', { name: 'Cy' }));
		const { wrote, changed } = e.query('DELETE FROM people WHERE id < 3; DROP TABLE people');
		expect([wrote, changed]).toEqual([true, 2]);
		expect(e.tables()).toEqual([]);
		e.undo();
		expect(e.count({ table: 'people' })).toBe(4);
		e.undo();
		expect(e.count({ table: 'people' })).toBe(3);
		e.redo();
		e.redo();
		expect(e.tables()).toEqual([]);
		expect(e.canRedo).toBeUndefined();
	});

	it('keeps nothing of a step that fails halfway', () => {
		const e = made(people);
		expect(() => e.query("UPDATE people SET age = 5; INSERT INTO people (name) VALUES (NULL)")).toThrow(/NOT NULL/);
		expect(texts(e, 'people')[0]).toEqual(['1', 'Ada', '36']);
		expect(() => e.change('Delete', e.deleteRows('people', [[1n], [77n]]))).toThrow(/not there/);
		expect(e.count({ table: 'people' })).toBe(3);
		expect(e.journal).toHaveLength(1);
	});

	it('does not count reading as a change, and refuses transactions', () => {
		const e = made(people);
		expect(e.query('SELECT * FROM people', 2)).toMatchObject({ columns: ['id', 'name', 'age'], more: true, wrote: false });
		expect(e.query('PRAGMA user_version').wrote).toBe(false);
		expect(e.query('PRAGMA user_version = 4').wrote).toBe(true);
		expect(() => e.query('/* x */ COMMIT')).toThrow(/transactions/);
		expect(() => e.query('-- nothing')).toThrow(/nothing to run/);
		expect(e.journal).toHaveLength(2);
	});

	it('saves, goes on after saving, and can do everything again from the file', () => {
		const e = made(people);
		const file = e.save();
		expect(e.canUndo).toBeUndefined();
		e.change('Delete', e.deleteRows('people', [[1n]]));
		e.query("INSERT INTO people (name) VALUES ('Di')");
		const again = new Engine(sql, file);
		again.replay(e.journal);
		expect(texts(again, 'people')).toEqual(texts(e, 'people'));
		expect(texts(new Engine(sql, e.save()), 'people')).toHaveLength(3);
	});

	it('opens files in write-ahead mode and leaves them in it', () => {
		const file = made(people).save();
		file[18] = file[19] = 2;
		const e = new Engine(sql, file);
		expect(e.count({ table: 'people' })).toBe(3);
		expect([...e.save().subarray(18, 20)]).toEqual([2, 2]);
	});
});

it('reads typed text as the column would', () => {
	expect(affinity('VARCHAR(20)')).toBe('text');
	expect(affinity('DECIMAL(10,5)')).toBe('numeric');
	expect(valueOf('12', { type: '' }, 'integer')).toBe(12n);
	expect(valueOf('12', { type: '' }, 'text')).toBe('12');
	expect(valueOf('1.5', { type: 'ANY' }, 'real')).toBe(1.5);
	expect(cellOf(2)).toEqual({ type: 'real', text: '2.0' });
	expect(keyword('  -- a\n/* b */ select 1')).toBe('SELECT');
});

it('imports rows without losing what looks like a number', () => {
	const e = new Engine(sql, new Uint8Array());
	e.change('Import', importRows('t "1"', [['id', 'code', 'Id', ''], ['1', '007', '1.50', 'x'], ['2', '+31', '', '']]));
	expect(e.tables()[0]!.columns.map((c) => [c.name, c.type])).toEqual([['id', 'INTEGER'], ['code', 'TEXT'], ['Id 2', 'REAL'], ['Column 4', 'TEXT']]);
	expect(texts(e, 't "1"')).toEqual([['1', '007', '1.5', 'x'], ['2', '+31', 'NULL', 'NULL']]);
	expect(e.texts({ table: 't "1"' })[2]).toEqual(['2', '+31', '', '']);
});
