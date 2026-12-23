import { describe, expect, it } from 'vitest';
import { markWords, searchWords } from './words.ts';

const settings = ['Font Size', 'Color Theme', 'Terminal Font', 'Show Hidden Files', 'Autosave Delay'];
const find = (query: string) => searchWords(query, settings, (text) => [{ text, weight: 10, fuzzy: true }]).items;

describe('searching by words', () => {
	it('takes words in any order, the best first', () => {
		expect(find('size font')).toEqual(['Font Size']);
		expect(find('font')).toEqual(['Font Size', 'Terminal Font']);
		expect(find('')).toEqual(settings);
	});

	it('forgives mistakes only when nothing matches as typed', () => {
		expect(find('termnial')).toEqual(['Terminal Font']);
		expect(find('colour')).toEqual(['Color Theme']);
		expect(find('fntsz')).toEqual(['Font Size']);
		expect(find('hiden fil')).toEqual(['Show Hidden Files']);
		expect(find('xylophone')).toEqual([]);
		expect(find('zz')).toEqual([]);
	});

	it('marks what was found', () => {
		const marks = (query: string, text: string, fuzzy = false) => markWords(query, text, fuzzy).filter((p) => p.match).map((p) => p.text);
		expect(marks('size font', 'Font Size')).toEqual(['Font', 'Size']);
		expect(marks('termnial', 'Terminal Font', true)).toEqual(['Terminal']);
		expect(marks('a', 'Banana')).toEqual(['a', 'a', 'a']);
		expect(markWords('', 'Font')).toEqual([{ text: 'Font', match: false }]);
	});
});
