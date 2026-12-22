/** Moving parts of a sound to another pitch, without changing how long they take. */
import { Fft, hann } from './fft';

export interface Shift {
	/** Seconds in the file. */
	from: number;
	to: number;
	/** Hundredths of a semitone. */
	cents: number;
}

export const MOST_CENTS = 2400;

/** `shifts` with one stretch set to `cents` (0: as recorded); what it covers is replaced. */
export function withShift(shifts: readonly Shift[], from: number, to: number, cents: number): Shift[] {
	const out: Shift[] = [];
	for (const s of shifts) {
		if (s.from < from) out.push({ ...s, to: Math.min(s.to, from) });
		if (s.to > to) out.push({ ...s, from: Math.max(s.from, to) });
	}
	const c = Math.round(Math.max(-MOST_CENTS, Math.min(MOST_CENTS, cents)));
	if (c && to > from) out.push({ from, to, cents: c });
	out.sort((a, b) => a.from - b.from);
	// Neighbours with the same pitch are one, so no seam is heard.
	return out
		.filter((s) => s.to - s.from > 0.001)
		.reduce<Shift[]>((list, s) => {
			const last = list.at(-1);
			if (last && last.cents === s.cents && s.from - last.to < 0.001) last.to = s.to;
			else list.push({ ...s });
			return list;
		}, []);
}

/** The shift at a moment. */
export const shiftAt = (shifts: readonly Shift[] | undefined, t: number) => shifts?.find((s) => t >= s.from && t < s.to)?.cents ?? 0;

/** The shift that most of a stretch has. */
export function shiftOver(shifts: readonly Shift[] | undefined, from: number, to: number): number {
	const time = new Map<number, number>([[0, to - from]]);
	for (const s of shifts ?? []) {
		const part = Math.min(s.to, to) - Math.max(s.from, from);
		if (part <= 0) continue;
		time.set(s.cents, (time.get(s.cents) ?? 0) + part);
		time.set(0, time.get(0)! - part);
	}
	return [...time].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

const SIZE = 4096;
const HOP = SIZE / 8;

/**
 * A phase vocoder that moves the peaks of the spectrum (Laroche and Dolson,
 * 1999). It works for chords as well as for one voice. Parts without a shift
 * stay exactly as they are.
 */
export function shiftPitch(channels: Float32Array[], rate: number, shifts: readonly Shift[], onProgress?: (done: number) => void): Float32Array[] {
	const fft = new Fft(SIZE);
	const window = hann(SIZE);
	const half = SIZE / 2;
	// Two windows (in and out) overlapping eight times add up to this.
	const scale = 1 / 3;
	const re = new Float64Array(SIZE);
	const im = new Float64Array(SIZE);
	const outRe = new Float64Array(SIZE);
	const outIm = new Float64Array(SIZE);
	const size = new Float64Array(half + 1);
	const total = shifts.reduce((sum, s) => sum + s.to - s.from, 0) * channels.length || 1;
	let done = 0;

	return channels.map((input) => {
		const output = input.slice();
		for (const s of shifts) {
			const ratio = 2 ** (s.cents / 1200);
			const begin = Math.max(0, Math.round(s.from * rate));
			const end = Math.min(input.length, Math.round(s.to * rate));
			if (end <= begin) continue;
			const wet = new Float32Array(end - begin);
			let turn = new Float64Array(half + 1);
			for (let at = begin - SIZE + HOP; at < end; at += HOP) {
				for (let i = 0; i < SIZE; i++) {
					re[i] = (input[at + i] ?? 0) * window[i]!;
					im[i] = 0;
				}
				fft.forward(re, im);
				for (let k = 0; k <= half; k++) size[k] = re[k]! ** 2 + im[k]! ** 2;
				outRe.fill(0);
				outIm.fill(0);
				const next = new Float64Array(half + 1);
				const peaks: number[] = [];
				for (let k = 2; k < half - 1; k++) if (size[k]! > size[k - 1]! && size[k]! >= size[k + 1]! && size[k]! > size[k - 2]! && size[k]! >= size[k + 2]!) peaks.push(k);
				for (let p = 0; p < peaks.length; p++) {
					const k = peaks[p]!;
					// Up to the lowest point between this peak and the next.
					const low = p ? valley(size, peaks[p - 1]!, k) : 0;
					const high = p + 1 < peaks.length ? valley(size, k, peaks[p + 1]!) - 1 : half;
					// The peak's own frequency, between the bins.
					const [a, b, c] = [Math.log(size[k - 1]! + 1e-20), Math.log(size[k]! + 1e-20), Math.log(size[k + 1]! + 1e-20)];
					const bend = a - 2 * b + c;
					const exact = k + (bend < 0 ? (a - c) / (2 * bend) : 0);
					const move = exact * (ratio - 1);
					const bins = Math.round(move);
					const angle = (turn[k]! + (2 * Math.PI * move * HOP) / SIZE) % (2 * Math.PI);
					// The window starts at `at`, so a whole-bin move also turns with it.
					const cos = Math.cos(angle);
					const sin = Math.sin(angle);
					for (let i = low; i <= high; i++) {
						next[i] = angle;
						const to = i + bins;
						if (to < 0 || to > half) continue;
						outRe[to]! += re[i]! * cos - im[i]! * sin;
						outIm[to]! += re[i]! * sin + im[i]! * cos;
					}
				}
				turn = next;
				outIm[0] = 0;
				outIm[half] = 0;
				for (let k = 1; k < half; k++) {
					outRe[SIZE - k] = outRe[k]!;
					outIm[SIZE - k] = -outIm[k]!;
				}
				fft.inverse(outRe, outIm);
				const first = Math.max(0, begin - at);
				const last = Math.min(SIZE, end - at);
				for (let i = first; i < last; i++) wet[at + i - begin]! += outRe[i]! * window[i]! * scale;
			}
			// Short fades from and to the sound beside it.
			const fade = Math.min(Math.round(rate * 0.012), wet.length >> 1);
			for (let i = 0; i < wet.length; i++) {
				const w = Math.min(1, (i + 1) / fade, (wet.length - i) / fade);
				output[begin + i] = input[begin + i]! * (1 - w) + wet[i]! * w;
			}
			done += s.to - s.from;
			onProgress?.(done / total);
		}
		return output;
	});
}

function valley(size: Float64Array, a: number, b: number): number {
	let low = a + 1;
	for (let k = a + 1; k < b; k++) if (size[k]! < size[low]!) low = k;
	return low;
}
