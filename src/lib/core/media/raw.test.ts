import { expect, it } from 'vitest';
import { orientation, rawPreview } from './raw';

const jpeg = (w: number, h: number, sof = 0xc0) => [0xff, 0xd8, 0xff, sof, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0xff, 0, 0xff, 0xd0, 0x34, 0xff, 0xd9];
const tiff = (turned: number) => [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, turned, 0, 0, 0, 0, 0, 0, 0];

it('finds the largest photo and turns it', () => {
	const small = jpeg(160, 120);
	const large = jpeg(6000, 4000);
	const file = Uint8Array.from([...tiff(6), ...small, 0xff, 0xd8, 0xff, 9, 9, ...large, ...jpeg(9000, 9000, 0xc3), 0xff]);
	const found = rawPreview(file)!;
	expect(orientation(file)).toBe(6);
	expect([...found.subarray(0, 2)]).toEqual([0xff, 0xd8]);
	expect(found[2 + 29]).toBe(6);
	expect([...found.subarray(38)]).toEqual(large.slice(2));
	expect([...rawPreview(Uint8Array.from([...tiff(1), ...large]))!]).toEqual(large);
	expect(rawPreview(Uint8Array.from([...tiff(1), 0xff, 0xd8, 0xff]))).toBeUndefined();
});
