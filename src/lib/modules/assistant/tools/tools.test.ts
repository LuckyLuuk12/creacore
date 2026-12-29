import { describe, expect, it } from 'vitest';
import { parseBoard, writeBoard } from '#lib/modules/boards/canvas.ts';
import { parseTable } from '#lib/modules/tables/csv.ts';
import { emptyProject, type Asset } from '#lib/modules/video/timeline.ts';
import { changeBoard, describeBoard } from './boards';
import { changeRows, columnOf, showRows } from './tables';
import { applyChanges, linesOf, smallestEdit } from './texts';
import { Input } from './tool';
import { changeVideo, describeVideo } from './video';

const input = (values: Record<string, unknown>) => new Input(values);

describe('texts', () => {
	it('changes exactly what is meant', () => {
		expect(applyChanges('a b c', [{ old: 'b', new: '$& $1' }])).toBe('a $& $1 c');
		expect(applyChanges('a\r\nb\r\nc', [{ old: 'a\nb', new: 'x\ny' }])).toBe('x\r\ny\r\nc');
		expect(applyChanges('a a', [{ old: 'a', new: 'b', all: true }])).toBe('b b');
		expect(applyChanges('one', [{ old: 'one', new: 'two' }, { old: 'two', new: 'three' }])).toBe('three');
		expect(() => applyChanges('a a', [{ old: 'a', new: 'b' }])).toThrow(/2 times/);
		expect(() => applyChanges('a', [{ old: 'x', new: 'b' }])).toThrow(/not in the file/);
		expect(() => applyChanges('a', [{ old: '', new: 'b' }])).toThrow(/empty/);
		expect(() => applyChanges('a', [])).toThrow();
	});

	it('finds the part that differs', () => {
		expect(smallestEdit('one\ntwo\nthree', 'one\ntwelve\nthree')).toEqual({ range: [1, 2, 1, 3], newText: 'elve' });
		expect(smallestEdit('aa', 'aaa')).toEqual({ range: [0, 2, 0, 2], newText: 'a' });
		expect(smallestEdit('a\r\nb', 'a\nb')).toBeUndefined();
		for (const [a, b] of [['', 'x\ny'], ['x\ny', ''], ['abab', 'ab'], ['a\nb\n', 'b\n'], ['x', 'y']] as const) {
			const { range, newText } = smallestEdit(a, b)!;
			const lines = a.split('\n');
			const at = (l: number, c: number) => lines.slice(0, l).reduce((n, x) => n + x.length + 1, 0) + c;
			expect(a.slice(0, at(range[0], range[1])) + newText + a.slice(at(range[2], range[3]))).toBe(b);
		}
	});

	it('shows some lines', () => {
		expect(linesOf('a\nb\nc', undefined, undefined, 100)).toBe('a\nb\nc');
		expect(linesOf('a\nb\nc', 2, 2, 100)).toBe('[Lines 2 to 2 of 3]\nb');
		expect(linesOf('a\nb\nc', 1, undefined, 4)).toBe('[Lines 1 to 2 of 3]\na\nb');
		expect(linesOf('a', 9, undefined, 4)).toMatch(/only 1/);
		expect(linesOf('abcdefgh', 1, undefined, 4)).toMatch(/too long.*\nabcd$/);
	});
});

