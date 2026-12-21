import { describe, expect, it } from 'vitest';
import { clean, lettersOf } from './web-git';

describe('web git', () => {
	it('reads status matrix rows as porcelain letters', () => {
		// [HEAD, WORKDIR, STAGE]
		expect(lettersOf(1, 1, 1)).toBeUndefined();
		expect(lettersOf(0, 2, 0)).toEqual({ index: '?', worktree: '?' });
		expect(lettersOf(0, 2, 2)).toEqual({ index: 'A', worktree: '.' });
		expect(lettersOf(0, 2, 3)).toEqual({ index: 'A', worktree: 'M' });
		expect(lettersOf(1, 2, 1)).toEqual({ index: '.', worktree: 'M' });
		expect(lettersOf(1, 2, 2)).toEqual({ index: 'M', worktree: '.' });
		expect(lettersOf(1, 2, 3)).toEqual({ index: 'M', worktree: 'M' });
		expect(lettersOf(1, 0, 1)).toEqual({ index: '.', worktree: 'D' });
		expect(lettersOf(1, 0, 0)).toEqual({ index: 'D', worktree: '.' });
		// Removed from the index but still on disk.
		expect(lettersOf(1, 1, 0)).toEqual({ index: 'D', worktree: '?' });
	});

	it('cleans the paths isomorphic-git joins', () => {
		expect(clean('/Browser Storage/repo/.')).toBe('/Browser Storage/repo');
		expect(clean('/Browser Storage/repo/./.git//index')).toBe('/Browser Storage/repo/.git/index');
		expect(clean('/Browser Storage/repo/a/../b')).toBe('/Browser Storage/repo/b');
		expect(clean('/Browser Storage/..')).toBe('/');
	});
});
