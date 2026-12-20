import { describe, expect, it } from 'vitest';
import { crumbs, formatSize, parentFolder, typeLabel } from './folder-path';

describe('file explorer paths', () => {
	it('finds parent folders up to the root', () => {
		expect(parentFolder('C:\\Users\\me')).toBe('C:\\Users');
		expect(parentFolder('C:\\Users')).toBe('C:\\');
		expect(parentFolder('C:\\')).toBeUndefined();
		expect(parentFolder('/home/me')).toBe('/home');
		expect(parentFolder('/home')).toBe('/');
		expect(parentFolder('/')).toBeUndefined();
	});

	it('splits a path into address bar segments', () => {
		expect(crumbs('C:\\Users\\me')).toEqual([
			{ label: 'C:', path: 'C:\\' },
			{ label: 'Users', path: 'C:\\Users' },
			{ label: 'me', path: 'C:\\Users\\me' }
		]);
		expect(crumbs('/storage/emulated/0/DCIM').map((c) => c.label)).toEqual(['Internal storage', 'DCIM']);
		expect(parentFolder('/storage/emulated/0')).toBeUndefined();
		expect(parentFolder('/storage/1A2B-3C4D')).toBeUndefined();
		expect(parentFolder('/storage/emulated')).toBe('/storage');
	});

	it('formats sizes and types', () => {
		expect(formatSize(512)).toBe('512 bytes');
		expect(formatSize(2048)).toBe('2.0 KB');
		expect(formatSize(50 * 1024 * 1024)).toBe('50 MB');
		expect(typeLabel('a.png', false)).toBe('PNG File');
		expect(typeLabel('src', true)).toBe('File folder');
		expect(typeLabel('Makefile', false)).toBe('File');
	});
});