describe('boards', () => {
	it('adds, connects, changes and removes', () => {
		const first = changeBoard(parseBoard(''), input({ add: [{ name: 'a', text: 'Idea' }, { name: 'b', url: 'https://example.com' }, { group: 'All', x: -50, y: -50, width: 900, height: 600 }], connect: [{ from: 'a', to: 'b', label: 'leads to' }] }));
		expect(first.board.nodes).toHaveLength(3);
		expect(first.board.nodes[0]!.type).toBe('group');
		expect(first.lines).toHaveLength(4);
		const again = parseBoard(writeBoard(first.board));
		expect(describeBoard(again)).toMatch(/leads to/);
		const idea = again.nodes.find((n) => n.text === 'Idea')!;
		const second = changeBoard(again, input({ change: [{ id: idea.id, text: 'Better', color: 'red' }], remove: [again.nodes.find((n) => n.type === 'link')!.id] }));
		expect(second.board.nodes.find((n) => n.id === idea.id)).toMatchObject({ text: 'Better', color: '1' });
		// A line without its card is no line.
		expect(second.board.edges).toHaveLength(0);
	});

	it('refuses what is not right', () => {
		const board = parseBoard('');
		for (const bad of [{}, { add: [{}] }, { add: [{ url: 'javascript:alert(1)' }] }, { add: [{ file: '../x' }] }, { add: [{ file: '.env' }] }, { remove: ['none'] }, { change: [{ id: 'none' }] }, { connect: [{ from: 'x', to: 'y' }] }, { add: 'x' }]) expect(() => changeBoard(board, input(bad)), JSON.stringify(bad)).toThrow();
	});
});

describe('tables', () => {
	const rows = parseTable('name,age\nAnn,5\nBob,6\nCor,7', { path: 'a.csv' }).rows;

	it('changes cells, removes and adds rows by the numbers that were read', () => {
		const out = changeRows(rows, input({ set: [{ row: 4, column: 'Age', value: '8' }], delete_rows: [2], add_rows: [['Dee, D', 9]] }));
		expect(out.map((r) => r.cells)).toEqual([['name', 'age'], ['Bob', '6'], ['Cor', '8'], ['Dee, D', '9']]);
		expect(showRows(out, 2, 1)).toEqual(['2: ["Bob","6"]']);
	});

	it('refuses rows and columns that are not there', () => {
		expect(columnOf(rows, '2')).toBe(1);
		expect(() => columnOf(rows, 'none')).toThrow(/"name","age"/);
		for (const bad of [{ set: [{ row: 9, column: 1, value: '' }] }, { delete_rows: [0] }, { delete_rows: ['x'] }, { add_rows: ['x'] }]) expect(() => changeRows(rows, input(bad)), JSON.stringify(bad)).toThrow();
	});
});

describe('video edits', () => {
	const media = async (path: string) => ({ id: `asset-${path}`, path, name: path, kind: 'video', duration: 10, width: 1920, height: 1080, hasAudio: false }) as unknown as Asset;
	const steps = (...list: object[]) => list.map((s) => new Input(s as Record<string, unknown>));

	it('does steps after each other', async () => {
		const { project, lines } = await changeVideo(
			emptyProject(),
			steps({ do: 'add_media', path: 'a.mp4', name: 'a' }, { do: 'split', clip: 'a', at: 4, name: 'rest' }, { do: 'remove', clip: 'rest' }, { do: 'add_text', text: 'Hello', start: 1, seconds: 2, name: 't', y: 100 }, { do: 'come_in', clip: 't', kind: 'fade' }, { do: 'captions', captions: [{ start: 0, end: 1, text: 'Hi' }] }, { do: 'frame', width: 1080, height: 1921 }),
			media
		);
		expect(lines).toHaveLength(7);
		const text = describeVideo(project);
		expect(text).toMatch(/1080 x 192[02]/);
		expect(text).toMatch(/0s to 4s a\.mp4/);
		expect(text).toMatch(/1s to 3s text "Hello".*comes in: fade/);
		expect(text).toMatch(/0s to 1s: Hi/);
	});

	it('refuses what it does not know', async () => {
		for (const bad of [{ do: 'explode' }, { do: 'split', clip: 'none', at: 1 }, { do: 'captions', captions: [{ start: 2, end: 1, text: 'x' }] }, { do: 'add_text', text: 'x', color: 'red;x' }]) await expect(changeVideo(emptyProject(), steps(bad), media), JSON.stringify(bad)).rejects.toThrow();
		await expect(changeVideo(emptyProject(), [], media)).rejects.toThrow();
	});
});
