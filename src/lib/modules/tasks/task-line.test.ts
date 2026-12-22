import { describe, expect, it } from 'vitest';
import { parseNote } from '#lib/modules/notes/parse.ts';
import { columnOf, defaultColumns, freeStatus, isDone, readColumns } from './columns';
import { addToBody, appendTask, bodyOf, dueGroup, editLine, linkNumbers, linkTo, removeTask, setBody, setDone, setDue, setNumber, setPriority, setStatus, setTag, setText } from './task-line';

describe('a task line', () => {
	it('changes only the status', () => {
		expect(setStatus('  - [ ] a [x] b', 'x')).toBe('  - [x] a [x] b');
		expect(setStatus('no task', 'x')).toBe('no task');
	});
	it('sets, changes and removes a date', () => {
		expect(setDue('- [ ] a', '2026-01-02')).toBe('- [ ] a 📅 2026-01-02');
		expect(setDue('- [ ] a 📅 2026-01-02 #b', '2026-03-04')).toBe('- [ ] a 📅 2026-03-04 #b');
		expect(setDue('- [ ] a [due:: 2026-01-02] c', undefined)).toBe('- [ ] a c');
		expect(setDue('- [ ] due:2026-01-02', '2026-01-03')).toBe('- [ ] due:2026-01-03');
	});
	it('sets priority, number and the day it was done', () => {
		expect(setPriority('- [ ] a ⏫ #b', 3)).toBe('- [ ] a 🔽 #b');
		expect(setPriority('- [ ] a ⏫ #b', undefined)).toBe('- [ ] a #b');
		expect(setNumber('- [ ] a', 4)).toBe('- [ ] a 🆔 4');
		expect(setNumber('- [ ] a 🆔 4 b', 5)).toBe('- [ ] a 🆔 5 b');
		expect(setDone(setDone('- [x] a', '2026-01-02'), undefined)).toBe('- [x] a');
	});
	it('changes the text and keeps the rest', () => {
		expect(setText('\t* [/] old #x 🆔 4 ⏫ 📅 2026-01-02', 'new\n#y')).toBe('\t* [/] new #y 🆔 4 ⏫ 📅 2026-01-02');
		expect(setText('- [ ] old', '  ')).toBe('- [ ] old');
		expect(setTag('a #home b', 'home', false)).toBe('a b');
		expect(setTag('a #homework', 'home', true)).toBe('a #homework #home');
		expect(setTag('a #homework', 'home', false)).toBe('a #homework');
	});
	it('groups by date', () => {
		expect(['2026-12-30', '2026-12-31', '2027-01-06', '2027-01-07', undefined].map((d) => dueGroup(d, '2026-12-31'))).toEqual(['Late', 'Today', 'This week', 'Later', 'No date']);
	});
});

describe('a task in its note', () => {
	const first = (text: string) => parseNote(text).tasks[0]!;
	const body = (text: string) => bodyOf(text.split(/\r?\n/), first(text));

	it('reads and writes descriptions', () => {
		const note = '# T\n- [ ] a\n- [ ] b\n';
		const text = setBody(note, first(note), 'One\n\n- [ ] sub\n  deep\n');
		expect(text).toBe('# T\n- [ ] a\n  One\n\n  - [ ] sub\n    deep\n- [ ] b\n');
		expect(body(text)).toBe('One\n\n- [ ] sub\n  deep');
		expect(setBody(text, first(text), '')).toBe(note);
	});
	it('keeps line endings and the indent of the note', () => {
		const note = '- [ ] a\r\n\told\r\nend';
		expect(setBody(note, first(note), 'new\nline')).toBe('- [ ] a\r\n\tnew\r\n\tline\r\nend');
		expect(editLine(note, 0, (l) => setStatus(l, 'x'))).toBe('- [x] a\r\n\told\r\nend');
		expect(setBody('1. [ ] a', { line: 0, end: 1 }, 'b')).toBe('1. [ ] a\n   b');
	});
	it('adds to a description, and removes a task with it', () => {
		expect(addToBody('', '[[a]]')).toBe('[[a]]');
		expect(addToBody('Text', '- [ ] a')).toBe('Text\n\n- [ ] a');
		expect(addToBody('- [ ] a', '- [ ] b')).toBe('- [ ] a\n- [ ] b');
		const note = '- [ ] a\n  text\n- [ ] b';
		expect(removeTask(note, first(note))).toBe('- [ ] b');
	});
	it('links to tasks and files', () => {
		expect(linkNumbers('#1 see #2, `#1` a#1 #99\n```\n#1\n```', (n) => n < 9)).toBe('[#1](#task-1) see [#2](#task-2), `#1` a#1 #99\n```\n#1\n```');
		expect([linkTo('a/B.md'), linkTo('src/x.ts')]).toEqual(['[[a/B]]', '[[src/x.ts]]']);
	});
	it('adds a task at the end', () => {
		expect(appendTask('', '- [ ] a')).toBe('- [ ] a\n');
		expect(appendTask('# Tasks\n', '- [ ] a', 'x\ny')).toBe('# Tasks\n\n- [ ] a\n  x\n  y\n');
		expect(appendTask('- [ ] a\n  text\n\n', '- [ ] b')).toBe('- [ ] a\n  text\n- [ ] b\n');
	});
});

describe('columns', () => {
	it('starts with four and reads its own', () => {
		expect(defaultColumns().map((c) => c.name)).toEqual(['To Do', 'Doing', 'Reviewing', 'Done']);
		expect(readColumns('junk')).toEqual(defaultColumns());
		expect(readColumns([{ status: 'X' }, { status: 'x' }, { status: ']' }, { status: 'ab' }, { status: 'q', name: ' Q ', color: 'url(x)' }])).toEqual([
			{ status: 'x', name: 'Done', color: '#a371f7', done: true },
			{ status: 'q', name: 'Q', color: '#8b949e' }
		]);
	});
	it('knows other statuses', () => {
		expect(columnOf('-', defaultColumns()).name).toBe('Cancelled');
		expect(isDone('X', defaultColumns())).toBe(true);
		expect(isDone('r', defaultColumns())).toBe(false);
		expect(freeStatus('Ready', defaultColumns())).toBe('e');
	});
});
