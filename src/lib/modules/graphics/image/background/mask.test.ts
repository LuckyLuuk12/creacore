import { describe, expect, it } from 'vitest';
import { dab, stroke, type Brush } from './mask';

/** A 10×10 picture: the left half blue, the right half red. */
function picture() {
	const width = 10;
	const height = 10;
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			data.set(x < 5 ? [0, 0, 255, 255] : [255, 0, 0, 255], i);
		}
	}
	return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

const brush = (mode: Brush['mode']): Brush => ({ mode, radius: 20, hardness: 1, tolerance: 40 });

describe('background mask brushes', () => {
	it('erases and restores everything under a plain brush', () => {
		const source = picture();
		const mask = new Uint8Array(100).fill(255);
		dab(mask, source, brush('erase'), 5, 5);
		expect(mask.every((v) => v === 0)).toBe(true);
		dab(mask, source, brush('restore'), 5, 5);
		expect(mask.every((v) => v === 255)).toBe(true);
	});

	it('magic brushes only touch the colour under the centre', () => {
		const source = picture();
		const mask = new Uint8Array(100).fill(255);
		dab(mask, source, brush('magic-erase'), 2, 5);
		expect(mask[5 * 10 + 1]).toBe(0); // blue: erased
		expect(mask[5 * 10 + 8]).toBe(255); // red: kept
		dab(mask, source, brush('magic-restore'), 8, 5);
		expect(mask[5 * 10 + 1]).toBe(0); // blue stays erased
	});

	it('soft edges fade out towards the radius', () => {
		const source = picture();
		const mask = new Uint8Array(100).fill(255);
		dab(mask, source, { mode: 'erase', radius: 4, hardness: 0, tolerance: 0 }, 5, 5);
		expect(mask[5 * 10 + 5]).toBeLessThan(40);
		expect(mask[5 * 10 + 8]!).toBeGreaterThan(mask[5 * 10 + 6]!);
		expect(mask[0]).toBe(255);
	});

	it('strokes cover the line between two points and report the area', () => {
		const source = picture();
		const mask = new Uint8Array(100).fill(255);
		const dirty = stroke(mask, source, { mode: 'erase', radius: 1, hardness: 1, tolerance: 0 }, { x: 0.5, y: 5.5 }, { x: 9.5, y: 5.5 });
		for (let x = 0; x < 10; x++) expect(mask[5 * 10 + x]).toBe(0);
		expect(mask[0]).toBe(255);
		expect(dirty).toMatchObject({ x: 0, w: 10 });
	});
});
