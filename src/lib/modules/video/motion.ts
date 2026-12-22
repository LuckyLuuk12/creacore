/**
 * Movement of pictures: keyframes, and the way a clip comes in and goes out.
 * Pure functions. The preview asks for every moment; the exports get the
 * same movement as points with straight lines in between (`motionPoints`).
 */

import { place, transformOf, type Size, type Transform } from './layout';

export type Ease = 'smooth' | 'linear' | 'hold';
export const EASES: { id: Ease; label: string }[] = [
	{ id: 'smooth', label: 'Smooth' },
	{ id: 'linear', label: 'Even' },
	{ id: 'hold', label: 'Jump' }
];

/** Place and look of a picture at one moment. `ease` is how it goes to the next one. */
export interface Key {
	/** Seconds from the clip's start on the timeline. */
	t: number;
	x: number;
	y: number;
	scale: number;
	rotation: number;
	opacity: number;
	ease: Ease;
}

export type AnimationKind = 'fade' | 'rise' | 'slideLeft' | 'slideRight' | 'slideUp' | 'slideDown' | 'zoom' | 'spin';
export const ANIMATIONS: { id: AnimationKind; label: string }[] = [
	{ id: 'fade', label: 'Fade' },
	{ id: 'rise', label: 'Rise' },
	{ id: 'slideLeft', label: 'Slide to the left' },
	{ id: 'slideRight', label: 'Slide to the right' },
	{ id: 'slideUp', label: 'Slide up' },
	{ id: 'slideDown', label: 'Slide down' },
	{ id: 'zoom', label: 'Zoom' },
	{ id: 'spin', label: 'Zoom and turn' }
];
export interface Animation {
	kind: AnimationKind;
	seconds: number;
}

export interface Moving {
	transform?: Partial<Transform>;
	keys?: Key[];
	enter?: Animation;
	leave?: Animation;
}

/** Two keys closer than this are one. */
export const KEY_GAP = 0.02;

const smooth = (p: number) => p * p * (3 - 2 * p);
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** The transform `t` seconds into the clip by its keyframes, without coming in and going out. */
export function keyedAt(c: Moving, t: number): Transform {
	const base = transformOf(c.transform);
	const keys = c.keys;
	if (!keys?.length) return base;
	const next = keys.findIndex((k) => k.t > t);
	const a = keys[next < 0 ? keys.length - 1 : Math.max(0, next - 1)]!;
	const b = next > 0 ? keys[next]! : a;
	const raw = b === a ? 0 : clamp01((t - a.t) / Math.max(1e-6, b.t - a.t));
	const p = a.ease === 'hold' ? 0 : a.ease === 'smooth' ? smooth(raw) : raw;
	const mix = (key: 'x' | 'y' | 'scale' | 'rotation' | 'opacity') => a[key] + (b[key] - a[key]) * p;
	return { ...base, x: mix('x'), y: mix('y'), scale: mix('scale'), rotation: mix('rotation'), opacity: mix('opacity') };
}

/** `p` is 0 where the picture is gone and 1 where it is in place. */
function animate(t: Transform, kind: AnimationKind, p: number, frame: Size, leaving: boolean): Transform {
	const e = 1 - (1 - clamp01(p)) ** 3;
	const away = 1 - e;
	// Going out continues in the direction of coming in.
	const side = leaving ? -1 : 1;
	switch (kind) {
		case 'fade':
			return { ...t, opacity: t.opacity * clamp01(p) };
		case 'rise':
			return { ...t, opacity: t.opacity * clamp01(p), y: t.y + side * away * frame.height * 0.08 };
		case 'slideLeft':
			return { ...t, x: t.x + side * away * frame.width };
		case 'slideRight':
			return { ...t, x: t.x - side * away * frame.width };
		case 'slideUp':
			return { ...t, y: t.y + side * away * frame.height };
		case 'slideDown':
			return { ...t, y: t.y - side * away * frame.height };
		case 'zoom':
		case 'spin':
			return { ...t, opacity: t.opacity * clamp01(p * 2), scale: t.scale * Math.max(0.01, e), rotation: t.rotation - (kind === 'spin' ? side * away * 180 : 0) };
	}
}

/** The transform `t` seconds into a clip of `length` seconds, with everything that moves it. */
export function transformAt(c: Moving, t: number, length: number, frame: Size): Transform {
	let out = keyedAt(c, t);
	if (c.enter && t < c.enter.seconds) out = animate(out, c.enter.kind, t / Math.min(length, c.enter.seconds), frame, false);
	if (c.leave && t > length - c.leave.seconds) out = animate(out, c.leave.kind, (length - t) / Math.min(length, c.leave.seconds), frame, true);
	return out;
}

