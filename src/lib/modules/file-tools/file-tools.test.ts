import { expect, it } from 'vitest';
import { DEFAULT_RULE, planNames, renameSteps, type RenameItem } from './rename';
import { buildUsage } from './scan';

const item = (name: string, isDir = false): RenameItem => ({ dir: 'C:\\Trip\\', name, isDir, modified: new Date(2026, 6, 5).getTime() });
const names = (items: RenameItem[], rule: object, taken: string[] = []) => planNames(items, { ...DEFAULT_RULE, ...rule }, new Map([['C:\\Trip\\', taken]]));

it('builds new names', () => {
	const files = [item('IMG_001.JPG'), item('img_002.jpg'), item('my.folder', true)];
	expect(names(files, { find: 'img_', replace: 'a$1' }).map((n) => n.name)).toEqual(['a$1001.JPG', 'a$1002.jpg', 'my.folder']);
	expect(names(files, { find: '(\\d+)', regex: true, replace: '<$1>' })[0]).toMatchObject({ name: 'IMG_<001>.JPG', error: expect.stringContaining('Not allowed') });
	expect(names(files, { pattern: '{folder} {date} {n:3}', start: 9, extension: 'lower' }).map((n) => n.name)).toEqual(['Trip 2026-07-05 009.jpg', 'Trip 2026-07-05 010.jpg', 'Trip 2026-07-05 011']);
	expect(names([item('hello big-world.txt')], { letters: 'title' })[0]!.name).toBe('Hello Big-World.txt');
	expect(() => names(files, { find: '(', regex: true })).toThrow();
});

it('finds names that clash', () => {
	const files = [item('a.txt'), item('b.txt')];
	expect(names(files, { pattern: 'x' }).map((n) => n.error)).toEqual(['Two files would get this name', 'Two files would get this name']);
	expect(names([item('a.txt')], { pattern: 'C' }, ['a.txt', 'c.TXT'])[0]!.error).toMatch(/already/);
	expect(names([item('a.txt')], { letters: 'upper' }, ['a.txt'])[0]).toEqual({ name: 'A.txt', error: undefined });
	expect(names([item('a.txt')], { find: 'a' })[0]!.name).toBe('.txt');
});

it('orders renames so that no name is in the way', () => {
	const run = (pairs: [string, string][], files: string[]) => {
		const disk = new Map(files.map((f) => [f, f]));
		for (const s of renameSteps(pairs.map(([from, to]) => ({ from, to })), (p) => `${p}.tmp`)) {
			if (disk.has(s.to)) throw new Error(`${s.to} exists`);
			disk.set(s.to, disk.get(s.from)!);
			disk.delete(s.from);
		}
		return Object.fromEntries(disk);
	};
	expect(run([['1', '2'], ['2', '3'], ['3', '4']], ['1', '2', '3'])).toEqual({ 2: '1', 3: '2', 4: '3' });
	expect(run([['a', 'b'], ['b', 'a'], ['c', 'd']], ['a', 'b', 'c'])).toEqual({ b: 'a', a: 'b', d: 'c' });
	expect(run([['a', 'b'], ['b', 'c'], ['c', 'a']], ['a', 'b', 'c'])).toEqual({ b: 'a', c: 'b', a: 'c' });
});

it('adds up folders', () => {
	const { tree, largest } = buildUsage('r', [{ path: 'a/b/x', size: 5 }, { path: 'a/y', size: 2 }, { path: 'c/z', size: 9 }, { path: 'w', size: 1 }], 2);
	expect(tree).toMatchObject({ size: 17, files: 4, folders: [{ name: 'c', size: 9 }, { name: 'a', size: 7, files: 2, folders: [{ name: 'b', size: 5 }] }] });
	expect(largest.map((f) => f.path)).toEqual(['c/z', 'a/b/x']);
});
