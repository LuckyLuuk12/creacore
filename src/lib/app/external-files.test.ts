import { describe, expect, it } from 'vitest';
import { pathsFromUriList, planReceive } from './external-files';

const isImage = (p: string) => /\.(png|jpe?g)$/i.test(p);

describe('pathsFromUriList', () => {
	it('reads file URIs and skips comments and other schemes', () => {
		const list = '# comment\r\nfile:///home/me/My%20Pictures/a.png\r\nhttps://example.com/x\r\nfile:///C:/Users/me/b.txt\n';
		expect(pathsFromUriList(list)).toEqual(['/home/me/My Pictures/a.png', 'C:\\Users\\me\\b.txt']);
	});

	it('keeps network shares', () => {
		expect(pathsFromUriList('file://server/share/c.png')).toEqual(['\\\\server\\share\\c.png']);
	});

	it('is empty for nothing', () => {
		expect(pathsFromUriList('')).toEqual([]);
	});
});

describe('planReceive', () => {
	it('compares one image dropped on an open image', () => {
		expect(planReceive({ files: ['/b.png'], folders: [], compareWith: '/a.png', isImage })).toEqual({ kind: 'compare', left: '/a.png', right: '/b.png', skippedFolders: false });
	});

	it('opens anything else', () => {
		expect(planReceive({ files: ['/b.txt'], folders: [], compareWith: '/a.png', isImage }).kind).toBe('open');
		expect(planReceive({ files: ['/b.png', '/c.png'], folders: [], compareWith: '/a.png', isImage }).kind).toBe('open');
		expect(planReceive({ files: ['/b.png'], folders: [], isImage }).kind).toBe('open');
		// The same image opens (focuses) instead of comparing with itself.
		expect(planReceive({ files: ['/a.png'], folders: [], compareWith: '/a.png', isImage }).kind).toBe('open');
	});

	it('opens a single folder as the project and skips folders among files', () => {
		expect(planReceive({ files: [], folders: ['/proj'], isImage })).toEqual({ kind: 'openFolder', folder: '/proj', skippedFolders: false });
		expect(planReceive({ files: ['/b.txt'], folders: ['/proj'], isImage })).toEqual({ kind: 'open', files: ['/b.txt'], skippedFolders: true });
		expect(planReceive({ files: [], folders: ['/a', '/b'], isImage })).toEqual({ kind: 'open', files: [], skippedFolders: true });
	});
});
