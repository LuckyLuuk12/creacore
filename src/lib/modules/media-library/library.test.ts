import { expect, it } from 'vitest';
import { colorDistance, filterMedia, hexToRgb, mainColors, mediaOf, moveMarks, parseMarks, writeMarks, type Filter } from './library';

const files = [mediaOf('trip/a10.png', 5, 1)!, mediaOf('trip/a9.jpg', 9, 2)!, mediaOf('song.mp3', 7, 3)!];
const all: Filter = { text: '', kinds: new Set(), rating: 0, tag: '', sort: 'name' };

it('knows media files', () => {
	expect(files.map((f) => f.kind)).toEqual(['image', 'image', 'audio']);
	expect(mediaOf('notes.md')).toBeUndefined();
});

it('keeps marks through writing, and drops what is wrong', () => {
	const marks = new Map([['trip/a9.jpg', { rating: 4, tags: ['sea', 'Best of'] }], ['x.png', { rating: 0, tags: [] }]]);
	const back = parseMarks(writeMarks(marks));
	expect([...back]).toEqual([['trip/a9.jpg', { rating: 4, tags: ['sea', 'Best of'] }]]);
	expect([...parseMarks('{"files":{"a":{"rating":99,"tags":["x","x",3," "]},"b":null}}')]).toEqual([['a', { rating: 5, tags: ['x'] }]]);
	expect(() => parseMarks('[]')).toThrow();
	expect([...moveMarks(back, 'trip', 'old/trip').keys()]).toEqual(['old/trip/a9.jpg']);
	expect([...moveMarks(back, 'tri', 'x').keys()]).toEqual(['trip/a9.jpg']);
});

it('filters and sorts', () => {
	const marks = new Map([['trip/a9.jpg', { rating: 4, tags: ['sea'] }]]);
	const names = (f: Partial<Filter>, colors?: Map<string, readonly (readonly [number, number, number])[]>) => filterMedia(files, marks, { ...all, ...f }, colors).map((x) => x.path);
	expect(names({})).toEqual(['song.mp3', 'trip/a9.jpg', 'trip/a10.png']);
	expect(names({ sort: 'newest' })[0]).toBe('song.mp3');
	expect(names({ sort: 'rating' })[0]).toBe('trip/a9.jpg');
	expect(names({ kinds: new Set(['image']), rating: 0 })).toHaveLength(2);
	expect(names({ rating: 3 })).toEqual(['trip/a9.jpg']);
	expect(names({ text: '#sea trip' })).toEqual(['trip/a9.jpg']);
	expect(names({ color: '#1040c0' }, new Map([['trip/a10.png', [[20, 60, 180]]], ['trip/a9.jpg', [[200, 30, 30]]]]))).toEqual(['trip/a10.png']);
});

it('finds the main colours', () => {
	const px = new Uint8Array(4 * 100);
	for (let i = 0; i < 100; i++) px.set(i < 60 ? [220, 20, 20, 255] : i < 95 ? [20, 40, 200, 255] : i < 98 ? [0, 255, 0, 255] : [0, 0, 0, 0], i * 4);
	expect(mainColors(px)).toEqual([[220, 20, 20], [20, 40, 200]]);
	expect(colorDistance(hexToRgb('#ff0000'), hexToRgb('#00ff00'))).toBeGreaterThan(0.3);
});
