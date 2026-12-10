import { describe, expect, it } from 'vitest';
import {
	activeAt,
	isTransportStream,
	kindOf,
	addAsset,
	clipEnd,
	emptyProject,
	flatten,
	gainAt,
	move,
	parseProject,
	placeAsset,
	projectLength,
	remove,
	setSpeed,
	snap,
	split,
	trimEnd,
	trimStart,
	type Asset,
	type Clip,
	type Project
} from './timeline';

const video: Asset = { id: 'a', path: '/v.mp4', name: 'v.mp4', kind: 'video', duration: 10, width: 1280, height: 720, hasAudio: true };
const still: Asset = { id: 'i', path: '/i.png', name: 'i.png', kind: 'image', duration: 0, width: 100, height: 100, hasAudio: false };

function withVideo(): { project: Project; ids: string[] } {
	return placeAsset(addAsset(emptyProject(), video), 'a', 0);
}

describe('timeline', () => {
	it('places a video as a linked picture and sound pair and takes its frame size', () => {
		const { project, ids } = withVideo();
		expect(ids).toHaveLength(2);
		expect(project.width).toBe(1280);
		const [picture, sound] = project.clips as [Clip, Clip];
		expect(picture.trackId).toBe('v1');
		expect(sound.trackId).toBe('a1');
		expect(picture.link).toBeDefined();
		expect(picture.link).toBe(sound.link);
		expect(projectLength(project)).toBe(10);
	});

	it('puts a drop on the second track on the second tracks, adding tracks as needed', () => {
		let p = addAsset(emptyProject(), video);
		p = placeAsset(p, 'a', 2, 'v2').project;
		expect(p.clips.map((c) => c.trackId)).toEqual(['v2', 'a2']);
	});

	it('cuts linked clips in two and keeps the source positions', () => {
		const { project, ids } = withVideo();
		const cut = split(project, ids, 4);
		expect(cut.project.clips).toHaveLength(4);
		const right = cut.project.clips.filter((c) => cut.ids.includes(c.id));
		expect(right.every((c) => c.start === 4 && c.in === 4)).toBe(true);
		expect(right[0]!.link).toBe(right[1]!.link);
		expect(right[0]!.link).not.toBe(project.clips[0]!.link);
		// Cutting at an edge changes nothing.
		expect(split(project, ids, 0).ids).toEqual([]);
	});

	it('speeds clips up and keeps the source range', () => {
		const { project, ids } = withVideo();
		const fast = setSpeed(project, [ids[0]!], 2);
		expect(fast.clips.every((c) => c.speed === 2 && clipEnd(c) === 5)).toBe(true);
		expect(fast.clips[0]!.out).toBe(10);
	});

	it('trims within the source and moves linked clips together', () => {
		const { project, ids } = withVideo();
		const trimmed = trimStart(project, ids[0]!, 3);
		expect(trimmed.clips.every((c) => c.start === 3 && c.in === 3)).toBe(true);
		expect(trimEnd(trimmed, ids[0]!, 50).clips[0]!.out).toBe(10);
		expect(trimEnd(trimmed, ids[0]!, 6).clips[1]!.out).toBe(6);
		// The left edge cannot reveal source before its start.
		expect(trimStart(project, ids[0]!, -5).clips[0]!.start).toBe(0);
		const moved = move(trimmed, [ids[1]!], 2);
		expect(moved.clips.every((c) => c.start === 5)).toBe(true);
		expect(move(trimmed, [ids[0]!], -10).clips[0]!.start).toBe(0);
		expect(remove(project, [ids[1]!]).clips).toHaveLength(0);
	});

	it('lets images run as long as they are stretched', () => {
		let p = addAsset(emptyProject(), still);
		p = placeAsset(p, 'i', 0).project;
		expect(p.clips).toHaveLength(1);
		expect(trimEnd(p, p.clips[0]!.id, 60).clips[0]!.out).toBe(60);
	});

	it('interpolates volume points and keeps the curve across a cut', () => {
		const envelope = [
			{ t: 0, gain: 0 },
			{ t: 2, gain: 1 }
		];
		expect(gainAt([], 3)).toBe(1);
		expect(gainAt(envelope, 1)).toBe(0.5);
		expect(gainAt(envelope, 9)).toBe(1);
		const { project, ids } = withVideo();
		const shaped = { ...project, clips: project.clips.map((c) => ({ ...c, envelope })) };
		const cut = split(shaped, ids, 1);
		const right = cut.project.clips.find((c) => c.id === cut.ids[1]!)!;
		expect(right.envelope[0]).toEqual({ t: 0, gain: 0.5 });
		expect(gainAt(right.envelope, 1)).toBe(1);
	});

	it('snaps to clip edges and the playhead', () => {
		const { project } = withVideo();
		expect(snap(project, 9.9, 0.2, new Set())).toBe(10);
		expect(snap(project, 4.95, 0.2, new Set(), 5)).toBe(5);
		expect(snap(project, 4, 0.2, new Set())).toBe(4);
	});

	it('flattens visible clips for the export and leaves out switched-off tracks', () => {
		const { project } = withVideo();
		const flat = flatten(project);
		expect(flat.clips.map((c) => c.kind)).toEqual(['video', 'audio']);
		const muted = { ...project, tracks: project.tracks.map((t) => (t.id === 'a1' ? { ...t, off: true } : t)) };
		expect(flatten(muted).clips.map((c) => c.kind)).toEqual(['video']);
		expect(activeAt(muted, 1)).toHaveLength(1);
	});

	it('reads saved projects back', () => {
		const { project } = withVideo();
		expect(parseProject(JSON.stringify(project))).toEqual(project);
		expect(() => parseProject('{"hello":1}')).toThrow();
	});
});

describe('isTransportStream', () => {
	const packets = (size: number, offset: number, count: number) => {
		const bytes = new Uint8Array(size * count);
		for (let i = 0; i < count; i++) bytes[i * size + offset] = 0x47;
		return bytes;
	};
	it('recognises MPEG-TS and M2TS, not TypeScript', () => {
		expect(isTransportStream(packets(188, 0, 5))).toBe(true);
		expect(isTransportStream(packets(192, 4, 5))).toBe(true);
		expect(isTransportStream(new TextEncoder().encode('Greeting = "hi";\nexport const x: number = 1;\n'.repeat(40)))).toBe(false);
		expect(isTransportStream(new Uint8Array(0))).toBe(false);
		expect(kindOf('clip.ts')).toBe('video');
	});
});
