/** How the sound views that run along the timeline are drawn. */
import { BINS_PER_SECOND } from '../analysis';
import { BANDS, clipEnd, dbToGain, eqOf, type Clip } from '../timeline';
import type { VideoModel } from '../video-model.svelte';
import { fileTime, timeOf, volumeAt, xOf, type Colors } from './axis';
import { NOTE_RATE } from './notes';
import { SPECTRUM_HIGH, SPECTRUM_HOP, SPECTRUM_LOW, SPECTRUM_ROWS, type Loudness } from './work';

export interface Area {
	model: VideoModel;
	clip: Clip;
	width: number;
	height: number;
	colors: Colors;
}

/** The part of a clip that is in view, in pixels. */
function span({ model, clip, width }: Area): [number, number] {
	return [Math.max(0, Math.floor(xOf(model, clip.start))), Math.min(width, Math.ceil(xOf(model, clipEnd(clip))))];
}

export const DB_LINES = [0, -6, -12, -24];

/** The wave as it is heard, with the clip's volume; what is too loud is red. */
export function drawWave(g: CanvasRenderingContext2D, area: Area, samples: Float32Array): void {
	const { model, clip, height, colors } = area;
	const [from, to] = span(area);
	const middle = height / 2;
	const reach = middle - 4;
	const y = (v: number) => middle - Math.max(-1, Math.min(1, v)) * reach;
	const at = (x: number) => fileTime(clip, timeOf(model, x)) * NOTE_RATE;
	const perPixel = (clip.speed / model.scale) * NOTE_RATE;
	const last = Math.min(samples.length, clip.out * NOTE_RATE);
	if (perPixel < 2) {
		// Close enough to see the line itself.
		g.strokeStyle = colors.accent;
		g.lineWidth = 1.5;
		g.beginPath();
		for (let x = from; x < to; x += 0.5) {
			const i = at(x);
			const a = samples[Math.floor(i)] ?? 0;
			g.lineTo(x, y((a + ((samples[Math.floor(i) + 1] ?? 0) - a) * (i % 1)) * volumeAt(clip, timeOf(model, x))));
		}
		g.stroke();
		return;
	}
	const over: [number, number][] = [];
	const body: [number, number, number][] = [];
	g.globalAlpha = 0.55;
	g.fillStyle = colors.accent;
	for (let x = from; x < to; x++) {
		const begin = Math.max(0, Math.floor(at(x)));
		const end = Math.min(last, Math.max(begin + 1, Math.floor(at(x + 1))));
		let [low, high, sum] = [0, 0, 0];
		for (let i = begin; i < end; i++) {
			const s = samples[i]!;
			if (s < low) low = s;
			if (s > high) high = s;
			sum += s * s;
		}
		const gain = volumeAt(clip, timeOf(model, x));
		g.fillRect(x, y(high * gain), 1, Math.max(1, y(low * gain) - y(high * gain)));
		const rms = Math.sqrt(sum / Math.max(1, end - begin)) * gain;
		body.push([x, y(rms), y(-rms) - y(rms)]);
		if (Math.max(high, -low) * gain > 1) over.push([x, 1]);
	}
	// The average loudness, darker inside the peaks.
	g.globalAlpha = 1;
	for (const [x, top, tall] of body) g.fillRect(x, top, 1, Math.max(1, tall));
	g.fillStyle = colors.danger;
	for (const [x] of over) {
		g.fillRect(x, 0, 1, 4);
		g.fillRect(x, height - 4, 1, 4);
	}
}

/** Bass, mids and treble as three waves above each other. */
export function drawBands(g: CanvasRenderingContext2D, area: Area, bands: Uint8Array): void {
	const { model, clip, height } = area;
	const [from, to] = span(area);
	const bins = bands.length / 3;
	const eq = eqOf(clip);
	const lane = height / 3;
	BANDS.forEach((b, i) => {
		// Treble on top, as in music.
		const middle = lane * (2 - i) + lane / 2;
		const boost = dbToGain(eq[b.key]);
		g.fillStyle = b.color;
		for (let x = from; x < to; x++) {
			const first = Math.max(0, Math.floor(fileTime(clip, timeOf(model, x)) * BINS_PER_SECOND));
			const end = Math.min(bins, Math.max(first + 1, Math.ceil(fileTime(clip, timeOf(model, x + 1)) * BINS_PER_SECOND)));
			let peak = 0;
			for (let k = first; k < end; k++) peak = Math.max(peak, bands[k * 3 + i]!);
			const tall = Math.min(1, (peak / 255) ** 0.6 * boost * volumeAt(clip, timeOf(model, x))) * (lane - 6);
			g.fillRect(x, middle - tall / 2, 1, Math.max(1, tall));
		}
	});
}

