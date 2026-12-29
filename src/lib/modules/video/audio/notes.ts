/**
 * Which notes and chords a sound has. Pitches are MIDI numbers (69 is A4);
 * a fraction is how far the sound is between two notes.
 */
import { Fft, hann } from './fft';

/** Sound is looked at in mono at this rate. */
export const NOTE_RATE = 16000;
/** Seconds between two looks at the pitch. */
export const HOP = 0.01;
const CHORD_HOP = 0.128;

export interface Note {
	/** Seconds in the file. */
	from: number;
	to: number;
	pitch: number;
	/** 0 to 1. */
	loudness: number;
}

export interface Chord {
	from: number;
	to: number;
	/** 0 is C, 11 is B. */
	root: number;
	minor: boolean;
}

export interface Key {
	root: number;
	minor: boolean;
}

export interface Heard {
	/** Pitch every `HOP` seconds; 0 where there is none. */
	curve: Float32Array;
	/** The pitch that stands out, also where several sounds play at once; the same as `curve` where one voice is clear. */
	line: Float32Array;
	notes: Note[];
	chords: Chord[];
	key?: Key;
}

const SHARPS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const DO = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
export type Naming = 'sharps' | 'flats' | 'solfege';
const NAMES: Record<Naming, string[]> = { sharps: SHARPS, flats: FLATS, solfege: DO };
const wrap = (n: number) => ((n % 12) + 12) % 12;

export const className = (pitch: number, naming: Naming = 'sharps') => NAMES[naming][wrap(Math.round(pitch))]!;
export const noteName = (pitch: number, naming: Naming = 'sharps') => `${className(pitch, naming)}${Math.floor(Math.round(pitch) / 12) - 1}`;
export const chordName = (chord: { root: number; minor: boolean }, naming: Naming = 'sharps', shift = 0) => `${className(chord.root + shift, naming)}${chord.minor ? 'm' : ''}`;
export const pitchOf = (frequency: number, a4 = 440) => 69 + 12 * Math.log2(frequency / a4);
export const frequencyOf = (pitch: number, a4 = 440) => a4 * 2 ** ((pitch - 69) / 12);

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
/** The nearest note to `pitch` that is in the key; without a key, the nearest of all twelve. */
export function nearestInKey(pitch: number, key?: Key): number {
	const whole = Math.round(pitch);
	if (!key) return whole;
	const scale = key.minor ? MINOR : MAJOR;
	let best = whole;
	let distance = Infinity;
	for (let n = whole - 2; n <= whole + 2; n++) {
		const d = Math.abs(n - pitch);
		if (scale.includes(wrap(n - key.root)) && d < distance) [best, distance] = [n, d];
	}
	return best;
}

// ---- pitch ----------------------------------------------------------------------

const LOWEST = 55;
const HIGHEST = 1500;
const WINDOW = 800;

/**
 * The pitch at each `HOP` of one voice or instrument (the YIN method: how
 * far must the sound be shifted to look like itself again), and the loudness.
 */
