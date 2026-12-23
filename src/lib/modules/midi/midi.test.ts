import { expect, it } from 'vitest';
import { INSTRUMENTS, noteName, readMidi } from './midi';

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const track = (...bytes: number[]) => [...text('MTrk'), 0, 0, 0, bytes.length, ...bytes];
const file = (...tracks: number[][]) => Uint8Array.from([...text('MThd'), 0, 0, 0, 6, 0, 1, 0, tracks.length, 0, 100, ...tracks.flat()]);

it('reads notes with tempo, pedal and running status', () => {
	const song = readMidi(
		file(
			// One beat a second, 3/4, after 100 ticks two beats a second.
			track(0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, 0, 0xff, 0x58, 4, 3, 2, 24, 8, 100, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xff, 0x2f, 0),
			track(0, 0xff, 3, 2, ...text('Hi'), 0, 0xc1, 40, 0, 0x91, 60, 127, 100, 60, 0, 0, 0xb1, 64, 127, 0, 0x91, 62, 64, 50, 62, 0, 50, 0xb1, 64, 0, 0x82, 0x2c, 0x99, 35, 100, 10, 35, 0, 0, 0xff, 0x2f, 0)
		)
	);
	expect(song.bpm).toBe(60);
	expect(song.parts.map((p) => [p.name, p.program, p.drums, p.notes.map((n) => [n.pitch, +n.start.toFixed(3), +n.end.toFixed(3)])])).toEqual([
		['Hi', 40, false, [[60, 0, 1], [62, 1, 1.5]]],
		['Hi', 0, true, [[35, 3, 3.05]]]
	]);
	expect(song.bars.map((b) => +b.toFixed(3))).toEqual([0, 2]);
	expect(song.length).toBeCloseTo(3.05);
	expect([INSTRUMENTS.length, noteName(60), noteName(69)]).toEqual([128, 'C4', 'A4']);
});
it('survives broken files', () => {
	expect(() => readMidi(new Uint8Array(3))).toThrow('not a MIDI');
	const good = file(track(0, 0x90, 60, 100, 100, 0x80, 60, 0, 0, 0xff, 0x2f, 0));
	for (let n = 14; n < good.length; n++) expect(readMidi(good.subarray(0, n)).length).toBeGreaterThanOrEqual(0);
	expect(readMidi(file(track(0, 0x90, 60, 100))).parts[0]!.notes[0]!.end).toBeCloseTo(0.1);
});