/** A colour as red, green and blue. */
function rgb(color: string): [number, number, number] {
	const g = new OffscreenCanvas(1, 1).getContext('2d')!;
	g.fillStyle = color;
	g.fillRect(0, 0, 1, 1);
	const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
	return [r!, gr!, b!];
}

/** From the background over the accent colour to the text colour. */
export function ramp(colors: Colors): Uint8ClampedArray {
	const stops = [rgb(colors.bg), rgb(colors.accent), rgb(colors.fg)] as const;
	const out = new Uint8ClampedArray(256 * 3);
	for (let i = 0; i < 256; i++) {
		// Quiet sounds are noise mostly: they start a little later.
		const v = Math.max(0, (i - 60) / 195);
		const [a, b, t] = v < 0.6 ? [stops[0], stops[1], v / 0.6] : [stops[1], stops[2], (v - 0.6) / 0.4];
		for (let c = 0; c < 3; c++) out[i * 3 + c] = a[c]! + (b[c]! - a[c]!) * t;
	}
	return out;
}

/** `only`: a part of the clip in pixels, `top` and `tall`: where the highest pitch is and how far down the lowest. */
export function drawSpectrum(g: CanvasRenderingContext2D, area: Area, data: Uint8Array, only: [number, number] = [0, Infinity], top = 0, tall = area.height): void {
	const { model, clip } = area;
	const all = span(area);
	const from = Math.max(all[0], Math.floor(only[0]));
	const to = Math.min(all[1], Math.ceil(only[1]));
	if (to <= from) return;
	const map = ramp(area.colors);
	const image = new ImageData(to - from, SPECTRUM_ROWS);
	const frames = data.length / SPECTRUM_ROWS;
	for (let x = 0; x < image.width; x++) {
		const first = Math.min(frames - 1, Math.max(0, Math.floor(fileTime(clip, timeOf(model, from + x)) / SPECTRUM_HOP)));
		const end = Math.min(frames, Math.max(first + 1, Math.floor(fileTime(clip, timeOf(model, from + x + 1)) / SPECTRUM_HOP)));
		// Far out, a few looks per pixel are enough.
		const step = Math.max(1, Math.ceil((end - first) / 6));
		for (let row = 0; row < SPECTRUM_ROWS; row++) {
			let most = 0;
			for (let f = first; f < end; f += step) most = Math.max(most, data[f * SPECTRUM_ROWS + row]!);
			const at = ((SPECTRUM_ROWS - 1 - row) * image.width + x) * 4;
			image.data[at] = map[most * 3]!;
			image.data[at + 1] = map[most * 3 + 1]!;
			image.data[at + 2] = map[most * 3 + 2]!;
			image.data[at + 3] = 255;
		}
	}
	const canvas = new OffscreenCanvas(image.width, image.height);
	canvas.getContext('2d')!.putImageData(image, 0, 0);
	g.drawImage(canvas, from, top, image.width, tall);
}

export const FREQUENCIES = [50, 100, 200, 500, 1000, 2000, 5000];
export const frequencyY = (f: number, height: number) => height * (1 - Math.log(f / SPECTRUM_LOW) / Math.log(SPECTRUM_HIGH / SPECTRUM_LOW));
export const yFrequency = (y: number, height: number) => SPECTRUM_LOW * (SPECTRUM_HIGH / SPECTRUM_LOW) ** (1 - y / height);

const QUIETEST = -48;
export const loudnessY = (lufs: number, height: number) => 6 + (height - 12) * (Math.min(0, Math.max(QUIETEST, lufs)) / QUIETEST);

export function drawLoudness(g: CanvasRenderingContext2D, area: Area, data: Loudness, target: number): void {
	const { model, clip, height, colors } = area;
	const [from, to] = span(area);
	const value = (x: number) => {
		const time = timeOf(model, x);
		return (data.short[Math.floor(fileTime(clip, time) * 10)] ?? -70) + 20 * Math.log10(Math.max(1e-4, volumeAt(clip, time)));
	};
	for (let x = from; x < to; x++) {
		const v = value(x);
		const y = loudnessY(v, height);
		g.globalAlpha = 0.3;
		g.fillStyle = v > target + 1 ? colors.danger : colors.accent;
		g.fillRect(x, y, 1, height - y);
		g.globalAlpha = 1;
		g.fillRect(x, y - 1, 1, 2);
	}
}
