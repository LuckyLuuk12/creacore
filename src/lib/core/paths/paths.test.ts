import { describe, expect, it } from 'vitest';
import { basename, dirname, extname, isUnder, join, rebase, relative, samePath, stem } from './paths';

describe('paths', () => {
	it('handles windows and posix paths', () => {
		expect(basename('C:\\a\\b.txt')).toBe('b.txt');
		expect(dirname('C:\\a\\b.txt')).toBe('C:\\a');
		expect(dirname('C:\\a')).toBe('C:\\');
		expect(dirname('/a')).toBe('/');
		expect(join('C:\\a', 'b/c', 'd.txt')).toBe('C:\\a\\b\\c\\d.txt');
		expect(join('/a/', 'b')).toBe('/a/b');
	});
	it('splits names', () => {
		expect(extname('x/index.HTML')).toBe('html');
		expect(extname('.gitignore')).toBe('');
		expect(stem('index.test.ts')).toBe('index.test');
		expect(stem('.env')).toBe('.env');
	});
	it('compares and rebases', () => {
		expect(samePath('C:\\A\\b', 'c:/a/B/')).toBe(true);
		expect(isUnder('/a/bc', '/a/b')).toBe(false);
		expect(isUnder('/a/b/c', '/a/b')).toBe(true);
		expect(relative('C:\\p', 'C:\\p\\src\\x.ts')).toBe('src/x.ts');
		expect(relative('/p', '/q/x')).toBeUndefined();
		expect(rebase('/p/old/x.ts', '/p/old', '/p/new')).toBe('/p/new/x.ts');
	});
});

describe('join with relative segments', () => {
	it('resolves . and ..', () => {
		expect(join('/demo/src/app', '..', 'lib/./utils')).toBe('/demo/src/lib/utils');
		expect(join('C:\\p\\src\\app', '../lib')).toBe('C:\\p\\src\\lib');
		expect(join('C:\\p', '..', '..', 'x')).toBe('C:\\x');
	});
});
