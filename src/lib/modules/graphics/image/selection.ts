import { clampRect, type Pixels, type Rect } from './raster';

/** A selected area. With a mask (`w * h`, 1 = selected) it is not the whole rectangle. */
export interface Selection extends Rect {
	mask?: Uint8Array;
}
export type SelectMode = 'new' | 'add' | 'subtract';

export function isSelected(s: Selection, x: number, y: number): boolean {
	const col = Math.floor(x) - s.x;
	const row = Math.floor(y) - s.y;
	return col >= 0 && row >= 0 && col < s.w && row < s.h && (!s.mask || s.mask[row * s.w + col] === 1);
}

/** The part of a selection inside the image. */
export function clampSelection(s: Selection, width: number, height: number): Selection | undefined {
	const r = clampRect(s, width, height);
	if (!r || !s.mask) return r;
	if (r.x === s.x && r.y === s.y && r.w === s.w && r.h === s.h) return s;
	const mask = new Uint8Array(r.w * r.h);
	for (let y = 0; y < r.h; y++) {
		const from = (r.y - s.y + y) * s.w + r.x - s.x;
		mask.set(s.mask.subarray(from, from + r.w), y * r.w);
	}
	return { ...r, mask };
}

/** A selection from a mask the size of the image, cut down to what is selected. */
export function selectionFrom(mask: Uint8Array, width: number, height: number): Selection | undefined {
	let x0 = width;
	let y0 = height;
	let x1 = -1;
	let y1 = -1;
	let count = 0;
	for (let y = 0, p = 0; y < height; y++)
		for (let x = 0; x < width; x++, p++) {
			if (!mask[p]) continue;
			count++;
			if (x < x0) x0 = x;
			if (x > x1) x1 = x;
			if (y < y0) y0 = y;
			y1 = y;
		}
	if (!count) return undefined;
	const r = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
	// A full rectangle needs no mask.
	if (count === r.w * r.h) return r;
	const out = new Uint8Array(r.w * r.h);
	for (let y = 0; y < r.h; y++) out.set(mask.subarray((r.y + y) * width + r.x, (r.y + y) * width + r.x + r.w), y * r.w);
	return { ...r, mask: out };
}

/** The mask of a selection, the size of the image. */
export function fullMask(s: Selection | undefined, width: number, height: number): Uint8Array {
	const out = new Uint8Array(width * height);
	const r = s && clampSelection(s, width, height);
	if (!r) return out;
	for (let y = 0; y < r.h; y++) {
		const at = (r.y + y) * width + r.x;
		if (r.mask) out.set(r.mask.subarray(y * r.w, (y + 1) * r.w), at);
		else out.fill(1, at, at + r.w);
	}
	return out;
}

/** Puts a new selection together with the one there was. */
export function combine(old: Selection | undefined, next: Selection | undefined, mode: SelectMode, width: number, height: number): Selection | undefined {
	if (mode === 'new' || (!old && mode === 'add')) return next && clampSelection(next, width, height);
	if (!old || !next) return old;
	const mask = fullMask(old, width, height);
	const other = fullMask(next, width, height);
	const value = mode === 'add' ? 1 : 0;
	for (let i = 0; i < mask.length; i++) if (other[i]) mask[i] = value;
	return selectionFrom(mask, width, height);
}

export function invert(s: Selection | undefined, width: number, height: number): Selection | undefined {
	const mask = fullMask(s, width, height);
	for (let i = 0; i < mask.length; i++) mask[i] = mask[i] ? 0 : 1;
	return selectionFrom(mask, width, height);
}

/** The pixels whose centre lies inside a drawn outline. */
export function polygonSelection(points: readonly { x: number; y: number }[], width: number, height: number): Selection | undefined {
	const mask = new Uint8Array(width * height);
	for (let y = 0; y < height; y++) {
		const cy = y + 0.5;
		const cuts: number[] = [];
		for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
			const a = points[i]!;
			const b = points[j]!;
			if (a.y > cy !== b.y > cy) cuts.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y));
		}
		cuts.sort((a, b) => a - b);
		for (let i = 0; i + 1 < cuts.length; i += 2) {
			const from = Math.max(0, Math.ceil(cuts[i]! - 0.5));
			const to = Math.min(width, Math.ceil(cuts[i + 1]! - 0.5));
			if (to > from) mask.fill(1, y * width + from, y * width + to);
		}
	}
	return selectionFrom(mask, width, height);
}

/** The edge of a selection as lines (`x1, y1, x2, y2` in image pixels), each as long as possible. */
export function outline(s: Selection): number[] {
	const { x, y, w, h, mask } = s;
	if (!mask) return [x, y, x + w, y, x, y + h, x + w, y + h, x, y, x, y + h, x + w, y, x + w, y + h];
	const on = (col: number, row: number) => col >= 0 && row >= 0 && col < w && row < h && mask[row * w + col] === 1;
	const out: number[] = [];
	for (let row = 0; row <= h; row++)
		for (let col = 0, start = -1; col <= w; col++) {
			const edge = col < w && on(col, row) !== on(col, row - 1);
			if (edge && start < 0) start = col;
			else if (!edge && start >= 0) {
				out.push(x + start, y + row, x + col, y + row);
				start = -1;
			}
		}
	for (let col = 0; col <= w; col++)
		for (let row = 0, start = -1; row <= h; row++) {
			const edge = row < h && on(col, row) !== on(col - 1, row);
			if (edge && start < 0) start = row;
			else if (!edge && start >= 0) {
				out.push(x + col, y + start, x + col, y + row);
				start = -1;
			}
		}
	return out;
}

/** Puts the pixels outside the selection back from `before`. Both cover the selection's rectangle. */
export function keepOutside(target: Pixels, before: Pixels, s: Selection): void {
	if (!s.mask) return;
	const to = new Uint32Array(target.data.buffer, target.data.byteOffset, s.mask.length);
	const from = new Uint32Array(before.data.buffer, before.data.byteOffset, s.mask.length);
	for (let i = 0; i < s.mask.length; i++) if (!s.mask[i]) to[i] = from[i]!;
}

/** Makes the pixels outside the selection (`outside`) or inside it transparent. `area` is where `target` sits in the image. */
export function erase(target: Pixels, area: Rect, s: Selection, outside: boolean): void {
	const px = new Uint32Array(target.data.buffer, target.data.byteOffset, target.width * target.height);
	for (let y = 0, i = 0; y < target.height; y++) for (let x = 0; x < target.width; x++, i++) if (isSelected(s, area.x + x, area.y + y) !== outside) px[i] = 0;
}
