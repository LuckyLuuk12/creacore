import { describe, expect, it } from 'vitest';
import { cleanChunks, RATE, speechPieces } from './speech';

/** Seconds of tone (loudness above 0) or faint noise. */
function sound(...parts: [seconds: number, loudness: number][]): Float32Array {
	const out: number[] = [];
	let seed = 1;
	for (const [seconds, loudness] of parts)
		for (let i = 0; i < seconds * RATE; i++) {
			seed = (seed * 16807) % 2147483647;
			out.push(loudness ? Math.sin(i * 0.2) * loudness : (seed / 2147483647 - 0.5) * 0.001);
		}
	return Float32Array.from(out);
}
const seconds = (samples: Float32Array) => speechPieces(samples).map((p) => [Math.round((p.from / RATE) * 10) / 10, Math.round((p.to / RATE) * 10) / 10]);

describe('speechPieces', () => {
	it('leaves out silence', () => {
		expect(seconds(sound([5, 0]))).toEqual([]);
		expect(seconds(sound([2, 0], [3, 0.3], [6, 0], [2, 0.3], [4, 0]))).toEqual([[1.7, 5.3], [10.7, 13.3]]);
	});
	it('cuts long speech at its quietest place', () => {
		const pieces = seconds(sound([20, 0.3], [0.3, 0.02], [20, 0.3]));
		expect(pieces).toHaveLength(2);
		expect(pieces[0]![1]).toBeGreaterThanOrEqual(19.9);
		expect(pieces[0]![1]).toBeLessThanOrEqual(20.4);
		expect(pieces[1]![0]).toBe(pieces[0]![1]);
	});
	it('never makes a piece longer than the model hears, and loses nothing', () => {
		const pieces = seconds(sound([100, 0.3]));
		expect(Math.max(...pieces.map(([a, b]) => b! - a!))).toBeLessThanOrEqual(28.1);
		expect([pieces[0]![0], pieces.at(-1)![1]]).toEqual([0, 100]);
		pieces.slice(1).forEach((p, i) => expect(p[0]).toBe(pieces[i]![1]));
	});
});

it('cleans what the model returns', () => {
	expect(
		cleanChunks(
			[
				{ timestamp: [0, 2], text: ' Hello.' },
				{ timestamp: [1.5, 3], text: ' You' },
				{ timestamp: [3, 4], text: ' [Music]' },
				{ timestamp: [4, 5], text: '♪' },
				{ timestamp: [5, null], text: ' End' }
			],
			8
		)
	).toEqual([
		{ start: 0, end: 2, text: 'Hello.' },
		{ start: 2, end: 3, text: 'You' },
		{ start: 5, end: 8, text: 'End' }
	]);
	expect(cleanChunks(Array.from({ length: 9 }, (_, i) => ({ timestamp: [i, i + 1] as [number, number], text: 'so' })), 9)).toHaveLength(2);
});
