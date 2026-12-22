import { expect, it } from 'vitest';
import { parsePalette, toGpl, uniqueName } from './palettes';

it('reads the usual palette files and writes one others can read', () => {
	const p = { name: 'My  set', colors: ['#ff0000', '#00ff7f'] };
	expect(parsePalette(toGpl(p), 'x')).toEqual({ name: 'My set', colors: p.colors });
	expect(parsePalette('JASC-PAL\r\n0100\r\n2\r\n255 0 0\r\n0 0 1\r\n', 'jasc')).toEqual({ name: 'jasc', colors: ['#ff0000', '#000001'] });
	expect(parsePalette('ff0000\n00FF7f\nff0000\n', 'lospec').colors).toEqual(p.colors);
	expect(parsePalette('; paint.net\n80FF0000\n', 'x').colors).toEqual(['#ff000080']);
	expect(() => parsePalette('hello\n999 1 1', 'x')).toThrow(/no colours/);
	expect(uniqueName('a', ['a', 'a 2'])).toBe('a 3');
});