export function pitchCurve(samples: Float32Array, a4 = 440): { curve: Float32Array; loudness: Float32Array } {
	const hop = NOTE_RATE * HOP;
	const least = Math.floor(NOTE_RATE / HIGHEST);
	const most = Math.ceil(NOTE_RATE / LOWEST);
	const count = Math.max(0, Math.floor((samples.length - WINDOW - most) / hop));
	const curve = new Float32Array(count);
	const loudness = new Float32Array(count);
	const difference = new Float64Array(most + 1);
	for (let f = 0; f < count; f++) {
		const at = f * hop;
		let power = 0;
		for (let i = 0; i < WINDOW; i++) power += samples[at + i]! ** 2;
		const level = Math.sqrt(power / WINDOW);
		loudness[f] = level;
		if (level < 0.004) continue;
		let sum = 0;
		let found = 0;
		difference[0] = 1;
		for (let lag = 1; lag <= most; lag++) {
			let d = 0;
			for (let i = 0; i < WINDOW; i += 2) {
				const x = samples[at + i]! - samples[at + i + lag]!;
				d += x * x;
			}
			sum += d;
			difference[lag] = sum > 0 ? (d * lag) / sum : 1;
			// The first dip that is deep enough; later ones are whole multiples of it.
			if (lag > least + 1 && difference[lag - 1]! < 0.15 && difference[lag]! >= difference[lag - 1]!) {
				found = lag - 1;
				break;
			}
		}
		if (!found) continue;
		// Between samples: the bottom of a curve through three points.
		const [a, b, c] = [difference[found - 1]!, difference[found]!, difference[found + 1]!];
		const bend = a - 2 * b + c;
		curve[f] = pitchOf(NOTE_RATE / (found + (bend > 0 ? (a - c) / (2 * bend) : 0)), a4);
	}
	return { curve, loudness };
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;

/**
 * Cuts a stretch where one held note goes over into another close by.
 * Averages are compared, so a voice that wavers around a note stays whole.
 */
function steps(curve: Float32Array, start: number, end: number, least: number): [number, number][] {
	let sum = 0;
	let count = 0;
	for (let i = start; i < end; i++) if (curve[i]) [sum, count] = [sum + curve[i]!, count + 1];
	let [left, before, best, at] = [0, 0, 0, -1];
	for (let i = start; i < end; i++) {
		if (i - start >= least && end - i >= least && before && count > before) {
			const apart = Math.abs(left / before - (sum - left) / (count - before));
			// How much a cut here explains, of which the averages must be half a semitone apart.
			const gain = apart > 0.5 ? (apart * apart * before * (count - before)) / count : 0;
			if (gain > best) [best, at] = [gain, i];
		}
		if (curve[i]) [left, before] = [left + curve[i]!, before + 1];
	}
	return at < 0 ? [[start, end]] : [...steps(curve, start, at, least), ...steps(curve, at, end, least)];
}

/** Stretches of the curve that stay near one pitch. */
export function notesOf(curve: Float32Array, loudness: Float32Array, shortest = 0.08): Note[] {
	const notes: Note[] = [];
	const loudest = loudness.reduce((most, l) => Math.max(most, l), 1e-6);
	let start = -1;
	let pitches: number[] = [];
	let gap = 0;
	const close = (end: number) => {
		if (start >= 0 && (end - start) * HOP >= shortest) {
			for (const [from, to] of steps(curve, start, end, Math.ceil(shortest / HOP))) {
				let level = 0;
				for (let i = from; i < to; i++) level += loudness[i]!;
				notes.push({ from: from * HOP, to: to * HOP, pitch: median([...curve.slice(from, to)].filter(Boolean)), loudness: Math.min(1, level / (to - from) / loudest) });
			}
		}
		start = -1;
		pitches = [];
		gap = 0;
	};
	for (let i = 0; i < curve.length; i++) {
		const pitch = curve[i]!;
		const near = start >= 0 && pitch > 0 && Math.abs(pitch - median(pitches.slice(-15))) < 0.7;
		if (near) {
			pitches.push(pitch);
			gap = 0;
		} else if (start >= 0 && ++gap > 3) {
			close(i - gap + 1);
			i -= 3;
		} else if (start < 0 && pitch > 0) {
			start = i;
			pitches = [pitch];
		}
	}
	close(curve.length - gap);
	return notes;
}

// ---- the line through several sounds --------------------------------------------

const LINE_SIZE = 2048;
/** Tenths of a semitone from `LINE_LOW` up. */
const FINE = 10;
const LINE_LOW = 32;
const LINE_NOTES = 58;
const OVERTONES = [1, 2, 3, 4, 5].map((h) => ({ down: 12 * Math.log2(h), weight: 0.8 ** (h - 1) }));

/**
 * The pitch that stands out: each peak in the spectrum votes for the notes it
 * can be an overtone of, and of the likeliest ones the row with the fewest
 * leaps is taken. `curve` goes first where the spectrum agrees; in a mix it
 * often has a low note that nobody plays, in which all the others fit.
 */
export function lineThrough(samples: Float32Array, curve: Float32Array, loudness: Float32Array, a4 = 440): Float32Array {
	const fft = new Fft(LINE_SIZE);
	const window = hann(LINE_SIZE);
	const re = new Float64Array(LINE_SIZE);
	const im = new Float64Array(LINE_SIZE);
	const votes = new Float64Array(LINE_NOTES * FINE);
	// Every second hop is close enough here.
	const count = Math.ceil(curve.length / 2);
	const looks: { pitch: number; score: number }[][] = [];
	for (let f = 0; f < count; f++) {
		const i = f * 2;
		const clear = curve[i] || curve[i + 1] || 0;
		looks.push([]);
		if (loudness[i]! < 0.004) continue;
		const at = i * NOTE_RATE * HOP + WINDOW / 2 - LINE_SIZE / 2;
		for (let k = 0; k < LINE_SIZE; k++) {
			re[k] = (samples[at + k] ?? 0) * window[k]!;
			im[k] = 0;
		}
		fft.forward(re, im);
		const size = (k: number) => Math.hypot(re[k]!, im[k]!);
		const peaks: { pitch: number; weight: number }[] = [];
		const last = Math.floor((3000 * LINE_SIZE) / NOTE_RATE);
		let [a, b] = [size(4), size(5)];
		for (let k = 5; k < last; k++) {
			const c = size(k + 1);
			if (b > a && b >= c) {
				const bend = a - 2 * b + c;
				peaks.push({ pitch: pitchOf(((k + (bend < 0 ? (a - c) / (2 * bend) : 0)) * NOTE_RATE) / LINE_SIZE, a4), weight: Math.sqrt(b) });
			}
			[a, b] = [b, c];
		}
		votes.fill(0);
		let all = 0;
		for (const { pitch, weight } of peaks) {
			all += weight;
			for (const o of OVERTONES) {
				const middle = Math.round((pitch - o.down - LINE_LOW) * FINE);
				for (let d = -4; d <= 4; d++) if (votes[middle + d] !== undefined) votes[middle + d]! += weight * o.weight * (1 - Math.abs(d) / 5);
			}
		}
		const tops: { pitch: number; score: number }[] = [];
		for (let k = 1; k < votes.length - 1; k++) if (votes[k]! > votes[k - 1]! && votes[k]! >= votes[k + 1]!) tops.push({ pitch: LINE_LOW + k / FINE, score: votes[k]! });
		tops.sort((x, y) => y.score - x.score);
		const best = tops[0]?.score ?? 0;
		const row = Math.round((clear - LINE_LOW) * FINE);
		if (clear && Math.max(...votes.slice(Math.max(0, row - 3), row + 4)) >= best * 0.8) looks[f] = [{ pitch: clear, score: 1 }];
		// Noise has peaks everywhere, so none stands out.
		else if (best > all * 0.22) looks[f] = tops.slice(0, 5).map((v) => ({ pitch: v.pitch, score: v.score / best }));
	}
	const line = new Float32Array(curve.length);
	const back: number[][] = [];
	let score: number[] = [];
	const finish = (end: number) => {
		let k = score.indexOf(Math.max(...score));
		let start = end;
		while (looks[start - 1]?.length) start--;
		// A click is no note.
		const long = end - start >= 4;
		for (let f = end - 1; f >= start; f--) {
			const { pitch } = looks[f]![k]!;
			if (long) for (const i of [f * 2, f * 2 + 1]) if (i < line.length) line[i] = Math.abs(curve[i]! - pitch) < 0.5 ? curve[i]! : pitch;
			k = back[f]![k]!;
		}
	};
	for (let f = 0; f <= count; f++) {
		const now = looks[f] ?? [];
		const before = looks[f - 1] ?? [];
		if (!now.length) {
			if (before.length) finish(f);
			back.push([]);
			continue;
		}
		const from: number[] = [];
		const next = now.map((n) => {
			if (!before.length) return from.push(0), n.score;
			let [best, at] = [-Infinity, 0];
			before.forEach((b, i) => {
				const s = score[i]! - Math.min(0.6, Math.abs(b.pitch - n.pitch) * 0.08);
				if (s > best) [best, at] = [s, i];
			});
			from.push(at);
			return best + n.score;
		});
		back.push(from);
		score = next;
	}
	return line;
}

// ---- chords ---------------------------------------------------------------------

const SIZE = 4096;

/** How strongly each of the twelve notes sounds, every `CHORD_HOP` seconds. */
function chroma(samples: Float32Array, a4: number): Float32Array[] {
	const fft = new Fft(SIZE);
	const window = hann(SIZE);
	const hop = Math.round(NOTE_RATE * CHORD_HOP);
	const re = new Float64Array(SIZE);
	const im = new Float64Array(SIZE);
	const bins: { bin: number; note: number }[] = [];
	for (let bin = 1; bin < SIZE / 2; bin++) {
		const f = (bin * NOTE_RATE) / SIZE;
		if (f >= 80 && f <= 2000) bins.push({ bin, note: wrap(Math.round(pitchOf(f, a4))) });
	}
	const out: Float32Array[] = [];
	for (let at = 0; at < samples.length; at += hop) {
		for (let i = 0; i < SIZE; i++) {
			re[i] = (samples[at - SIZE / 2 + i] ?? 0) * window[i]!;
			im[i] = 0;
		}
		fft.forward(re, im);
		const v = new Float32Array(12);
		const size = (k: number) => Math.hypot(re[k]!, im[k]!);
		// Only peaks count, so that the skirts of a loud note do not count for its neighbours.
		for (const { bin, note } of bins) {
			const m = size(bin);
			if (m > size(bin - 1) && m >= size(bin + 1)) v[note]! += Math.sqrt(m);
		}
		out.push(v);
	}
	return out;
}

/** The likeliest row of chords: each has to fit the sound, and changing costs something. */
export function chordsOf(samples: Float32Array, a4 = 440): { chords: Chord[]; key?: Key } {
	const frames = chroma(samples, a4);
	const total = new Float32Array(12);
	const NONE = 24;
	const fits = frames.map((v) => {
		const length = Math.hypot(...v);
		v.forEach((x, i) => (total[i]! += x));
		// Fit of root, third and fifth against the whole; below 0.6 it is no chord.
		const fit = new Float32Array(25);
		for (let root = 0; root < 12; root++) for (const minor of [0, 1]) fit[root + minor * 12] = length < 1 ? 0 : (v[root]! * 1.1 + v[wrap(root + (minor ? 3 : 4))]! + v[wrap(root + 7)]!) / (length * Math.sqrt(3.21));
		fit[NONE] = length < 1 ? 1 : 0.6;
		return fit;
	});
	const CHANGE = 0.35;
	let score = new Float64Array(25);
	const from: Uint8Array[] = [];
	for (const fit of fits) {
		let best = 0;
		for (let c = 1; c < 25; c++) if (score[c]! > score[best]!) best = c;
		const next = new Float64Array(25);
		const back = new Uint8Array(25);
		for (let c = 0; c < 25; c++) {
			const stay = score[c]! >= score[best]! - CHANGE;
			back[c] = stay ? c : best;
			next[c] = (stay ? score[c]! : score[best]! - CHANGE) + fit[c]!;
		}
		score = next;
		from.push(back);
	}
	let at = score.indexOf(Math.max(...score));
	const path = new Array<number>(fits.length);
	for (let f = fits.length - 1; f >= 0; f--) {
		path[f] = at;
		at = from[f]![at]!;
	}
	const chords: Chord[] = [];
	const length = samples.length / NOTE_RATE;
	for (let f = 0; f < path.length; ) {
		let end = f + 1;
		while (end < path.length && path[end] === path[f]) end++;
		const c = path[f]!;
		const edge = (i: number) => Math.min(length, Math.max(0, (i - 0.5) * CHORD_HOP));
		if (c !== NONE) chords.push({ from: edge(f), to: end === path.length ? length : edge(end), root: c % 12, minor: c >= 12 });
		f = end;
	}
	return { chords, key: keyOf(total) };
}

// How much each step of a scale is used, by Krumhansl and Kessler.
const MAJOR_USE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_USE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export function keyOf(total: ArrayLike<number>): Key | undefined {
	const values = Array.from(total);
	const mean = values.reduce((a, b) => a + b, 0) / 12;
	if (!(mean > 0)) return undefined;
	let best: Key | undefined;
	let most = 0.3;
	for (const minor of [false, true]) {
		const use = minor ? MINOR_USE : MAJOR_USE;
		const useMean = use.reduce((a, b) => a + b, 0) / 12;
		for (let root = 0; root < 12; root++) {
			let [xy, xx, yy] = [0, 0, 0];
			for (let i = 0; i < 12; i++) {
				const x = values[wrap(root + i)]! - mean;
				const y = use[i]! - useMean;
				xy += x * y;
				xx += x * x;
				yy += y * y;
			}
			const fit = xy / Math.sqrt(xx * yy || 1);
			if (fit > most) [best, most] = [{ root, minor }, fit];
		}
	}
	return best;
}

export function hear(samples: Float32Array, a4 = 440): Heard {
	const { curve, loudness } = pitchCurve(samples, a4);
	return { curve, line: lineThrough(samples, curve, loudness, a4), notes: notesOf(curve, loudness), ...chordsOf(samples, a4) };
}
