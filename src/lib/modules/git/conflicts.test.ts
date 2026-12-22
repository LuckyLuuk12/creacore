import { expect, it } from 'vitest';
import { parseConflicts, resolveConflict, type ConflictPiece } from './conflicts';

const text = 'a\n<<<<<<< HEAD\nours 1\nours 2\n=======\ntheirs\n>>>>>>> feature/x\nb\r\n<<<<<<< HEAD\r\n||||||| 123\r\nold\r\n=======\r\nnew\r\n>>>>>>> y\r\nc';

it('finds conflicts and the text between them', () => {
	const p = parseConflicts(text);
	expect(p.map((x) => [x.kind, x.line])).toEqual([['text', 0], ['conflict', 1], ['text', 7], ['conflict', 8], ['text', 14]]);
	expect(p[1]).toMatchObject({ ours: ['ours 1', 'ours 2'], theirs: ['theirs'], base: undefined, oursName: 'HEAD', theirsName: 'feature/x' });
	expect(p[3]).toMatchObject({ ours: [], base: ['old\r'], theirs: ['new\r'], theirsName: 'y' });
});

it('replaces one conflict and leaves the rest', () => {
	const [, first, , second] = parseConflicts(text) as ConflictPiece[];
	expect(resolveConflict(text, second!, second!.theirs)).toBe('a\n<<<<<<< HEAD\nours 1\nours 2\n=======\ntheirs\n>>>>>>> feature/x\nb\r\nnew\r\nc');
	expect(resolveConflict(text, first!, [])).toMatch(/^a\nb\r\n/);
});

it('leaves half a conflict and look-alikes alone', () => {
	for (const t of ['<<<<<<< a\nx\n=======\ny', 'x\n=======\ny', '<<<<<<<< a\n=======\n>>>>>>> b', '']) expect(parseConflicts(t).filter((p) => p.kind === 'conflict')).toEqual([]);
});
