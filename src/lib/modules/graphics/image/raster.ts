/**
 * Pixel operations on RGBA buffers, independent of the DOM so they can be
 * tested and reused (flood fill, colour counting, image diff, effects).
 * `Pixels` has the shape of `ImageData`.
 */

export interface Pixels {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type Rgba = [number, number, number, number];

export function pixels(width: number, height: number, fill?: Rgba): Pixels {
	const data = new Uint8ClampedArray(width * height * 4);
	if (fill) for (let i = 0; i < data.length; i += 4) data.set(fill, i);
	return { width, height, data };
}

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` to RGBA (alpha 0 to 255). */
export function parseHex(hex: string): Rgba {
	let h = hex.trim().replace(/^#/, '');
	if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
	if (h.length === 6) h += 'ff';
	const n = Number.parseInt(h.slice(0, 8), 16);
	if (h.length !== 8 || Number.isNaN(n)) return [0, 0, 0, 255];
	return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

/** RGBA to `#rrggbb`, or `#rrggbbaa` when not opaque. */
export function toHex([r, g, b, a]: Rgba): string {
	const part = (v: number) => Math.round(v).toString(16).padStart(2, '0');
	return `#${part(r)}${part(g)}${part(b)}${a < 255 ? part(a) : ''}`;
}

/** CSS colour for canvas drawing. */
export function cssColor(hex: string): string {
	const [r, g, b, a] = parseHex(hex);
	return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

export function clampRect(rect: Rect, width: number, height: number): Rect | undefined {
	const x = Math.max(0, Math.floor(rect.x));
	const y = Math.max(0, Math.floor(rect.y));
	const r = Math.min(width, Math.ceil(rect.x + rect.w));
	const b = Math.min(height, Math.ceil(rect.y + rect.h));
	return r > x && b > y ? { x, y, w: r - x, h: b - y } : undefined;
}

export function unionRect(a: Rect | undefined, b: Rect): Rect {
	if (!a) return { ...b };
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Normalized rectangle between two points (inclusive of both pixels). */
export function rectBetween(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
	const x = Math.floor(Math.min(a.x, b.x));
	const y = Math.floor(Math.min(a.y, b.y));
	return { x, y, w: Math.floor(Math.max(a.x, b.x)) - x + 1, h: Math.floor(Math.max(a.y, b.y)) - y + 1 };
}

/** Pixel positions on the line between two points (Bresenham). */
export function linePoints(x0: number, y0: number, x1: number, y1: number): [number, number][] {
	x0 = Math.floor(x0);
	y0 = Math.floor(y0);
	x1 = Math.floor(x1);
	y1 = Math.floor(y1);
	const points: [number, number][] = [];
	const dx = Math.abs(x1 - x0);
	const dy = -Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx + dy;
	for (;;) {
		points.push([x0, y0]);
		if (x0 === x1 && y0 === y1) break;
		const e2 = 2 * err;
		if (e2 >= dy) {
			err += dy;
			x0 += sx;
		}
		if (e2 <= dx) {
			err += dx;
			y0 += sy;
		}
	}
	return points;
}

function distance(data: Uint8ClampedArray, i: number, [r, g, b, a]: Rgba): number {
	return Math.max(Math.abs(data[i]! - r), Math.abs(data[i + 1]! - g), Math.abs(data[i + 2]! - b), Math.abs(data[i + 3]! - a));
}

/**
 * Pixels that match the colour at (x, y) within `tolerance` (0 to 255 per
 * channel): the connected area, or every matching pixel when `contiguous`
 * is false. Returns a mask (1 = selected) and its bounds.
 */
export function fillMask(source: Pixels, x: number, y: number, tolerance: number, contiguous = true): { mask: Uint8Array; bounds?: Rect } {
	const { width, height, data } = source;
	const mask = new Uint8Array(width * height);
	x = Math.floor(x);
	y = Math.floor(y);
	if (x < 0 || y < 0 || x >= width || y >= height) return { mask };
	const start = (y * width + x) * 4;
	const target: Rgba = [data[start]!, data[start + 1]!, data[start + 2]!, data[start + 3]!];
	let minX = x,
		minY = y,
		maxX = x,
		maxY = y;
	const mark = (p: number) => {
		mask[p] = 1;
		const px = p % width;
		const py = (p - px) / width;
		if (px < minX) minX = px;
		if (px > maxX) maxX = px;
		if (py < minY) minY = py;
		if (py > maxY) maxY = py;
	};
	if (!contiguous) {
		for (let p = 0; p < width * height; p++) if (distance(data, p * 4, target) <= tolerance) mark(p);
	} else {
		// Scanline fill with an explicit stack.
		const stack = [x, y];
		while (stack.length) {
			const sy = stack.pop()!;
			let sx = stack.pop()!;
			let p = sy * width + sx;
			while (sx > 0 && !mask[p - 1] && distance(data, (p - 1) * 4, target) <= tolerance) {
				sx--;
				p--;
			}
			let up = false;
			let down = false;
			for (; sx < width && !mask[p] && distance(data, p * 4, target) <= tolerance; sx++, p++) {
				mark(p);
				if (sy > 0) {
					const q = p - width;
					const match = !mask[q] && distance(data, q * 4, target) <= tolerance;
					if (match && !up) stack.push(sx, sy - 1);
					up = match;
				}
				if (sy < height - 1) {
					const q = p + width;
					const match = !mask[q] && distance(data, q * 4, target) <= tolerance;
					if (match && !down) stack.push(sx, sy + 1);
					down = match;
				}
			}
		}
	}
	return { mask, bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
}

/** Writes `color` into every masked pixel of `target` (same size as the mask). */
export function paintMask(target: Pixels, mask: Uint8Array, color: Rgba): void {
	for (let p = 0; p < mask.length; p++) if (mask[p]) target.data.set(color, p * 4);
}

/** Sets alpha to 0 or 255 (for drawing without antialiasing). */
export function hardenAlpha(target: Pixels, threshold = 128): void {
	const d = target.data;
	for (let i = 3; i < d.length; i += 4) d[i] = d[i]! >= threshold ? 255 : 0;
}

export interface ColorCount {
	hex: string;
	count: number;
}

/** Distinct colours by how often they occur (fully transparent pixels ignored). */
export function countColors(source: Pixels, limit = 256): { colors: ColorCount[]; distinct: number } {
	const counts = new Map<number, number>();
	const d = source.data;
	for (let i = 0; i < d.length; i += 4) {
		if (d[i + 3] === 0) continue;
		const key = ((d[i]! << 24) | (d[i + 1]! << 16) | (d[i + 2]! << 8) | d[i + 3]!) >>> 0;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const colors = [...counts]
		.sort((a, b) => b[1] - a[1])
		.slice(0, limit)
		.map(([key, count]) => ({ hex: toHex([(key >>> 24) & 255, (key >>> 16) & 255, (key >>> 8) & 255, key & 255]), count }));
	return { colors, distinct: counts.size };
}

export interface DiffResult {
	width: number;
	height: number;
	/** 1 where the images differ (including where only one has a pixel). */
	mask: Uint8Array;
	changed: number;
	bounds?: Rect;
}

/**
 * Compares two images aligned at the top left. Pixels count as changed when
 * any channel differs by more than `threshold`; fully transparent pixels are
 * equal whatever their colour.
 */
export function diffPixels(a: Pixels, b: Pixels, threshold = 0): DiffResult {
	const width = Math.max(a.width, b.width);
	const height = Math.max(a.height, b.height);
	const mask = new Uint8Array(width * height);
	let changed = 0;
	let minX = width,
		minY = height,
		maxX = -1,
		maxY = -1;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const inA = x < a.width && y < a.height;
			const inB = x < b.width && y < b.height;
			let differs: boolean;
			if (inA && inB) {
				const i = (y * a.width + x) * 4;
				const j = (y * b.width + x) * 4;
				const alphaA = a.data[i + 3]!;
				const alphaB = b.data[j + 3]!;
				if (alphaA === 0 && alphaB === 0) differs = false;
				else
					differs =
						Math.abs(a.data[i]! - b.data[j]!) > threshold ||
						Math.abs(a.data[i + 1]! - b.data[j + 1]!) > threshold ||
						Math.abs(a.data[i + 2]! - b.data[j + 2]!) > threshold ||
						Math.abs(alphaA - alphaB) > threshold;
			} else {
				const alpha = inA ? a.data[(y * a.width + x) * 4 + 3]! : inB ? b.data[(y * b.width + x) * 4 + 3]! : 0;
				differs = alpha > 0;
			}
			if (!differs) continue;
			mask[y * width + x] = 1;
			changed++;
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
	}
	return { width, height, mask, changed, bounds: changed ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : undefined };
}

export type EffectId =
	| 'grayscale'
	| 'invert'
	| 'sepia'
	| 'brighten'
	| 'darken'
	| 'contrast'
	| 'soften'
	| 'blur'
	| 'sharpen'
	| 'posterize'
	| 'pixelate'
	| 'outline'
	| 'removeColor';

export const EFFECTS: { id: EffectId; label: string; description: string }[] = [
	{ id: 'grayscale', label: 'Grayscale', description: 'Remove colour' },
	{ id: 'invert', label: 'Invert', description: 'Negative colours' },
	{ id: 'sepia', label: 'Sepia', description: 'Warm, old photo tone' },
	{ id: 'brighten', label: 'Brighten', description: 'Lighter by 10%' },
	{ id: 'darken', label: 'Darken', description: 'Darker by 10%' },
	{ id: 'contrast', label: 'More Contrast', description: 'Stretch light and dark' },
	{ id: 'soften', label: 'Less Contrast', description: 'Pull towards grey' },
	{ id: 'blur', label: 'Blur', description: 'Soften edges' },
	{ id: 'sharpen', label: 'Sharpen', description: 'Crisper edges' },
	{ id: 'posterize', label: 'Posterize', description: 'Four levels per channel' },
	{ id: 'pixelate', label: 'Pixelate', description: 'Blocks of 4 pixels' },
	{ id: 'outline', label: 'Outline', description: 'Primary colour around shapes' },
	{ id: 'removeColor', label: 'Make Secondary Colour Transparent', description: 'Pixels of the secondary colour become transparent' }
];

function mapColors(target: Pixels, f: (r: number, g: number, b: number) => [number, number, number]): void {
	const d = target.data;
	for (let i = 0; i < d.length; i += 4) {
		if (d[i + 3] === 0) continue;
		const [r, g, b] = f(d[i]!, d[i + 1]!, d[i + 2]!);
		d[i] = r;
		d[i + 1] = g;
		d[i + 2] = b;
	}
}

function convolve(target: Pixels, kernel: number[], divisor: number): void {
	const { width, height } = target;
	const src = new Uint8ClampedArray(target.data);
	const d = target.data;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const sums = [0, 0, 0, 0];
			for (let ky = -1; ky <= 1; ky++) {
				for (let kx = -1; kx <= 1; kx++) {
					const sx = Math.min(width - 1, Math.max(0, x + kx));
					const sy = Math.min(height - 1, Math.max(0, y + ky));
					const k = kernel[(ky + 1) * 3 + kx + 1]!;
					const i = (sy * width + sx) * 4;
					for (let c = 0; c < 4; c++) sums[c]! += src[i + c]! * k;
				}
			}
			const o = (y * width + x) * 4;
			for (let c = 0; c < 4; c++) d[o + c] = sums[c]! / divisor;
		}
	}
}

/** Applies an effect in place. `primary` and `secondary` are the current colours. */
export function applyEffect(target: Pixels, effect: EffectId, primary: Rgba, secondary: Rgba): void {
	const { width, height, data: d } = target;
	switch (effect) {
		case 'grayscale':
			return mapColors(target, (r, g, b) => {
				const v = 0.299 * r + 0.587 * g + 0.114 * b;
				return [v, v, v];
			});
		case 'invert':
			return mapColors(target, (r, g, b) => [255 - r, 255 - g, 255 - b]);
		case 'sepia':
			return mapColors(target, (r, g, b) => [0.393 * r + 0.769 * g + 0.189 * b, 0.349 * r + 0.686 * g + 0.168 * b, 0.272 * r + 0.534 * g + 0.131 * b]);
		case 'brighten':
			return mapColors(target, (r, g, b) => [r + (255 - r) * 0.1, g + (255 - g) * 0.1, b + (255 - b) * 0.1]);
		case 'darken':
			return mapColors(target, (r, g, b) => [r * 0.9, g * 0.9, b * 0.9]);
		case 'contrast':
		case 'soften': {
			const f = effect === 'contrast' ? 1.25 : 0.8;
			return mapColors(target, (r, g, b) => [(r - 128) * f + 128, (g - 128) * f + 128, (b - 128) * f + 128]);
		}
		case 'blur':
			return convolve(target, [1, 2, 1, 2, 4, 2, 1, 2, 1], 16);
		case 'sharpen':
			return convolve(target, [0, -1, 0, -1, 5, -1, 0, -1, 0], 1);
		case 'posterize': {
			const step = 255 / 3;
			return mapColors(target, (r, g, b) => [Math.round(r / step) * step, Math.round(g / step) * step, Math.round(b / step) * step]);
		}
		case 'pixelate': {
			const size = 4;
			for (let by = 0; by < height; by += size) {
				for (let bx = 0; bx < width; bx += size) {
					const sums = [0, 0, 0, 0];
					let n = 0;
					for (let y = by; y < Math.min(height, by + size); y++)
						for (let x = bx; x < Math.min(width, bx + size); x++, n++) for (let c = 0; c < 4; c++) sums[c]! += d[(y * width + x) * 4 + c]!;
					for (let y = by; y < Math.min(height, by + size); y++)
						for (let x = bx; x < Math.min(width, bx + size); x++) for (let c = 0; c < 4; c++) d[(y * width + x) * 4 + c] = sums[c]! / n;
				}
			}
			return;
		}
		case 'outline': {
			const src = new Uint8ClampedArray(d);
			const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && src[(y * width + x) * 4 + 3]! > 0;
			for (let y = 0; y < height; y++)
				for (let x = 0; x < width; x++)
					if (!solid(x, y) && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) d.set(primary, (y * width + x) * 4);
			return;
		}
		case 'removeColor':
			for (let i = 0; i < d.length; i += 4)
				if (Math.abs(d[i]! - secondary[0]) <= 8 && Math.abs(d[i + 1]! - secondary[1]) <= 8 && Math.abs(d[i + 2]! - secondary[2]) <= 8) d[i + 3] = 0;
			return;
	}
}

/** Size of a resize that keeps the aspect ratio when one side changes. */
export function keepAspect(width: number, height: number, changed: 'width' | 'height', value: number): { width: number; height: number } {
	const v = Math.max(1, Math.round(value));
	return changed === 'width' ? { width: v, height: Math.max(1, Math.round((v * height) / width)) } : { width: Math.max(1, Math.round((v * width) / height)), height: v };
}

/** Where the old image lands on a resized canvas, for an anchor such as `top-left` or `center`. */
export function anchorOffset(from: { w: number; h: number }, to: { w: number; h: number }, anchor: string): { x: number; y: number } {
	const [v, h] = anchor === 'center' ? ['middle', 'center'] : anchor.split('-');
	const x = h === 'left' ? 0 : h === 'right' ? to.w - from.w : Math.round((to.w - from.w) / 2);
	const y = v === 'top' ? 0 : v === 'bottom' ? to.h - from.h : Math.round((to.h - from.h) / 2);
	return { x, y };
}
