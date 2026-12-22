import { describe, expect, it } from 'vitest';
import { transformOf } from './layout';
import { keyedAt, motionPoints, pointAt, transformAt, withKey, type Key, type Moving } from './motion';
import { addAsset, addKey, clipEnd, emptyProject, flatten, holds, placeAsset, removeKeys, setAnimation, setSpeed, setTransform, shownAt, split, trimStart } from './timeline';

const frame = { width: 1000, height: 500 };
const key = (t: number, x: number, ease: Key['ease'] = 'linear'): Key => ({ t, x, y: 0, scale: 1, rotation: 0, opacity: 1, ease });

describe('movement', () => {
	it('goes between keys as each one says and stays outside them', () => {
		const c: Moving = { keys: [key(1, 0), key(2, 100, 'hold'), key(3, 200, 'smooth'), key(4, 300)] };
		expect([0, 1, 1.25, 2.9, 3, 3.5, 9].map((t) => Math.round(keyedAt(c, t).x))).toEqual([0, 0, 25, 100, 200, 250, 300]);
		expect(keyedAt(c, 3.25).x).toBeLessThan(225);
	});

	it('replaces a key at the same moment', () => {
		const keys = withKey([key(1, 0), key(2, 5)], 1.01, { ...transformOf(undefined), x: 9 });
		expect(keys.map((k) => [k.t, k.x, k.ease])).toEqual([[1, 9, 'linear'], [2, 5, 'linear']]);
	});

	it('gives the exports the movement of the preview', () => {
		const c: Moving = { transform: { scale: 0.5 }, keys: [key(1, 0, 'smooth'), { ...key(3, 400), scale: 2, rotation: 90, opacity: 0.5 }], enter: { kind: 'slideUp', seconds: 0.5 }, leave: { kind: 'zoom', seconds: 1 } };
		const { points, biggest } = motionPoints(c, 6, frame, { width: 200, height: 100 })!;
		for (let t = 0; t <= 6; t += 0.07) {
			const want = transformAt(c, t, 6, frame);
			const got = pointAt(points, t);
			expect(Math.abs(got.cx - (500 + want.x))).toBeLessThan(6);
			expect(Math.abs(got.cy - (250 + want.y))).toBeLessThan(6);
			expect(Math.abs(got.scale * biggest - want.scale)).toBeLessThan(0.05);
			expect(Math.abs(got.opacity - want.opacity)).toBeLessThan(0.05);
		}
		expect(motionPoints({}, 6, frame, frame)).toBeUndefined();
	});
});

describe('moving clips on the timeline', () => {
	const start = () => {
		let p = addAsset(emptyProject(), { id: 'a', path: '/a.mp4', name: 'a.mp4', kind: 'video', duration: 10, width: 640, height: 360, hasAudio: false });
		p = placeAsset(p, 'a', 0).project;
		return { p, id: p.clips[0]!.id };
	};

	it('changes a moving picture at the playhead only', () => {
		const { p, id } = start();
		let q = addKey(p, [id], 1);
		q = setTransform(q, [id], (t) => ({ ...t, x: 80 }), 3);
		expect(q.clips[0]!.keys!.map((k) => [k.t, k.x])).toEqual([[1, 0], [3, 80]]);
		// A crop applies to the whole clip and moves every key with it.
		q = setTransform(q, [id], (t) => ({ ...t, x: t.x + 5, crop: { left: 0.1, top: 0, right: 0, bottom: 0 } }), 2);
		expect(q.clips[0]!.keys!.map((k) => [k.t, k.x])).toEqual([[1, 5], [3, 85]]);
		q = removeKeys(q, [id], () => true);
		expect(q.clips[0]!.keys).toBeUndefined();
		expect(q.clips[0]!.transform!.x).toBe(85);
	});

	it('keeps the movement through cuts, trims and speed', () => {
		const { p, id } = start();
		const q = { ...p, clips: p.clips.map((c) => ({ ...c, keys: [key(2, 0, 'linear'), key(6, 400)], enter: { kind: 'fade' as const, seconds: 1 }, leave: { kind: 'fade' as const, seconds: 1 } })) };
		const [a, b] = split(q, [id], 4).project.clips;
		expect(keyedAt(a!, 4).x).toBeCloseTo(200);
		expect(keyedAt(b!, 0).x).toBeCloseTo(200);
		expect(keyedAt(b!, 1).x).toBeCloseTo(300);
		expect([a!.enter?.kind, a!.leave, b!.enter, b!.leave?.kind]).toEqual(['fade', undefined, undefined, 'fade']);
		expect(keyedAt(trimStart(q, id, 1).clips[0]!, 3).x).toBeCloseTo(200);
		expect(keyedAt(setSpeed(q, [id], 2).clips[0]!, 2).x).toBeCloseTo(200);
	});

	it('keeps the clip before under one that comes in', () => {
		const { p, id } = start();
		let q = split(p, [id], 4).project;
		const [a, b] = q.clips;
		expect(clipEnd(a!)).toBe(4);
		q = setAnimation(q, [b!.id], 'enter', { kind: 'slideLeft', seconds: 1 });
		expect(holds(q).get(a!.id)).toBe(1);
		// The one coming in is on top.
		expect(shownAt(q, 4.5).map((c) => c.id)).toEqual([b!.id, a!.id]);
		expect(shownAt(q, 5.5).map((c) => c.id)).toEqual([b!.id]);
		const flat = flatten(q).clips;
		expect(flat.map((c) => [c.start, c.hold])).toEqual([[0, 1], [4, undefined]]);
		expect(flat[1]!.geometry!.motion!.length).toBeGreaterThan(3);
	});
});
