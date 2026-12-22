import { describe, expect, it } from 'vitest';
import { fillTemplate, formatDate, LinkResolver, parseNote } from './parse';

describe('parseNote', () => {
	it('finds links, not web addresses or code', () => {
		const note = parseNote('[[A|name]] and ![[b.png|30]]\n[c](sub/My%20C.md#x) [d](<e f.md>) [w](https://x.nl/a.md) [h](#h)\n`[[no]]`\n```\n[[no]]\n```\n%% [[no]]\n[[no]] %% [[yes]]\n<!-- [[no]] -->');
		expect(note.links).toEqual([
			{ target: 'A', line: 0 },
			{ target: 'b.png', line: 0 },
			{ target: 'sub/My C.md#x', line: 1 },
			{ target: 'e f.md', line: 1 },
			{ target: 'yes', line: 7 }
		]);
	});
	it('finds tags in text and front matter', () => {
		const note = parseNote('---\ntitle: #x\ntags: [One, "two"]\nother: a\n---\n# Heading\n#Project/Site, (#b) #123 a#c https://x.nl/#d [#e](y) color #fff');
		expect(note.tags.map((t) => t.tag)).toEqual(['one', 'two', 'project/site', 'b', 'e', 'fff']);
		expect(parseNote('---\ntags:\n  - a\n  - "#b"\n---').tags.map((t) => t.tag)).toEqual(['a', 'b']);
	});
	it('reads numbers, descriptions and tasks under a task', () => {
		const { tasks } = parseNote('- [ ] One 🆔 12 📅 2026-12-31\n  Some text\n\n  - [x] Sub\n    more\n\nOther\n- [ ] Two 🆔 abc');
		expect(tasks.map((t) => [t.text, t.number, t.line, t.end, t.parent])).toEqual([
			['One', 12, 0, 5, undefined],
			['Sub', undefined, 3, 5, 0],
			['Two 🆔 abc', undefined, 7, 8, undefined]
		]);
	});

	it('reads tasks with date, priority and tags', () => {
		const { tasks } = parseNote('- [ ] Buy `x y` #shop ⏫ 📅 2026-12-31\n\t* [x] Done ✅ 2026-01-01\n1. [/] Half\n- [ ]\n- [link](a) no\n> - [ ] quoted due:2026-02-03');
		expect(tasks).toEqual([
			{ line: 0, status: ' ', text: 'Buy `x y` #shop', indent: 0, due: '2026-12-31', priority: 1, tags: ['shop'], end: 2 },
			{ line: 1, status: 'x', text: 'Done', indent: 4, due: undefined, priority: undefined, tags: [], parent: 0, end: 2 },
			{ line: 2, status: '/', text: 'Half', indent: 0, due: undefined, priority: undefined, tags: [], end: 3 },
			{ line: 5, status: ' ', text: 'quoted', indent: 1, due: '2026-02-03', priority: undefined, tags: [], end: 6 }
		]);
	});
});

it('resolves links near the note first, then the shortest path', () => {
	const r = new LinkResolver(['a/Note.md', 'b/c/note.md', 'b/pic.png', 'v1.2.md']);
	expect(r.resolve('b/c/x.md', 'Note#h')).toBe('b/c/note.md');
	expect(r.resolve('x.md', 'note')).toBe('a/Note.md');
	expect(r.resolve('x.md', 'c/note')).toBe('b/c/note.md');
	expect(r.resolve('b/c/x.md', '../pic.png')).toBe('b/pic.png');
	expect(r.resolve('x.md', 'v1.2')).toBe('v1.2.md');
	expect(r.resolve('x.md', 'gone')).toBeUndefined();
	expect(r.resolve('x.md', '#here')).toBe('x.md');
});

it('writes dates and templates', () => {
	const day = new Date(2026, 0, 2, 3, 4, 5);
	expect(formatDate(day, '[Day] YYYY-MM-DD ddd D MMMM [W]WW HH:mm', 'en')).toBe('Day 2026-01-02 Fri 2 January W01 03:04');
	expect(fillTemplate('# {{title}} {{date}} {{ time }} {{date:D/M}} {{other}}', 'T', day)).toBe('# T 2026-01-02 03:04 2/1 {{other}}');
});
