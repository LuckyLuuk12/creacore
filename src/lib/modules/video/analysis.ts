import { isTauri } from '#lib/core/platform/platform.ts';
import { mediaUrl } from './media';

/**
 * What the timeline draws inside clips: the loudness of bass, mids and
 * treble over time for sound, the most prominent colour once a second for
 * video. The desktop app reads both with FFmpeg and caches them
 * (video_analysis.rs); without it the webview decodes what it can play.
 * Each file is read once per session.
 */

/** Bins per second of `SoundBands`; matches video_analysis.rs. */
export const BINS_PER_SECOND = 50;
const RATE = 16000;
const LOW = 250;
const HIGH = 4000;
/** Files larger than this are not decoded in the webview (the whole sound would sit in memory). */
const WEBVIEW_LIMIT = 300 * 1024 * 1024;

/** Three bytes per bin: peaks of bass, mids and treble, 0 to 255. */
export type SoundBands = Uint8Array;
/** Three bytes (RGB) per second. */
export type FrameColors = Uint8Array;

const sounds = new Map<string, Promise<SoundBands | undefined>>();
const colors = new Map<string, Promise<FrameColors | undefined>>();

async function native(command: string, path: string): Promise<Uint8Array | undefined> {
	if (!isTauri()) return undefined;
	try {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		return new Uint8Array(await invoke<ArrayBuffer>(command, { path }));
	} catch {
		return undefined;
	}
}

export function soundBands(path: string): Promise<SoundBands | undefined> {
	let result = sounds.get(path);
	if (!result) {
		result = native('video_sound_bands', path).then((bytes) => bytes ?? decodeInWebview(path).catch(() => undefined));
		sounds.set(path, result);
	}
	return result;
}

export function frameColors(path: string): Promise<FrameColors | undefined> {
	let result = colors.get(path);
	if (!result) {
		result = native('video_frame_colors', path).then((bytes) => bytes ?? sampleInWebview(path).catch(() => undefined));
		colors.set(path, result);
	}
	return result;
}

// ---- band splitting (same filters as video_analysis.rs) --------------------------

class Biquad {
	#b: [number, number, number];
	#a: [number, number];
	#x1 = 0;
	#x2 = 0;
	#y1 = 0;
	#y2 = 0;

	constructor(kind: 'low' | 'high', freq: number, rate: number) {
		const w = (2 * Math.PI * freq) / rate;
		const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
		const c = Math.cos(w);
		const a0 = 1 + alpha;
		const b = kind === 'low' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
		this.#b = [b[0]! / a0, b[1]! / a0, b[2]! / a0];
		this.#a = [(-2 * c) / a0, (1 - alpha) / a0];
	}

	run(x: number): number {
		const y = this.#b[0] * x + this.#b[1] * this.#x1 + this.#b[2] * this.#x2 - this.#a[0] * this.#y1 - this.#a[1] * this.#y2;
		this.#x2 = this.#x1;
		this.#x1 = x;
		this.#y2 = this.#y1;
		this.#y1 = y;
		return y;
	}
}

/** Peaks of bass, mids and treble per bin of mono `samples` at `rate`. */
export function splitBands(samples: Float32Array, rate: number): SoundBands {
	const low = new Biquad('low', LOW, rate);
	const midHigh = new Biquad('high', LOW, rate);
	const midLow = new Biquad('low', HIGH, rate);
	const high = new Biquad('high', HIGH, rate);
	const perBin = Math.round(rate / BINS_PER_SECOND);
	const out = new Uint8Array(Math.ceil(samples.length / perBin) * 3);
	let peaks = [0, 0, 0];
	let bin = 0;
	for (let i = 0; i < samples.length; i++) {
		const x = samples[i]!;
		const bands = [low.run(x), midLow.run(midHigh.run(x)), high.run(x)];
		for (let b = 0; b < 3; b++) peaks[b] = Math.max(peaks[b]!, Math.abs(bands[b]!));
		if ((i + 1) % perBin === 0 || i === samples.length - 1) {
			for (let b = 0; b < 3; b++) out[bin * 3 + b] = Math.round(Math.min(1, peaks[b]!) * 255);
			peaks = [0, 0, 0];
			bin++;
		}
	}
	return out;
}

async function decodeInWebview(path: string): Promise<SoundBands | undefined> {
	const response = await fetch(await mediaUrl(path));
	const size = Number(response.headers.get('content-length') ?? 0);
	if (size > WEBVIEW_LIMIT) return undefined;
	const data = await response.arrayBuffer();
	// Decoding into a 16 kHz context resamples on the way.
	const context = new OfflineAudioContext(1, 1, RATE);
	const buffer = await context.decodeAudioData(data);
	const mono = new Float32Array(buffer.length);
	for (let c = 0; c < buffer.numberOfChannels; c++) {
		const channel = buffer.getChannelData(c);
		for (let i = 0; i < mono.length; i++) mono[i]! += channel[i]! / buffer.numberOfChannels;
	}
	return splitBands(mono, buffer.sampleRate);
}

// ---- colours ------------------------------------------------------------------

/** The colour that stands out among RGBA pixels (same rule as video_analysis.rs). */
export function dominant(pixels: Uint8ClampedArray | Uint8Array, stride = 4): [number, number, number] {
	const weight = new Float64Array(512);
	const sum = new Float64Array(512 * 3);
	for (let i = 0; i + 2 < pixels.length; i += stride) {
		const r = pixels[i]!;
		const g = pixels[i + 1]!;
		const b = pixels[i + 2]!;
		const max = Math.max(r, g, b);
		const saturation = max ? (max - Math.min(r, g, b)) / max : 0;
		const w = 1 + 3 * saturation;
		const box = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
		weight[box]! += w;
		sum[box * 3]! += r * w;
		sum[box * 3 + 1]! += g * w;
		sum[box * 3 + 2]! += b * w;
	}
	let best = 0;
	for (let i = 1; i < 512; i++) if (weight[i]! > weight[best]!) best = i;
	const w = weight[best]! || 1;
	return [Math.round(sum[best * 3]! / w), Math.round(sum[best * 3 + 1]! / w), Math.round(sum[best * 3 + 2]! / w)];
}

/** Seeks through the video at most 120 times; seconds in between repeat the nearest sample. */
async function sampleInWebview(path: string): Promise<FrameColors | undefined> {
	const video = document.createElement('video');
	video.muted = true;
	video.preload = 'auto';
	video.src = await mediaUrl(path);
	await new Promise<void>((resolve, reject) => {
		video.onloadedmetadata = () => resolve();
		video.onerror = () => reject(new Error('cannot play'));
	});
	const seconds = Math.max(1, Math.ceil(Number.isFinite(video.duration) ? video.duration : 0));
	const step = Math.max(1, Math.ceil(seconds / 120));
	const canvas = document.createElement('canvas');
	canvas.width = 16;
	canvas.height = 9;
	const context = canvas.getContext('2d', { willReadFrequently: true })!;
	const out = new Uint8Array(seconds * 3);
	for (let s = 0; s < seconds; s += step) {
		await new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, 3000);
			video.onseeked = () => {
				clearTimeout(timer);
				resolve();
			};
			video.currentTime = Math.min(s + 0.01, Math.max(0, video.duration - 0.05));
		});
		context.drawImage(video, 0, 0, 16, 9);
		const color = dominant(context.getImageData(0, 0, 16, 9).data);
		for (let k = s; k < Math.min(seconds, s + step); k++) out.set(color, k * 3);
	}
	video.removeAttribute('src');
	video.load();
	return out;
}
