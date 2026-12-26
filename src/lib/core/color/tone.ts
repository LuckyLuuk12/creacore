/**
 * Colour changes of pictures and video as one matrix, so that the image
 * editor, the video preview and both video exports give the same colours.
 */
export interface Tone {
	/** Degrees around the colour wheel, -180 to 180. */
	hue: number;
	/** -1 (blue) to 1 (orange). */
	temperature: number;
	/** -1 (magenta) to 1 (green). */
	tint: number;
	/** 0 to 1. */
	sepia: number;
	/** 0 to 1: lifts black and dims white, as an old print. */
	fade: number;
	/** 0 to 1. */
	invert: number;
}

export const NO_TONE: Tone = { hue: 0, temperature: 0, tint: 0, sepia: 0, fade: 0, invert: 0 };

/** Three rows of red, green, blue and an offset; colours go from 0 to 1. */
export type ColorMatrix = number[];

const LUMA = [0.213, 0.715, 0.072] as const;

/** `second` after `first`. */
function then(first: ColorMatrix, second: ColorMatrix): ColorMatrix {
	const out: number[] = [];
	for (let row = 0; row < 3; row++)
		for (let col = 0; col < 4; col++) {
			let sum = col === 3 ? second[row * 4 + 3]! : 0;
			for (let k = 0; k < 3; k++) sum += second[row * 4 + k]! * first[k * 4 + col]!;
			out.push(sum);
		}
	return out;
}

const scale = (r: number, g: number, b: number, offset = 0): ColorMatrix => [r, 0, 0, offset, 0, g, 0, offset, 0, 0, b, offset];

/** From the colour as it is to `target`, by `amount`. */
const mix = (target: ColorMatrix, amount: number): ColorMatrix => target.map((v, i) => v * amount + (i % 5 === 0 ? 1 - amount : 0));

function hueMatrix(degrees: number): ColorMatrix {
	const c = Math.cos((degrees * Math.PI) / 180);
	const s = Math.sin((degrees * Math.PI) / 180);
	const [r, g, b] = LUMA;
	return [
		r + c * (1 - r) - s * r, g - c * g - s * g, b - c * b + s * (1 - b), 0,
		r - c * r + s * 0.143, g + c * (1 - g) + s * 0.14, b - c * b - s * 0.283, 0,
		r - c * r - s * (1 - r), g - c * g + s * g, b + c * (1 - b) + s * b, 0
	];
}

const SEPIA: ColorMatrix = [0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0];

/** The matrix of a tone; nothing when it changes nothing. */
export function toneMatrix(t: Tone): ColorMatrix | undefined {
	const steps: ColorMatrix[] = [];
	if (t.hue) steps.push(hueMatrix(t.hue));
	if (t.temperature || t.tint) steps.push(scale(1 + 0.25 * t.temperature - 0.1 * t.tint, 1 + 0.03 * t.temperature + 0.15 * t.tint, 1 - 0.25 * t.temperature - 0.1 * t.tint));
	if (t.sepia) steps.push(mix(SEPIA, t.sepia));
	if (t.fade) steps.push(scale(1 - 0.3 * t.fade, 1 - 0.3 * t.fade, 1 - 0.3 * t.fade, 0.16 * t.fade));
	if (t.invert) steps.push(scale(1 - 2 * t.invert, 1 - 2 * t.invert, 1 - 2 * t.invert, t.invert));
	return steps.length ? steps.reduce(then) : undefined;
}

/** The colour matrix of brightness, contrast and saturation, as CSS filters have them. */
export function basicMatrix(brightness: number, contrast: number, saturation: number): ColorMatrix {
	const [r, g, b] = LUMA;
	const s = saturation;
	const saturate = [r + (1 - r) * s, g - g * s, b - b * s, 0, r - r * s, g + (1 - g) * s, b - b * s, 0, r - r * s, g - g * s, b + (1 - b) * s, 0];
	return then(then(scale(brightness, brightness, brightness), scale(contrast, contrast, contrast, 0.5 - contrast / 2)), saturate);
}

export interface Look {
	id: string;
	label: string;
	values: Partial<Tone & { brightness: number; contrast: number; saturation: number; vignette: number }>;
}

/** Ready-made settings, offered for pictures and for video. */
export const LOOKS: readonly Look[] = [
	{ id: 'vivid', label: 'Vivid', values: { contrast: 1.12, saturation: 1.35 } },
	{ id: 'warm', label: 'Warm', values: { temperature: 0.45, saturation: 1.08 } },
	{ id: 'cool', label: 'Cool', values: { temperature: -0.45, contrast: 1.05 } },
	{ id: 'cinema', label: 'Cinema', values: { contrast: 1.18, saturation: 0.85, temperature: 0.18, tint: 0.12, vignette: 0.45 } },
	{ id: 'vintage', label: 'Vintage', values: { sepia: 0.35, fade: 0.5, saturation: 0.85, vignette: 0.4 } },
	{ id: 'faded', label: 'Faded', values: { fade: 0.8, saturation: 0.75 } },
	{ id: 'noir', label: 'Noir', values: { saturation: 0, contrast: 1.4, brightness: 0.95, vignette: 0.55 } },
	{ id: 'mono', label: 'Black and White', values: { saturation: 0 } },
	{ id: 'sepia', label: 'Sepia', values: { sepia: 0.9 } },
	{ id: 'negative', label: 'Negative', values: { invert: 1 } }
];

