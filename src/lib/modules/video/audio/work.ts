/** The heavy work on sounds, done in a worker (`worker.ts`). */
import { Fft, hann } from './fft';
import { hear, NOTE_RATE, type Heard } from './notes';
import { shiftPitch, type Shift } from './tune';

export type Task =
	| { kind: 'hear'; samples: Float32Array; a4: number }
	| { kind: 'tune'; channels: Float32Array[]; rate: number; shifts: Shift[] }
	| { kind: 'spectrum'; samples: Float32Array }
	| { kind: 'loudness'; channels: Float32Array[]; rate: number };

export interface Results {
	hear: Heard;
	tune: Float32Array[];
	spectrum: Uint8Array;
	loudness: Loudness;
}

export function run(task: Task): Results[Task['kind']] {
	if (task.kind === 'hear') return hear(task.samples, task.a4);
	if (task.kind === 'tune') return shiftPitch(task.channels, task.rate, task.shifts);
	if (task.kind === 'spectrum') return spectrum(task.samples);
	return loudness(task.channels, task.rate);
}

// ---- spectrum over time ----------------------------------------------------------

/** Rows of the spectrum, evenly in pitch from `SPECTRUM_LOW` to `SPECTRUM_HIGH`. */
export const SPECTRUM_ROWS = 256;
export const SPECTRUM_LOW = 40;
export const SPECTRUM_HIGH = 7600;
export const SPECTRUM_HOP = 0.016;

/** How loud each row is, every `SPECTRUM_HOP` seconds: -80 dB is 0, 0 dB is 255. */
export function spectrum(samples: Float32Array): Uint8Array {
	const size = 4096;
	const fft = new Fft(size);
	const window = hann(size);
	const hop = NOTE_RATE * SPECTRUM_HOP;
	const frames = Math.ceil(samples.length / hop);
	const out = new Uint8Array(frames * SPECTRUM_ROWS);
	const re = new Float64Array(size);
	const im = new Float64Array(size);
	const edge = (row: number) => ((SPECTRUM_LOW * (SPECTRUM_HIGH / SPECTRUM_LOW) ** (row / SPECTRUM_ROWS)) / NOTE_RATE) * size;
	for (let f = 0; f < frames; f++) {
		const at = Math.round(f * hop) - size / 2;
		for (let i = 0; i < size; i++) {
			re[i] = (samples[at + i] ?? 0) * window[i]!;
			im[i] = 0;
		}
		fft.forward(re, im);
		for (let row = 0; row < SPECTRUM_ROWS; row++) {
			const from = Math.ceil(edge(row));
			const to = edge(row + 1);
			// Low rows are narrower than what the transform tells apart: between two of its steps.
			const middle = edge(row + 0.5);
			const k0 = Math.floor(middle);
			const power = (k: number) => re[k]! ** 2 + im[k]! ** 2;
			let most = power(k0) ** (1 - (middle - k0)) * power(k0 + 1) ** (middle - k0);
			for (let k = from; k < to; k++) most = Math.max(most, power(k));
			// A full-scale tone peaks at a quarter of the window.
			const db = 10 * Math.log10(most / (size / 4) ** 2 + 1e-12);
			out[f * SPECTRUM_ROWS + row] = Math.max(0, Math.min(255, Math.round(((db + 80) / 80) * 255)));
		}
	}
	return out;
}

// ---- loudness --------------------------------------------------------------------

export interface Loudness {
	/** LUFS over 3 seconds, ten times a second. */
	short: Float32Array;
	/** LUFS of the whole sound, silence left out (ITU-R BS.1770). */
	whole: number;
	/** Loudest sample in dB. */
	peak: number;
}

/** Louder treble and no rumble, as ears have it; coefficients for 48 kHz. */
const SHELF = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const PASS = [1, -2, 1, -1.99004745483398, 0.99007225036621];

export function loudness(channels: Float32Array[], rate: number): Loudness {
	const block = Math.round(rate / 10);
	const count = Math.max(1, Math.floor((channels[0]?.length ?? 0) / block));
	const power = new Float64Array(count);
	let peak = 0;
	for (const samples of channels) {
		let [x1, x2, y1, y2, z1, z2] = [0, 0, 0, 0, 0, 0];
		for (let i = 0; i < samples.length; i++) {
			const x = samples[i]!;
			peak = Math.max(peak, Math.abs(x));
			const y = SHELF[0]! * x + SHELF[1]! * x1 + SHELF[2]! * x2 - SHELF[3]! * y1 - SHELF[4]! * y2;
			const z = PASS[0]! * y + PASS[1]! * y1 + PASS[2]! * y2 - PASS[3]! * z1 - PASS[4]! * z2;
			[x2, x1, y2, y1, z2, z1] = [x1, x, y1, y, z1, z];
			const b = Math.floor(i / block);
			if (b < count) power[b]! += (z * z) / block;
		}
	}
	const lufs = (p: number) => (p > 0 ? -0.691 + 10 * Math.log10(p) : -Infinity);
	const mean = (from: number, to: number) => {
		let sum = 0;
		for (let i = from; i < to; i++) sum += power[i]!;
		return sum / Math.max(1, to - from);
	};
	const short = Float32Array.from({ length: count }, (_, i) => Math.max(-70, lufs(mean(Math.max(0, i - 15), Math.min(count, i + 15)))));
	const parts = Array.from({ length: Math.max(1, count - 3) }, (_, i) => mean(i, Math.min(count, i + 4)));
	const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / (list.length || 1);
	const loud = parts.filter((p) => lufs(p) > -70);
	const gate = lufs(average(loud)) - 10;
	return { short, whole: lufs(average(loud.filter((p) => lufs(p) > gate))), peak: 20 * Math.log10(peak || 1e-9) };
}
