import { describe, expect, it } from 'vitest';
import { candidates, fromNear, movedFolder, nearTo } from './moved';

describe('media that moved', () => {
	it('keeps paths as seen from the project', () => {
		expect(nearTo('/home/me/film', '/home/me/film/shots/a.mp4')).toBe('shots/a.mp4');
		expect(nearTo('C:\\Film\\edit', 'C:\\Film\\shots\\a.mp4')).toBe('../shots/a.mp4');
		expect(nearTo('C:\\Film', 'D:\\a.mp4')).toBeUndefined();
		expect(nearTo('/home/me', '/tmp/a.mp4')).toBeUndefined();
		expect(fromNear('D:\\New\\edit', '../shots/a.mp4')).toBe('D:\\New\\shots\\a.mp4');
		expect(fromNear('/x/film', 'shots/a.mp4')).toBe('/x/film/shots/a.mp4');
	});

	it('finds other files of a moved folder', () => {
		const found = { from: 'C:\\Old\\film\\day1\\a.mp4', to: 'D:\\film\\day1\\a.mp4' };
		expect(movedFolder(found.from, found.to)).toEqual({ from: 'C:\\Old', to: 'D:\\' });
		expect(candidates('C:\\Old\\film\\day2\\b.mp4', found)[0]).toBe('D:\\film\\day2\\b.mp4');
		// Collected in one folder.
		expect(candidates('/far/away/c.mp4', { from: '/x/a.mp4', to: '/y/a.mp4' })).toContain('/y/c.mp4');
	});
});
