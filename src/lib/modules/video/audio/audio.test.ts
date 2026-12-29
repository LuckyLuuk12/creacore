import { describe, expect, it } from 'vitest';
import { chordName, chordsOf, hear, keyOf, nearestInKey, NOTE_RATE, noteName, pitchCurve } from './notes';
import { foldedScale, hertzLines, near, scaleFor, scaleY } from './curve';
import { shiftPitch, withShift } from './tune';
import { loudness, spectrum, SPECTRUM_HIGH, SPECTRUM_LOW, SPECTRUM_ROWS } from './work';

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
/** Notes with a few overtones, as an instrument has. */
function play(parts: { pitches: number[]; seconds: number }[], rate = NOTE_RATE): Float32Array {
	const out: number[] = [];
	for (const { pitches, seconds } of parts) {
		const n = Math.round(seconds * rate);
		for (let i = 0; i < n; i++) {
			let v = 0;
			for (const p of pitches) for (let h = 1; h <= 4; h++) v += Math.sin((2 * Math.PI * hz(p) * h * i) / rate) / h ** 1.5;
			out.push((v / pitches.length) * 0.3 * Math.min(1, i / 200, (n - i) / 200));
		}
	}
	return Float32Array.from(out);
}

describe('hearing notes', () => {
	it('finds each note, its place and how far it is off', () => {
		const { notes } = hear(play([{ pitches: [60], seconds: 0.6 }, { pitches: [], seconds: 0.2 }, { pitches: [64.3], seconds: 0.6 }, { pitches: [45], seconds: 0.6 }]));
		expect(notes.map((n) => Math.round(n.pitch * 10) / 10)).toEqual([60, 64.3, 45]);
		expect(notes[1]!.from).toBeCloseTo(0.8, 1);
		expect(notes[1]!.to).toBeCloseTo(1.4, 1);
	});

	it('parts notes that follow each other closely, but not a wavering one', () => {
		expect(hear(play([{ pitches: [72], seconds: 1 }, { pitches: [71.35], seconds: 1 }])).notes.map((n) => Math.round(n.pitch * 10) / 10)).toEqual([72, 71.4]);
		let phase = 0;
		const wavering = Float32Array.from({ length: NOTE_RATE * 2 }, (_, i) => Math.sin((phase += (2 * Math.PI * hz(65 + 0.4 * Math.sin((2 * Math.PI * 5.5 * i) / NOTE_RATE))) / NOTE_RATE)) * 0.4);
		const { notes } = hear(wavering);
		expect(notes).toHaveLength(1);
		expect(notes[0]!.pitch).toBeCloseTo(65, 0);
	});

	it('finds chords and the key', () => {
		const song = play([
			{ pitches: [48, 52, 55, 60], seconds: 1.5 },
			{ pitches: [52, 55, 59, 64], seconds: 1.5 },
			{ pitches: [50, 54, 57, 62], seconds: 1.5 },
			{ pitches: [43, 55, 59, 62], seconds: 1.5 }
		]);
		const { chords, key } = chordsOf(song);
		expect(chords.map((c) => chordName(c))).toEqual(['C', 'Em', 'D', 'G']);
		expect(chords[1]!.from).toBeCloseTo(1.5, 0);
		expect(key).toEqual({ root: 7, minor: false });
	});

	it('hears nothing in silence', () => {
		expect(hear(new Float32Array(NOTE_RATE))).toMatchObject({ notes: [], chords: [], key: undefined });
		expect(keyOf(new Float32Array(12))).toBeUndefined();
	});

	it('has a line where several notes sound, through the one that stands out', () => {
		const voice = play([{ pitches: [69], seconds: 1 }, { pitches: [72], seconds: 1 }]);
		const below = play([{ pitches: [45.3, 52.6, 56.2], seconds: 2 }]);
		const { curve, line } = hear(voice.map((v, i) => v + below[i]! * 0.7));
		expect(curve.filter((p, i) => p && p === line[i]).length).toBeLessThan(line.length / 2);
		const right = (from: number, to: number, pitch: number) => line.slice(from, to).filter((p) => Math.abs(near(pitch, p) - pitch) < 0.4).length / (to - from);
		expect(right(20, 80, 69)).toBeGreaterThan(0.9);
		expect(right(120, 180, 72)).toBeGreaterThan(0.9);
	});

	it('has no line through noise', () => {
		let seed = 1;
		const noise = Float32Array.from({ length: NOTE_RATE * 2 }, () => (((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1) * 0.3);
		const { line } = hear(noise);
		expect(line.filter(Boolean).length / line.length).toBeLessThan(0.1);
	});

	it('names notes and stays in the key', () => {
		expect([noteName(60), noteName(69), noteName(61, 'flats')]).toEqual(['C4', 'A4', 'D♭4']);
		expect(chordName({ root: 4, minor: true }, 'sharps', 3)).toBe('Gm');
		expect(nearestInKey(61.2, { root: 0, minor: false })).toBe(62);
		expect(nearestInKey(60.9)).toBe(61);
	});
});

describe('other views', () => {
	it('has a tone in the right row of the spectrum', () => {
		const tone = Float32Array.from({ length: NOTE_RATE }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / NOTE_RATE));
		const data = spectrum(tone);
		const row = Math.floor((Math.log(440 / SPECTRUM_LOW) / Math.log(SPECTRUM_HIGH / SPECTRUM_LOW)) * SPECTRUM_ROWS);
		const frame = [...data.slice(30 * SPECTRUM_ROWS, 31 * SPECTRUM_ROWS)];
		expect(Math.max(...frame)).toBeGreaterThan(248);
		expect(Math.abs((frame.indexOf(Math.max(...frame)) + frame.lastIndexOf(Math.max(...frame))) / 2 - row)).toBeLessThanOrEqual(1);
	});

	it('measures loudness as the standard does', () => {
		// A 997 Hz tone at full scale in one channel is -3.01 LUFS.
		const tone = Float32Array.from({ length: 48000 * 5 }, (_, i) => Math.sin((2 * Math.PI * 997 * i) / 48000));
		expect(loudness([tone], 48000).whole).toBeCloseTo(-3.01, 1);
		expect(loudness([tone, tone], 48000).whole).toBeCloseTo(0, 1);
		expect(loudness([tone], 48000).peak).toBeCloseTo(0, 1);
		expect(loudness([new Float32Array(48000)], 48000).whole).toBe(-Infinity);
	});
});

describe('the curve', () => {
	it('has every octave on the same rows, A lowest', () => {
		const s = foldedScale(0, 120);
		expect([57, 69, 81].map((p) => scaleY(s, p))).toEqual([115, 115, 115]);
		expect(scaleY(s, 60)).toBe(85);
		expect(scaleY(s, 68)).toBe(5);
		expect(near(68, 69)).toBe(69);
		expect(near(68, 57)).toBe(69);
		expect(near(60, 72)).toBe(60);
	});

	it('has round frequencies beside the real pitch', () => {
		const s = scaleFor([57, 60, 69], 0, 200);
		expect(s.high - s.low).toBeCloseTo(15);
		const lines = hertzLines(s, 440);
		expect(lines).toContain(300);
		expect(lines.length).toBeGreaterThan(3);
		expect(scaleFor([], 0, 100).low).toBeLessThan(62);
	});
});

describe('tuning', () => {
	it('replaces what a new stretch covers and joins equal neighbours', () => {
		const one = withShift([], 1, 3, 100);
		expect(withShift(one, 2, 4, -50)).toEqual([{ from: 1, to: 2, cents: 100 }, { from: 2, to: 4, cents: -50 }]);
		expect(withShift(one, 1.5, 2, 0)).toEqual([{ from: 1, to: 1.5, cents: 100 }, { from: 2, to: 3, cents: 100 }]);
		expect(withShift(one, 3, 4, 100)).toEqual([{ from: 1, to: 4, cents: 100 }]);
		expect(withShift(one, 0, 9, 0)).toEqual([]);
	});

	it.each([-700, -130, 35, 200, 1200])('moves a note by %i cents and keeps its loudness', (cents) => {
		const input = play([{ pitches: [62], seconds: 2 }]);
		const [output] = shiftPitch([input], NOTE_RATE, [{ from: 0.5, to: 1.5, cents }]);
		const { curve, loudness } = pitchCurve(output!);
		const middle = [...curve.slice(70, 130)].sort((a, b) => a - b)[30]!;
		expect(Math.abs(middle - 62 - cents / 100)).toBeLessThan(0.06);
		const before = pitchCurve(input).loudness[100]!;
		for (let i = 75; i < 125; i++) expect(Math.abs(loudness[i]! / before - 1), `loudness at ${i}`).toBeLessThan(0.25);
		// Outside the stretch nothing changed.
		expect(output!.slice(0, 7000)).toEqual(input.slice(0, 7000));
	});

	it('moves whole chords', () => {
		const [output] = shiftPitch([play([{ pitches: [52, 55, 59], seconds: 2 }])], NOTE_RATE, [{ from: 0, to: 2, cents: 300 }]);
		expect(chordsOf(output!).chords.map((c) => chordName(c))).toEqual(['Gm']);
	});
});