/** How dark a vignette makes a point, `d` from the middle (0) to a corner (1), as FFmpeg's `vignette` does. */
export const vignetteAt = (amount: number, d: number): number => Math.cos(((amount * Math.PI) / 3) * Math.min(1, d)) ** 4;

export interface ColorKey {
	/** `#rrggbb` */
	color: string;
	/** 0 to 1: how far from the colour still goes. */
	strength: number;
	/** 0 to 1: how gradual the edge is. */
	softness: number;
}

/**
 * What stays of a pixel when a colour is made transparent (a green screen):
 * `r, g, b, offset`, giving an opacity that is to be cut off at 0 and 1.
 * Straight-line maths, which every renderer has.
 */
export function keyVector(key: ColorKey): [number, number, number, number] {
	const rgb = [1, 3, 5].map((i) => parseInt(key.color.slice(i, i + 2), 16) / 255);
	const mean = (rgb[0]! + rgb[1]! + rgb[2]!) / 3;
	const chroma = rgb.map((v) => v - mean);
	const size = chroma.reduce((n, v) => n + v * v, 0);
	// How much of the colour is in a pixel: 1 for the colour itself. Black, white and greys go by lightness.
	const [d, base] = size > 0.01 ? [chroma.map((v) => v / size), 0] : mean > 0.5 ? [[1, 1, 1].map((v) => v / 3 / mean), 0] : [[-1, -1, -1].map((v) => v / 3 / (1 - mean)), 1 / (1 - mean)];
	const gone = 1 - Math.min(0.95, Math.max(0.02, key.strength));
	const width = Math.max(0.03, key.softness);
	return [-d[0]! / width, -d[1]! / width, -d[2]! / width, (gone - base) / width];
}

/** Changes pixels in place. */
export function applyMatrix(data: Uint8ClampedArray, m: ColorMatrix): void {
	for (let i = 0; i < data.length; i += 4) {
		if (!data[i + 3]) continue;
		const r = data[i]!;
		const g = data[i + 1]!;
		const b = data[i + 2]!;
		data[i] = m[0]! * r + m[1]! * g + m[2]! * b + m[3]! * 255;
		data[i + 1] = m[4]! * r + m[5]! * g + m[6]! * b + m[7]! * 255;
		data[i + 2] = m[8]! * r + m[9]! * g + m[10]! * b + m[11]! * 255;
	}
}

/** Makes a colour transparent in place, with the numbers of `keyVector`. */
export function applyKey(data: Uint8ClampedArray, k: readonly number[]): void {
	for (let i = 0; i < data.length; i += 4) {
		const a = data[i + 3]!;
		if (a) data[i + 3] = (Math.min(1, Math.max(0, (k[0]! * data[i]! + k[1]! * data[i + 1]! + k[2]! * data[i + 2]!) / 255 + k[3]!)) * a) + 0.5;
	}
}

interface Pixels {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}

/** Crisper edges, in place. */
export function sharpen({ width, height, data }: Pixels, amount: number): void {
	const src = data.slice();
	const row = width * 4;
	const middle = 1 + 4 * amount;
	for (let y = 0; y < height; y++) {
		const up = y > 0 ? -row : 0;
		const down = y < height - 1 ? row : 0;
		for (let x = 0; x < width; x++) {
			const i = y * row + x * 4;
			const left = x > 0 ? -4 : 0;
			const right = x < width - 1 ? 4 : 0;
			for (let c = i; c < i + 3; c++) data[c] = src[c]! * middle - amount * (src[c + up]! + src[c + down]! + src[c + left]! + src[c + right]!);
		}
	}
}

/** Darker corners, in place. */
export function vignette({ width, height, data }: Pixels, amount: number): void {
	const table = Float32Array.from({ length: 1025 }, (_, i) => vignetteAt(amount, Math.sqrt(i / 1024)));
	const far = (width * width + height * height) / 4;
	for (let y = 0, i = 0; y < height; y++) {
		const dy = (y + 0.5 - height / 2) ** 2;
		for (let x = 0; x < width; x++, i += 4) {
			const v = table[Math.round((((x + 0.5 - width / 2) ** 2 + dy) / far) * 1024)]!;
			data[i] = data[i]! * v;
			data[i + 1] = data[i + 1]! * v;
			data[i + 2] = data[i + 2]! * v;
		}
	}
}
