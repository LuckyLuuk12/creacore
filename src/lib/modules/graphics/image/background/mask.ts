/**
 * Brushes that edit a foreground mask (one byte per pixel, 255 keeps the
 * pixel, 0 removes it). Plain brushes erase or restore everything under
 * them. Magic brushes only touch pixels whose colour is close to the colour
 * under the brush centre, like a background eraser: brushing over a blue sky
 * next to hair removes the sky and leaves the hair.
 */

export type BrushMode = 'erase' | 'restore' | 'magic-erase' | 'magic-restore';

export interface Brush {
	mode: BrushMode;
	/** Radius in image pixels. */
	radius: number;
	/** 0 (soft edge) to 1 (hard edge). */
	hardness: number;
	/** Colour distance (0 to 255) magic brushes still count as the same colour. */
	tolerance: number;
}

export interface Dirty {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Strength of a brush at distance `d` from its centre: 1 inside the hard core, fading to 0 at the radius. */
function falloff(d: number, radius: number, hardness: number): number {
	if (d >= radius) return 0;
	const core = radius * Math.min(0.999, Math.max(0, hardness));
	if (d <= core) return 1;
	const t = (d - core) / (radius - core);
	return 1 - t * t * (3 - 2 * t);
}

/** Distance between two RGB colours, roughly 0 to 255. */
function colorDistance(pixels: Uint8ClampedArray, i: number, r: number, g: number, b: number): number {
	const dr = pixels[i]! - r;
	const dg = pixels[i + 1]! - g;
	const db = pixels[i + 2]! - b;
	return Math.sqrt((dr * dr * 2 + dg * dg * 4 + db * db * 3) / 9);
}

/**
 * Applies one dab of `brush` at (cx, cy). `source` is the original RGBA
 * picture of the same size as the mask. Returns the changed area.
 */
export function dab(mask: Uint8Array, source: ImageData, brush: Brush, cx: number, cy: number): Dirty | undefined {
	const { width, height, data } = source;
	const r = Math.max(0.5, brush.radius);
	const x0 = Math.max(0, Math.floor(cx - r));
	const y0 = Math.max(0, Math.floor(cy - r));
	const x1 = Math.min(width - 1, Math.ceil(cx + r));
	const y1 = Math.min(height - 1, Math.ceil(cy + r));
	if (x0 > x1 || y0 > y1) return undefined;

	const magic = brush.mode === 'magic-erase' || brush.mode === 'magic-restore';
	const restore = brush.mode === 'restore' || brush.mode === 'magic-restore';
	let sr = 0;
	let sg = 0;
	let sb = 0;
	if (magic) {
		const sx = Math.min(width - 1, Math.max(0, Math.round(cx)));
		const sy = Math.min(height - 1, Math.max(0, Math.round(cy)));
		const s = (sy * width + sx) * 4;
		sr = data[s]!;
		sg = data[s + 1]!;
		sb = data[s + 2]!;
	}
	const tolerance = Math.max(1, brush.tolerance);

	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			let strength = falloff(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), r, brush.hardness);
			if (strength <= 0) continue;
			const p = y * width + x;
			if (magic) {
				const d = colorDistance(data, p * 4, sr, sg, sb);
				// Full effect well inside the tolerance, none beyond it.
				const similarity = d <= tolerance * 0.6 ? 1 : d >= tolerance ? 0 : 1 - (d - tolerance * 0.6) / (tolerance * 0.4);
				strength *= similarity;
				if (strength <= 0) continue;
			}
			const amount = Math.round(strength * 255);
			mask[p] = restore ? Math.max(mask[p]!, amount) : Math.min(mask[p]!, 255 - amount);
		}
	}
	return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Dabs along the line from `a` to `b`, spaced a quarter of the radius apart. */
export function stroke(mask: Uint8Array, source: ImageData, brush: Brush, a: { x: number; y: number }, b: { x: number; y: number }): Dirty | undefined {
	const length = Math.hypot(b.x - a.x, b.y - a.y);
	const steps = Math.max(1, Math.ceil(length / Math.max(0.5, brush.radius / 4)));
	let dirty: Dirty | undefined;
	for (let i = 1; i <= steps; i++) {
		const t = i / steps;
		dirty = union(dirty, dab(mask, source, brush, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
	}
	return dirty;
}

export function union(a: Dirty | undefined, b: Dirty | undefined): Dirty | undefined {
	if (!a) return b;
	if (!b) return a;
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** The picture with the mask as its alpha (multiplied with any alpha it had), for `rect`. */
export function cutout(source: ImageData, mask: Uint8Array, rect: Dirty = { x: 0, y: 0, w: source.width, h: source.height }): ImageData {
	const out = new ImageData(rect.w, rect.h);
	const { width, data } = source;
	for (let y = 0; y < rect.h; y++) {
		for (let x = 0; x < rect.w; x++) {
			const p = (rect.y + y) * width + rect.x + x;
			const s = p * 4;
			const o = (y * rect.w + x) * 4;
			out.data[o] = data[s]!;
			out.data[o + 1] = data[s + 1]!;
			out.data[o + 2] = data[s + 2]!;
			out.data[o + 3] = Math.round((data[s + 3]! * mask[p]!) / 255);
		}
	}
	return out;
}
