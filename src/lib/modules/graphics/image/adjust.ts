/** Changes to a picture with a strength, worked out on its pixels. No DOM, so it can be tested. */
import { applyMatrix, basicMatrix, NO_TONE, sharpen, toneMatrix, vignette, type Tone } from '#lib/core/color/tone.ts';

export interface Adjustments extends Tone {
	/** 1 is unchanged, as in the video editor. */
	brightness: number;
	contrast: number;
	saturation: number;
	/** 0 to 2. */
	sharpen: number;
	/** Radius in pixels. */
	blur: number;
	/** 0 to 1. */
	vignette: number;
	/** 0 to 1. */
	grain: number;
	/** 0 to 1: light parts shine over what is next to them. */
	glow: number;
	/** Size of the blocks in pixels; 1 is unchanged. */
	pixelate: number;
	/** Steps per colour; 0 is unchanged. */
	posterize: number;
}

export const NO_ADJUSTMENTS: Adjustments = { ...NO_TONE, brightness: 1, contrast: 1, saturation: 1, sharpen: 0, blur: 0, vignette: 0, grain: 0, glow: 0, pixelate: 1, posterize: 0 };

interface Pixels {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}

/** A blur as good as a Gaussian one, in the same time for every radius: three averages over a row, then over a column. */
export function blur(target: Pixels, radius: number): void {
	const { width, height, data } = target;
	if (radius <= 0 || !data.length) return;
	// Colours count as much as they are visible, so transparent pixels leave no dark edge.
	const px = new Float32Array(data.length);
	for (let i = 0; i < data.length; i += 4) {
		const a = data[i + 3]! / 255;
		px[i] = data[i]! * a;
		px[i + 1] = data[i + 1]! * a;
		px[i + 2] = data[i + 2]! * a;
		px[i + 3] = data[i + 3]!;
	}
	// Three boxes with together the spread of the Gaussian.
	const ideal = Math.sqrt((12 * radius * radius) / 3 + 1);
	let low = Math.floor(ideal);
	if (low % 2 === 0) low--;
	const many = Math.round((12 * radius * radius - 3 * low * low - 12 * low - 9) / (-4 * low - 4));
	const line = new Float32Array(Math.max(width, height) * 4);
	const pass = (r: number, start: number, step: number, count: number) => {
		for (let i = 0; i < count; i++) for (let c = 0; c < 4; c++) line[i * 4 + c] = px[start + i * step + c]!;
		const size = 2 * r + 1;
		const last = (count - 1) * 4;
		for (let c = 0; c < 4; c++) {
			let sum = line[c]! * (r + 1);
			for (let i = 1; i <= r; i++) sum += line[Math.min(last, i * 4) + c]!;
			for (let i = 0; i < count; i++) {
				px[start + i * step + c] = sum / size;
				sum += line[Math.min(last, (i + r + 1) * 4) + c]! - line[Math.max(0, (i - r) * 4) + c]!;
			}
		}
	};
	for (let n = 0; n < 3; n++) {
		const r = ((n < many ? low : low + 2) - 1) / 2;
		if (r < 1) continue;
		for (let y = 0; y < height; y++) pass(r, y * width * 4, 4, width);
		for (let x = 0; x < width; x++) pass(r, x * 4, width * 4, height);
	}
	for (let i = 0; i < data.length; i += 4) {
		const a = px[i + 3]!;
		const back = a > 0.5 ? 255 / a : 0;
		data[i] = px[i]! * back;
		data[i + 1] = px[i + 1]! * back;
		data[i + 2] = px[i + 2]! * back;
		data[i + 3] = a;
	}
}

/** Averages blocks of `size` pixels. */
export function pixelate({ width, height, data }: Pixels, size: number): void {
	for (let by = 0; by < height; by += size)
		for (let bx = 0; bx < width; bx += size) {
			const [xe, ye] = [Math.min(width, bx + size), Math.min(height, by + size)];
			let r = 0, g = 0, b = 0, a = 0;
			for (let y = by; y < ye; y++)
				for (let x = bx, i = (y * width + bx) * 4; x < xe; x++, i += 4) {
					const w = data[i + 3]!;
					r += data[i]! * w;
					g += data[i + 1]! * w;
					b += data[i + 2]! * w;
					a += w;
				}
			const n = (xe - bx) * (ye - by);
			const color = a ? [r / a, g / a, b / a, a / n] : [0, 0, 0, 0];
			for (let y = by; y < ye; y++) for (let x = bx; x < xe; x++) data.set(color, (y * width + x) * 4);
		}
}

/** Light parts shine over what is next to them. */
function glow(target: Pixels, amount: number): void {
	const light = { width: target.width, height: target.height, data: target.data.slice() };
	applyMatrix(light.data, [1.6, 0, 0, -0.6, 0, 1.6, 0, -0.6, 0, 0, 1.6, -0.6]);
	blur(light, Math.max(2, Math.min(target.width, target.height) * 0.02));
	const d = target.data;
	for (let i = 0; i < d.length; i += 4) for (let c = i; c < i + 3; c++) d[c] = 255 - (255 - d[c]!) * (1 - (light.data[c]! / 255) * amount);
}

/** Applies everything in place, in the order of the video editor. */
export function adjust(target: Pixels, a: Adjustments): void {
	const { data } = target;
	if (a.pixelate > 1) pixelate(target, Math.round(a.pixelate));
	if (a.brightness !== 1 || a.contrast !== 1 || a.saturation !== 1) applyMatrix(data, basicMatrix(a.brightness, a.contrast, a.saturation));
	const tone = toneMatrix(a);
	if (tone) applyMatrix(data, tone);
	if (a.posterize >= 2) {
		const step = 255 / (Math.round(a.posterize) - 1);
		const table = Uint8ClampedArray.from({ length: 256 }, (_, v) => Math.round(v / step) * step);
		for (let i = 0; i < data.length; i++) if ((i & 3) !== 3) data[i] = table[data[i]!]!;
	}
	if (a.sharpen > 0) sharpen(target, a.sharpen);
	if (a.glow > 0) glow(target, a.glow);
	if (a.vignette > 0) vignette(target, a.vignette);
	if (a.blur > 0) blur(target, a.blur);
	if (a.grain > 0) {
		// The same grain every time, so moving another slider does not make it dance.
		let seed = 1;
		for (let i = 0; i < data.length; i += 4) {
			seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
			const n = ((seed >>> 16) / 65535 - 0.5) * 110 * a.grain;
			data[i] = data[i]! + n;
			data[i + 1] = data[i + 1]! + n;
			data[i + 2] = data[i + 2]! + n;
		}
	}
}
