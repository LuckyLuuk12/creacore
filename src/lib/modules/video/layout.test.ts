import { describe, expect, it } from 'vitest';
import { baseSize, corners, fadeAt, framed, IDENTITY, NO_EFFECTS, place, transformOf, withCrop, withScale } from './layout';
import { addAsset, addText, flatten, gainToLevel, levelToGain, levelToSpeed, MAX_GAIN, placeAsset, setSpeed, setTransform, setVolume, speedToLevel, emptyProject } from './timeline';
import { defaultText } from './text';

const frame = { width: 1920, height: 1080 };
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe('picture layout', () => {
	it('fits pictures into the frame and keeps text at its size', () => {
		expect(baseSize(frame, { width: 1000, height: 1000 })).toEqual({ width: 1080, height: 1080 });
		expect(baseSize(frame, { width: 300, height: 100 }, false)).toEqual({ width: 300, height: 100 });
		expect(baseSize(frame, { width: 0, height: 0 })).toEqual(frame);
	});

	it('places, crops and scales around the visible part', () => {
		const base = { width: 1920, height: 1080 };
		const p = place(frame, base, IDENTITY);
		expect([p.left, p.top, p.cx, p.cy]).toEqual([0, 0, 960, 540]);
		// Cropping the left half leaves the right half where it was.
		const cropped = withCrop(frame, base, IDENTITY, { left: 0.5, top: 0, right: 0, bottom: 0 });
		const c = place(frame, base, cropped);
		expect([c.cx, c.cy, c.cropWidth]).toEqual([1440, 540, 960]);
		// Scaling keeps the visible part's centre.
		const big = withScale(frame, base, cropped, 2);
		const b = place(frame, base, big);
		close(b.cx, 1440);
		expect(b.cropWidth).toBe(1920);
	});

	it('keeps a turned picture in place when cropping', () => {
		const base = { width: 1920, height: 1080 };
		const turned = { ...IDENTITY, rotation: 90 };
		const before = corners(place(frame, base, turned), turned);
		const cropped = withCrop(frame, base, turned, { left: 0, top: 0, right: 0.25, bottom: 0 });
		const after = corners(place(frame, base, cropped), cropped);
		// The uncropped (left) side of the picture stays where it was: after a 90° turn it is the top edge.
		close(after[0]!.x, before[0]!.x);
		close(after[0]!.y, before[0]!.y);
		close(after[3]!.x, before[3]!.x);
	});

	it('fits or fills the frame with the visible part', () => {
		const base = { width: 1080, height: 1080 };
		const fill = framed(frame, base, transformOf({ rotation: 30 }), true);
		const p = place(frame, base, fill);
		expect(fill.rotation).toBe(0);
		expect([p.cropWidth, p.cx, p.cy]).toEqual([1920, 960, 540]);
	});

	it('fades in and out', () => {
		const e = { ...NO_EFFECTS, fadeIn: 1, fadeOut: 2 };
		expect(fadeAt(e, 0.5, 10)).toBe(0.5);
		expect(fadeAt(e, 5, 10)).toBe(1);
		expect(fadeAt(e, 9, 10)).toBe(0.5);
	});
});

describe('volume and speed limits', () => {
	it('maps volume levels both ways up to 50000%', () => {
		expect(MAX_GAIN).toBe(500);
		for (const g of [0, 0.5, 1, 2, 50, 500]) close(levelToGain(gainToLevel(g)), g);
		expect(gainToLevel(1)).toBe(0.5);
		expect(levelToGain(1)).toBeCloseTo(500);
		const project = placeAsset(addAsset(emptyProject(), { id: 'a', path: '/a.mp3', name: 'a.mp3', kind: 'audio', duration: 10, width: 0, height: 0, hasAudio: true }), 'a', 0).project;
		expect(setVolume(project, [project.clips[0]!.id], 1000).clips[0]!.volume).toBe(500);
	});

	it('allows speeds up to 100×', () => {
		expect(levelToSpeed(speedToLevel(50))).toBe(50);
		expect(levelToSpeed(1)).toBe(100);
		const project = placeAsset(addAsset(emptyProject(), { id: 'v', path: '/v.mp4', name: 'v.mp4', kind: 'video', duration: 100, width: 1920, height: 1080, hasAudio: false }), 'v', 0).project;
		const fast = setSpeed(project, [project.clips[0]!.id], 50);
		expect(fast.clips[0]!.speed).toBe(50);
		expect(setSpeed(project, [project.clips[0]!.id], 500).clips[0]!.speed).toBe(100);
	});
});

describe('text and placed pictures in the export', () => {
	it('adds text on a free track and exports it as a drawn picture', () => {
		let project = placeAsset(addAsset(emptyProject(), { id: 'v', path: '/v.mp4', name: 'v.mp4', kind: 'video', duration: 10, width: 1280, height: 720, hasAudio: false }), 'v', 0).project;
		const first = addText(project, 0, defaultText(1080));
		project = first.project;
		// Video 2 was free; a second text at the same time gets a new track.
		const second = addText(project, 1, defaultText(1080));
		expect(second.project.tracks.filter((t) => t.kind === 'video')).toHaveLength(3);
		project = setTransform(second.project, [first.id], (t) => ({ ...t, x: 100, rotation: 45 }));
		const flat = flatten(project, (c) => (c.text ? { url: 'data:image/png;base64,AA==', width: 400, height: 120 } : undefined));
		const text = flat.clips.find((c) => c.source.startsWith('data:'))!;
		expect(text.kind).toBe('image');
		// The first video set the frame to 1280×720.
		expect(text.geometry).toMatchObject({ width: 400, height: 120, cx: 740, cy: 360, rotation: 45 });
		const video = flat.clips.find((c) => c.source === '/v.mp4')!;
		expect(video.geometry).toMatchObject({ width: 1280, height: 720, cx: 640, cy: 360 });
		// In a 1080p frame the video is scaled up to fill it.
		const hd = flatten({ ...project, width: 1920, height: 1080 }, () => undefined).clips.find((c) => c.source === '/v.mp4')!;
		expect(hd.geometry).toMatchObject({ width: 1920, height: 1080, cx: 960, cy: 540 });
		// Without the drawn text there is nothing to export for it.
		expect(flatten(project).clips.filter((c) => c.source.startsWith('data:'))).toHaveLength(0);
	});
});