/** Writes `value` as the keyframe at `t`, replacing one that is there. */
export function withKey(keys: Key[] | undefined, t: number, value: Transform, ease?: Ease): Key[] {
	const old = keys?.find((k) => Math.abs(k.t - t) < KEY_GAP);
	const before = keys?.findLast((k) => k.t < t);
	const { x, y, scale, rotation, opacity } = value;
	const key: Key = { t: old?.t ?? t, x, y, scale, rotation, opacity, ease: ease ?? old?.ease ?? before?.ease ?? 'smooth' };
	return [...(keys ?? []).filter((k) => k !== old), key].sort((a, b) => a.t - b.t);
}

/** Keys on one side of a cut, with one at the cut so the movement stays as it was. */
export function splitKeys(c: Moving, offset: number, side: 'left' | 'right'): Key[] | undefined {
	if (!c.keys?.length) return c.keys;
	const all = withKey(c.keys, offset, keyedAt(c, offset));
	const at = all.find((k) => Math.abs(k.t - offset) < KEY_GAP)!;
	return side === 'left' ? all.filter((k) => k.t <= at.t) : all.filter((k) => k.t >= at.t).map((k) => ({ ...k, t: Math.max(0, k.t - offset) }));
}

/** One point of a movement for the exports; in between it goes in straight lines. */
export interface MotionPoint {
	t: number;
	cx: number;
	cy: number;
	/** Size compared with the largest size in the movement. */
	scale: number;
	rotation: number;
	opacity: number;
}

const STEPS = 10;

/** The movement of a clip, or nothing when it stays as it is. `biggest` is the scale the points are compared with. */
export function motionPoints(c: Moving, length: number, frame: Size, base: Size): { points: MotionPoint[]; biggest: number } | undefined {
	if (!c.keys?.length && !c.enter && !c.leave) return undefined;
	const times = new Set([0, length]);
	const span = (from: number, to: number, steps: number) => {
		for (let i = 0; i <= steps; i++) times.add(from + ((to - from) * i) / steps);
	};
	(c.keys ?? []).forEach((k, i, all) => {
		const next = all[i + 1];
		if (!next || k.ease === 'linear') times.add(k.t);
		else if (k.ease === 'smooth') span(k.t, next.t, k.x === next.x && k.y === next.y && k.scale === next.scale && k.rotation === next.rotation && k.opacity === next.opacity ? 1 : STEPS);
		else times.add(k.t).add(Math.max(k.t, next.t - 0.001));
	});
	if (c.enter) span(0, Math.min(length, c.enter.seconds), STEPS);
	if (c.leave) span(length - Math.min(length, c.leave.seconds), length, STEPS);
	const list = [...times].filter((t) => t >= 0 && t <= length).sort((a, b) => a - b);
	const transforms = list.map((t) => transformAt(c, t, length, frame));
	const biggest = Math.max(...transforms.map((t) => t.scale));
	const points = transforms.map((t, i) => {
		const at = place(frame, base, t);
		return { t: list[i]!, cx: at.cx, cy: at.cy, scale: t.scale / biggest, rotation: t.rotation, opacity: t.opacity };
	});
	return { points: simplify(points), biggest };
}

const FIELDS = ['cx', 'cy', 'scale', 'rotation', 'opacity'] as const;

/** Leaves out points that lie on the line between their neighbours. */
function simplify(points: MotionPoint[]): MotionPoint[] {
	const out: MotionPoint[] = [];
	points.forEach((p, i) => {
		const a = out.at(-1);
		const b = points[i + 1];
		if (a && b) {
			const f = (p.t - a.t) / Math.max(1e-9, b.t - a.t);
			if (FIELDS.every((k) => Math.abs(a[k] + (b[k] - a[k]) * f - p[k]) < (k === 'scale' || k === 'opacity' ? 1e-4 : 0.01))) return;
		}
		out.push(p);
	});
	return out;
}

/** The movement at `t`, for the export in the browser. */
export function pointAt(points: MotionPoint[], t: number): MotionPoint {
	const next = points.findIndex((p) => p.t > t);
	if (next <= 0) return points[next < 0 ? points.length - 1 : 0]!;
	const a = points[next - 1]!;
	const b = points[next]!;
	const f = (t - a.t) / Math.max(1e-9, b.t - a.t);
	const out = { ...a, t };
	for (const k of FIELDS) out[k] = a[k] + (b[k] - a[k]) * f;
	return out;
}
