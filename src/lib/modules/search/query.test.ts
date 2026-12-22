import { describe, expect, it } from 'vitest';
import { filePatterns, pathMatcher, replaceMatches, searchText, type SearchQuery } from './query';

const q = (pattern: string, options: Partial<SearchQuery> = {}): SearchQuery => ({ pattern, regex: false, matchCase: false, wholeWord: false, ...options });
const find = (query: SearchQuery, text: string) => searchText(text, query, 100).map((m) => [m.line, m.start, m.end]);

// The same cases as in project/search.rs: both searches must agree.
describe('searchText', () => {
	it('follows the options', () => {
		expect(find(q('a.b'), 'xa.b\r\naxb A.B')).toEqual([[0, 1, 4], [1, 4, 7]]);
		expect(find(q('a.b', { matchCase: true }), 'a.b A.B')).toEqual([[0, 0, 3]]);
		expect(find(q('a.b', { regex: true }), 'axb')).toEqual([[0, 0, 3]]);
		expect(find(q('cat', { wholeWord: true }), 'cat concat cat_ (cat)')).toEqual([[0, 0, 3], [0, 17, 20]]);
		expect(() => find(q('(', { regex: true }), '')).toThrow(SyntaxError);
		expect(find(q('x*', { regex: true }), 'abc')).toEqual([]);
		expect(find(q('a/b-c {d}'), 'a/b-c {d}')).toEqual([[0, 0, 9]]);
	});

	it('counts UTF-16 columns and cuts long lines', () => {
		expect(find(q('x'), '\u{1F600}x')).toEqual([[0, 2, 3]]);
		const m = searchText(`${'é'.repeat(1000)}needle${'b'.repeat(1000)}`, q('needle'), 10)[0]!;
		expect([m.start, m.offset, m.preview.length]).toEqual([1000, 940, 300]);
	});
});

describe('replaceMatches', () => {
	const replace = (text: string, query: SearchQuery, by: string, pick = (_: number) => true) => replaceMatches(text, searchText(text, query, 100).filter((_, i) => pick(i)), query, by);

	it('keeps line breaks and what was left out', () => {
		expect(replace('a b\r\na\na', q('a'), 'long')).toBe('long b\r\nlong\nlong');
		expect(replace('a a a', q('a'), 'b', (i) => i !== 1)).toBe('b a b');
	});

	it('fills in groups only for regular expressions', () => {
		expect(replace('foo(1) foo(2)', q('foo\\((\\d)\\)', { regex: true }), 'bar[$1] $$ $&')).toBe('bar[1] $ foo(1) bar[2] $ foo(2)');
		expect(replace('ab', q('(?<x>a)', { regex: true }), '$<x>$<x>')).toBe('aab');
		expect(replace('a', q('a'), '$1')).toBe('$1');
	});

	it('refuses a text that changed', () => {
		const matches = searchText('one two', q('two'), 10);
		expect(replaceMatches('one too', matches, q('two'), 'x')).toBeUndefined();
		expect(replaceMatches('', searchText('a\nb', q('b'), 10), q('b'), 'x')).toBeUndefined();
	});
});

it('file patterns cover names, folders and globs', () => {
	const ts = pathMatcher(filePatterns('*.ts, docs'));
	expect(['a.ts', 'src/a.ts', 'docs/x.md', 'a/docs/x.md', 'src/a.js'].map(ts)).toEqual([true, true, true, true, false]);
	expect(pathMatcher(filePatterns('src/**/*.{js,ts}'))('src/a/b.js')).toBe(true);
	expect(pathMatcher(['**/node_modules'])('node_modules')).toBe(true);
});
