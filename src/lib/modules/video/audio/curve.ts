/**
 * The pitch as one line over time. Among the notes it is folded into one
 * octave, from A up to G♯, so every C is on the same row; in hertz it has its
 * real height.
 */
import type { Clip } from '../timeline';
import type { VideoModel } from '../video-model.svelte';
import { clipEnd } from '../timeline';
import { fileTime, lineTime, timeOf, xOf, type Colors } from './axis';
import { HOP, pitchOf, type Heard } from './notes';

/** Of a folded scale, the lowest edge: half a semitone below A. */
const FLOOR = 8.5;

export interface Scale {
	folded: boolean;
	/** The pitches at the bottom and the top edge. */
	low: number;
	high: number;
	top: number;
	height: number;
}

export const foldedScale = (top: number, height: number): Scale => ({ folded: true, low: FLOOR, high: FLOOR + 12, top, height });

/** A scale with room for nearly all of `pitches`, at least an octave. */
export function scaleFor(pitches: number[], top: number, height: number): Scale {
	const sorted = pitches.sort((a, b) => a - b);
	const at = (part: number) => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 62;
	const [low, high] = [at(0.01) - 1.5, at(0.99) + 1.5];
	const more = Math.max(0, 12 - (high - low)) / 2;
	return { folded: false, low: low - more, high: high + more, top, height };
}

/** How many octaves `pitch` is above the one a folded scale shows. */
const octave = (pitch: number) => Math.floor((pitch - FLOOR) / 12);
const place = (s: Scale, pitch: number) => s.top + ((s.high - pitch) / (s.high - s.low)) * s.height;
export const scaleY = (s: Scale, pitch: number) => place(s, s.folded ? pitch - octave(pitch) * 12 : pitch);

/** Round frequencies for beside the scale, as many as fit. */
export function hertzLines(s: Scale, a4: number, gap = 18): number[] {
	for (const steps of [[1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.6, 2.8, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 8, 9], [1, 1.2, 1.5, 1.8, 2, 2.2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8], [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8], [1, 1.5, 2, 3, 5, 7], [1, 2, 5]]) {
		const lines = [10, 100, 1000].flatMap((ten) => steps.map((n) => Math.round(n * ten))).filter((f) => pitchOf(f, a4) > s.low && pitchOf(f, a4) < s.high);
		if (steps.length === 3 || lines.every((f, i) => !i || scaleY(s, pitchOf(lines[i - 1]!, a4)) - scaleY(s, pitchOf(f, a4)) >= gap)) return lines;
	}
	return [];
}

export interface Point {
	x: number;
	pitch: number;
	/** One clear voice, not the loudest of several. */
	sure: boolean;
}

/** The line in view, in unbroken stretches with at most one point per pixel. */
export function lineIn(model: VideoModel, clip: Clip, heard: Heard, width: number, shift: (t: number) => number): Point[][] {
	const { line, curve } = heard;
	const out: Point[][] = [];
	let run: Point[] = [];
	let last = -Infinity;
	const add = (point: Point, index: number, gap: number) => {
		if (index - last > gap && run.length) {
			out.push(run);
			run = [];
		}
		run.push(point);
		last = index;
	};
	const begin = Math.max(0, xOf(model, clip.start));
	const end = Math.min(width, xOf(model, clipEnd(clip)));
	if (end <= begin) return [];
	const index = (x: number) => fileTime(clip, timeOf(model, x)) / HOP;
	const perPixel = clip.speed / model.scale / HOP;
	if (perPixel <= 1) {
		for (let i = Math.max(0, Math.ceil(index(begin))); i < Math.min(line.length, index(end)); i++) {
			if (line[i]) add({ x: xOf(model, lineTime(clip, i * HOP)), pitch: line[i]! + shift(i * HOP), sure: curve[i] === line[i] }, i, 4);
		}
	} else {
		for (let x = Math.floor(begin); x < end; x++) {
			const from = Math.max(0, Math.floor(index(x)));
			const to = Math.min(line.length, Math.floor(index(x + 1)));
			const some: number[] = [];
			let sure = 0;
			for (let i = from, step = Math.max(1, Math.floor((to - from) / 32)); i < to; i += step) {
				if (!line[i]) continue;
				some.push(line[i]!);
				if (curve[i] === line[i]) sure++;
			}
			// The middle one, so that a pixel shows a pitch that is really there.
			if (some.length) add({ x, pitch: some.sort((a, b) => a - b)[some.length >> 1]! + shift(((from + to) / 2) * HOP), sure: sure * 2 >= some.length }, x, 1);
		}
	}
	if (run.length) out.push(run);
	return out;
}

/** Between two pitches the short way round, as an octave makes no difference on a folded scale. */
export const near = (from: number, to: number) => {
	const by = (((to - from + 6) % 12) + 12) % 12;
	return from + by - 6;
};

export function drawLine(g: CanvasRenderingContext2D, scale: Scale, stretches: Point[][], colors: Colors): void {
	const [sure, unsure, jumps] = [new Path2D(), new Path2D(), new Path2D()];
	for (const points of stretches) {
		points.forEach((b, i) => {
			const a = points[i - 1] ?? { ...b, x: b.x - 1 };
			const to = scale.folded ? near(a.pitch, b.pitch) : b.pitch;
			const path = Math.abs(to - a.pitch) > 1.5 ? jumps : a.sure && b.sure ? sure : unsure;
			// Over the edge of a folded scale it goes on at the other side.
			const [first, last] = scale.folded ? [octave(Math.min(a.pitch, to)), octave(Math.max(a.pitch, to))] : [0, 0];
			for (let k = first; k <= last; k++) {
				path.moveTo(a.x, place(scale, a.pitch - k * 12));
				path.lineTo(b.x, place(scale, to - k * 12));
			}
		});
	}
	g.lineCap = 'round';
	const draw = (path: Path2D, width: number, part: number) => {
		g.lineWidth = width;
		g.strokeStyle = `color-mix(in oklab, ${colors.accent} ${part}%, ${colors.bg})`;
		g.stroke(path);
	};
	draw(jumps, 1, 40);
	draw(unsure, 2, 72);
	draw(sure, 2.5, 100);
	g.lineCap = 'butt';
}
