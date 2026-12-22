import { describe, expect, it } from 'vitest';
import type { GitChange } from '#lib/app/native-project.ts';
import { innermost, Repository, sorted } from './git-model.svelte';

const change = (path: string, index: string, worktree: string): GitChange => ({ path, index, worktree, conflict: false });

describe('several repositories', () => {
	it('finds the innermost one of a file', () => {
		const list = [{ root: 'C:\\p' }, { root: 'C:\\p\\app\\lib' }, { root: 'C:\\p\\app' }];
		expect(innermost(list, 'c:\\p\\app\\lib\\a.ts')?.root).toBe('C:\\p\\app\\lib');
		expect(innermost(list, 'C:\\p\\application\\a.ts')?.root).toBe('C:\\p');
		expect(innermost(list, 'C:\\other')).toBeUndefined();
	});

	it('puts those with something to do first in a long list', () => {
		const [a, b, c] = ['C:\\p\\a', 'C:\\p\\b', 'C:\\p\\c'].map((r) => new Repository(r)) as [Repository, Repository, Repository];
		b.status = { ahead: 1, behind: 0, ignored: [], changes: [] };
		c.status = { ahead: 0, behind: 0, ignored: [], changes: [change('C:\\p\\c\\x', '.', 'M')] };
		expect(sorted([a, b, c], '').map((r) => r.name)).toEqual(['b', 'c', 'a']);
		expect(sorted([a, b, c], 'P/a')).toEqual([a]);
	});

	it('leaves out repositories inside, which git lists as new', () => {
		const repo = new Repository('C:\\p');
		repo.status = { ahead: 0, behind: 0, ignored: [], changes: [change('C:\\p\\inner\\', '?', '?'), change('C:\\p\\inner\\a.txt', '?', '?'), change('C:\\p\\new.txt', '?', '?'), change('C:\\p\\both.txt', 'M', 'M')] };
		expect(repo.items).toHaveLength(5);
		repo.inner = ['C:\\p\\inner'];
		expect(repo.items.map((i) => i.change.path)).toEqual(['C:\\p\\new.txt', 'C:\\p\\both.txt', 'C:\\p\\both.txt']);
		expect(repo.changed).toBe(2);
	});
});
