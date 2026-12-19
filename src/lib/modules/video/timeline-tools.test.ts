import { describe, expect, it } from 'vitest';
import { dominant, splitBands } from './analysis';
import { StickySnap } from './snapping';
import { addAsset, addTrack, emptyProject, flatten, placeAsset, removeTrack, setEq } from './timeline';

describe('sticky playhead snapping', () => {
	it('passes freely until it reaches the playhead, then needs extra travel to let go', () => {
		const s = new StickySnap();
		s.reset(0);
		// Approaching from the left: no pull before reaching 10.
		expect(s.apply(9.5, 10, 0.1, 2)).toBe(9.5);
		// Crossing it sticks.
		expect(s.apply(10.4, 10, 0.1, 2)).toBe(10);
		expect(s.stuck).toBe(true);
		expect(s.apply(11.9, 10, 0.1, 2)).toBe(10);
		// Far enough past lets go.
		expect(s.apply(12.5, 10, 0.1, 2)).toBe(12.5);
		// Coming back from the right sticks again when it reaches it.
		expect(s.apply(10.05, 10, 0.1, 2)).toBe(10);
		expect(s.apply(8.5, 10, 0.1, 2)).toBe(10);
		expect(s.apply(7.9, 10, 0.1, 2)).toBe(7.9);
	});
});

describe('tracks and equalizer', () => {
	const sound = () =>
		placeAsset(addAsset(emptyProject(), { id: 'a', path: '/v.mp4', name: 'v.mp4', kind: 'video', duration: 10, width: 640, height: 360, hasAudio: true }), 'a', 0).project;

	it('removes a track with its clips, keeps the last of each kind and renumbers', () => {
		let p = addTrack(addTrack(sound(), 'video'), 'video');
		const videos = p.tracks.filter((t) => t.kind === 'video');
		p = removeTrack(p, videos[0]!.id);
		expect(p.tracks.filter((t) => t.kind === 'video').map((t) => t.name)).toEqual(videos.slice(1).map((_, i) => `Video ${i + 1}`));
		// The picture went with its track; its sound stays, unlinked.
		expect(p.clips).toHaveLength(1);
		expect(p.clips[0]!.link).toBeUndefined();
		// The last audio track stays.
		for (const t of p.tracks.filter((t) => t.kind === 'audio').slice(1)) p = removeTrack(p, t.id);
		const audio = p.tracks.find((t) => t.kind === 'audio')!;
		expect(removeTrack(p, audio.id)).toBe(p);
	});

	it('sets bass, mids and treble on sound clips and exports them', () => {
		const p = sound();
		const ids = p.clips.map((c) => c.id);
		const eq = setEq(p, ids, { low: 40, high: -3 });
		const audio = eq.clips.find((c) => c.eq)!;
		expect(audio.eq).toEqual({ low: 24, mid: 0, high: -3 });
		// Pictures have no equalizer.
		expect(eq.clips.filter((c) => c.eq)).toHaveLength(1);
		expect(flatten(eq).clips.find((c) => c.kind === 'audio')?.eq).toEqual({ low: 24, mid: 0, high: -3 });
		expect(setEq(eq, ids, { low: 0, high: 0 }).clips.every((c) => !c.eq)).toBe(true);
	});
});

describe('clip visuals', () => {
	const tone = (freq: number) => Float32Array.from({ length: 8000 }, (_, i) => 0.8 * Math.sin((2 * Math.PI * freq * i) / 16000));
	const last = (b: Uint8Array) => [...b.slice(-3)];

	it('splits sound into bass, mids and treble', () => {
		const [bl, bm, bt] = last(splitBands(tone(60), 16000));
		expect(bl).toBeGreaterThan(150);
		expect(bm).toBeLessThan(60);
		expect(bt).toBeLessThan(5);
		const [, , tt] = last(splitBands(tone(6000), 16000));
		expect(tt).toBeGreaterThan(150);
		expect(splitBands(tone(1000), 16000).length).toBe(25 * 3);
	});

	it('picks the colour that stands out', () => {
		const pixels = new Uint8Array(144 * 4);
		for (let i = 0; i < 144; i++) pixels.set(i % 3 ? [120, 120, 120, 255] : [30, 200, 40, 255], i * 4);
		const [r, g, b] = dominant(pixels);
		expect(g).toBeGreaterThan(180);
		expect(r + b).toBeLessThan(100);
	});
});
