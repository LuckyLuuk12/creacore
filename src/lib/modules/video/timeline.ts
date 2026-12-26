/**
 * The video editor's timeline as plain data and pure functions: every edit
 * returns a new project, which keeps undo simple (one snapshot per step) and
 * makes the rules testable without a UI.
 *
 * Times are in seconds. A clip shows `in` to `out` of its asset's source,
 * starting at `start` on the timeline and lasting `(out - in) / speed`.
 * Video files with sound get a linked pair: the picture on a video track and
 * the sound on an audio track, moved, cut and deleted together.
 */

import { keyVector, toneMatrix } from '#lib/core/color/tone.ts';
import { baseSize, effectsOf, place, transformOf, type Effects, type Transform } from './layout';
import type { Captions } from './captions';
import type { TextStyle } from './text';
import { shiftAt, withShift, type Shift } from './audio/tune';
import { keyedAt, motionPoints, splitKeys, withKey, type Animation, type Key, type MotionPoint } from './motion';

export type AssetKind = 'video' | 'audio' | 'image';
export type TrackKind = 'video' | 'audio';

export interface Asset {
	id: string;
	path: string;
	name: string;
	kind: AssetKind;
	/** Seconds; 0 for images, which last as long as their clip. */
	duration: number;
	width: number;
	height: number;
	hasAudio: boolean;
	/** Where the file is seen from the project file, to find it back when the folder was moved. */
	near?: string;
}

export interface VolumePoint {
	/** Seconds from the clip's start on the timeline. */
	t: number;
	/** 1 is unchanged, 0 silent, 2 twice as loud. */
	gain: number;
}

export interface Clip {
	id: string;
	assetId: string;
	trackId: string;
	start: number;
	in: number;
	out: number;
	speed: number;
	/** Multiplies the whole clip; volume points shape it over time. */
	volume: number;
	envelope: VolumePoint[];
	/** Clips sharing a link id (a video's picture and sound) are edited together. */
	link?: string;
	/** Pictures: place, size, crop and turn in the frame (`layout.ts`). */
	transform?: Partial<Transform>;
	/** Pictures: colour, blur and fades. */
	effects?: Partial<Effects>;
	/** A text clip: no file, the text is drawn (`text.ts`). Its `assetId` is empty. */
	text?: TextStyle;
	/** Sound: bass, mids and treble in decibels (0 unchanged). */
	eq?: Partial<Equalizer>;
	/** Sound: less background noise, and the same loudness throughout. */
	cleanup?: Cleanup;
	/** Sound: stretches moved to another pitch, in seconds of the file. */
	tune?: Shift[];
	/** Pictures: place, size, turn and opacity over time (`motion.ts`), sorted by time. */
	keys?: Key[];
	/** Pictures: how the clip comes in. Right after another clip this is the transition between them. */
	enter?: Animation;
	leave?: Animation;
}

export interface Cleanup {
	denoise?: boolean;
	even?: boolean;
}

/** Bass below 250 Hz, mids, treble above 4 kHz; in decibels. */
export interface Equalizer {
	low: number;
	mid: number;
	high: number;
}

export type Band = keyof Equalizer;
export const BANDS: { key: Band; label: string; short: string; color: string }[] = [
	{ key: 'low', label: 'Bass', short: 'B', color: '#ff7a45' },
	{ key: 'mid', label: 'Mids', short: 'M', color: '#52c41a' },
	{ key: 'high', label: 'Treble', short: 'T', color: '#40a9ff' }
];
export const EQ_MIN = -24;
export const EQ_MAX = 24;
export const NO_EQ: Equalizer = { low: 0, mid: 0, high: 0 };
export const eqOf = (c: Clip): Equalizer => ({ ...NO_EQ, ...c.eq });
export const dbToGain = (db: number) => 10 ** (db / 20);

export interface Track {
	id: string;
	kind: TrackKind;
	name: string;
	/** Hidden video tracks and muted audio tracks are left out of the preview and the export. */
	off: boolean;
}

export interface Project {
	version: 1;
	width: number;
	height: number;
	fps: number;
	/** Video tracks first, bottom to top; then audio tracks. */
	tracks: Track[];
	assets: Asset[];
	clips: Clip[];
	/** Spoken text, shown over everything (`captions.ts`). */
	captions?: Captions;
}

export const PROJECT_EXTENSION = 'ccvideo';
export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'wmv', 'flv', 'mpeg', 'mpg', 'm2ts', '3gp'];
/**
 * Video extensions that code uses too: `.ts` and `.mts` are TypeScript as
 * well as MPEG transport streams (`.mts` from camcorders). These open as
 * video only when the content is a transport stream (`isTransportStream`).
 */
export const SHARED_VIDEO_EXTENSIONS = ['ts', 'mts'];

/**
 * Whether the start of a file is an MPEG transport stream: packets of 188
 * bytes (192 in M2TS, with a 4-byte time code first) that each begin with
 * the sync byte 0x47. A few packets in a row are checked, so a text file
 * that happens to start with "G" is not taken for one.
 */
export function isTransportStream(bytes: Uint8Array): boolean {
	const SYNC = 0x47;
	for (const [size, offset] of [
		[188, 0],
		[192, 4]
	] as const) {
		const packets = Math.min(5, Math.floor((bytes.length - offset) / size));
		if (packets < 2) continue;
		let ok = true;
		for (let i = 0; i < packets && ok; i++) ok = bytes[offset + i * size] === SYNC;
		if (ok) return true;
	}
	return false;
}
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'wma'];
export const STILL_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'];
/** Length of an image placed on the timeline. */
export const IMAGE_SECONDS = 5;
export const MIN_CLIP = 0.05;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8, 16, 50, 100];
export const MIN_SPEED = 0.05;
export const MAX_SPEED = 100;
/** 50000%. */
export const MAX_GAIN = 500;

/**
 * Volume as a position from 0 to 1, for sliders and the line on sound
 * clips: the lower half is 0 to 100%, the upper half grows evenly in
 * decibels up to the maximum, so small and huge boosts are both easy.
 */
export function gainToLevel(gain: number): number {
	if (gain <= 1) return Math.max(0, gain) / 2;
	return 0.5 + (0.5 * Math.log(Math.min(gain, MAX_GAIN))) / Math.log(MAX_GAIN);
}

export function levelToGain(level: number): number {
	const l = Math.min(1, Math.max(0, level));
	if (l <= 0.5) return l * 2;
	return Math.exp(((l - 0.5) / 0.5) * Math.log(MAX_GAIN));
}

/** Speed as a position from 0 to 1, evenly in ratios (1× in the middle of 0.05× to 20×, then up to 100×). */
export function speedToLevel(speed: number): number {
	const s = Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
	return Math.log(s / MIN_SPEED) / Math.log(MAX_SPEED / MIN_SPEED);
}

export function levelToSpeed(level: number): number {
	const s = MIN_SPEED * Math.exp(Math.min(1, Math.max(0, level)) * Math.log(MAX_SPEED / MIN_SPEED));
	// Round to a readable value.
	return s >= 10 ? Math.round(s) : s >= 1 ? Math.round(s * 20) / 20 : Math.round(s * 100) / 100;
}

export function kindOf(path: string): AssetKind | undefined {
	const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
	if (VIDEO_EXTENSIONS.includes(ext) || SHARED_VIDEO_EXTENSIONS.includes(ext)) return 'video';
	if (AUDIO_EXTENSIONS.includes(ext)) return 'audio';
	if (STILL_EXTENSIONS.includes(ext)) return 'image';
	return undefined;
}

let counter = 0;
export function newId(prefix: string): string {
	counter++;
	return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** An edit of sound alone: it has no video tracks. Adding a picture makes it a video edit. */
export const isSoundEdit = (p: Project) => !p.tracks.some((t) => t.kind === 'video');

export function emptySoundEdit(): Project {
	return { ...emptyProject(), tracks: [{ id: 'a1', kind: 'audio', name: 'Audio 1', off: false }] };
}

export function emptyProject(): Project {
	return {
		version: 1,
		width: 1920,
		height: 1080,
		fps: 30,
		tracks: [
			{ id: 'v1', kind: 'video', name: 'Video 1', off: false },
			{ id: 'v2', kind: 'video', name: 'Video 2', off: false },
			{ id: 'a1', kind: 'audio', name: 'Audio 1', off: false },
			{ id: 'a2', kind: 'audio', name: 'Audio 2', off: false }
		],
		assets: [],
		clips: []
	};
}

export const clipLength = (c: Clip) => (c.out - c.in) / c.speed;
export const clipEnd = (c: Clip) => c.start + clipLength(c);
export const projectLength = (p: Project) => p.clips.reduce((end, c) => Math.max(end, clipEnd(c)), 0);
export const assetOf = (p: Project, c: Clip) => p.assets.find((a) => a.id === c.assetId);
export const trackOf = (p: Project, c: Clip) => p.tracks.find((t) => t.id === c.trackId);
/** Pictures (video, image and text clips) as opposed to sound. */
export const isPicture = (p: Project, c: Clip) => trackOf(p, c)?.kind === 'video';

/** What the timeline calls a clip: its file's name, or its text. */
export function clipName(p: Project, c: Clip): string {
	if (c.text) return c.text.content.split('\n')[0]?.trim() || 'Text';
	return assetOf(p, c)?.name ?? 'Missing file';
}

/** Puts a text clip at `start` on the top video track, or on a new one when that is taken. */
export function addText(p: Project, start: number, text: TextStyle): { project: Project; id: string } {
	const length = IMAGE_SECONDS;
	let project = p;
	const videos = project.tracks.filter((t) => t.kind === 'video');
	let track = videos[videos.length - 1];
	const taken = (id: string) => project.clips.some((c) => c.trackId === id && c.start < start + length && clipEnd(c) > start);
	if (!track || taken(track.id)) {
		project = addTrack(project, 'video');
		const all = project.tracks.filter((t) => t.kind === 'video');
		track = all[all.length - 1]!;
	}
	const clip: Clip = { id: newId('c'), assetId: '', trackId: track.id, start: Math.max(0, start), in: 0, out: length, speed: 1, volume: 1, envelope: [], text };
	return { project: { ...project, clips: [...project.clips, clip] }, id: clip.id };
}

/** Changes the transform of the picture clips among `ids` (`change` gets each one's current transform). */
export function setTransform(p: Project, ids: Iterable<string>, change: (t: Transform, c: Clip) => Transform, time?: number): Project {
	const targets = new Set(ids);
	return {
		...p,
		clips: p.clips.map((c) => {
			if (!targets.has(c.id) || !isPicture(p, c)) return c;
			if (!c.keys?.length) return { ...c, transform: change(transformOf(c.transform), c) };
			// A picture that moves changes at the playhead only.
			const t = Math.min(clipLength(c), Math.max(0, (time ?? c.start) - c.start));
			const now = keyedAt(c, t);
			const next = change(now, c);
			// A crop is the same for the whole clip, and comes with a shift that keeps the picture in place.
			if (JSON.stringify(next.crop) !== JSON.stringify(now.crop)) {
				const [dx, dy] = [next.x - now.x, next.y - now.y];
				return { ...c, transform: { ...transformOf(c.transform), crop: next.crop }, keys: c.keys.map((k) => ({ ...k, x: k.x + dx, y: k.y + dy })) };
			}
			return { ...c, transform: next, keys: withKey(c.keys, t, next) };
		})
	};
}

/** Adds a keyframe at `time` (or the first one), or changes how it goes on from there. */
export function addKey(p: Project, ids: Iterable<string>, time: number, ease?: Key['ease']): Project {
	const targets = new Set(ids);
	return {
		...p,
		clips: p.clips.map((c) => {
			if (!targets.has(c.id) || !isPicture(p, c)) return c;
			const t = Math.min(clipLength(c), Math.max(0, time - c.start));
			return { ...c, keys: withKey(c.keys, t, keyedAt(c, t), ease) };
		})
	};
}

/** Removes keyframes; without any left the picture stays as the last one had it. */
export function removeKeys(p: Project, ids: Iterable<string>, which: (k: Key, c: Clip) => boolean): Project {
	const targets = new Set(ids);
	return {
		...p,
		clips: p.clips.map((c) => {
			if (!targets.has(c.id) || !c.keys?.length) return c;
			const keys = c.keys.filter((k) => !which(k, c));
			if (keys.length) return { ...c, keys };
			return { ...c, keys: undefined, transform: keyedAt(c, c.keys.at(-1)!.t) };
		})
	};
}

/** Sets how pictures come in or go out. */
export function setAnimation(p: Project, ids: Iterable<string>, side: 'enter' | 'leave', animation: Animation | undefined): Project {
	const targets = new Set(ids);
	return { ...p, clips: p.clips.map((c) => (targets.has(c.id) && isPicture(p, c) ? { ...c, [side]: animation } : c)) };
}

export function setCleanup(p: Project, ids: Iterable<string>, changes: Cleanup): Project {
	const targets = new Set(ids);
	return { ...p, clips: p.clips.map((c) => (targets.has(c.id) && trackOf(p, c)?.kind === 'audio' ? { ...c, cleanup: { ...c.cleanup, ...changes } } : c)) };
}

/**
 * How much longer clips stay in the picture because the next clip on their
 * track comes in over them: seconds by clip id.
 */
export function holds(p: Project): Map<string, number> {
	const out = new Map<string, number>();
	for (const next of p.clips) {
		if (!next.enter || !(next.enter.seconds > 0) || !isPicture(p, next)) continue;
		const before = p.clips.find((c) => c.trackId === next.trackId && c.id !== next.id && Math.abs(clipEnd(c) - next.start) < 0.02);
		if (before && !before.leave && !before.effects?.fadeOut) out.set(before.id, Math.min(next.enter.seconds, clipLength(next)));
	}
	return out;
}

export function setEffects(p: Project, ids: Iterable<string>, effects: Partial<Effects>): Project {
	const targets = new Set(ids);
	return { ...p, clips: p.clips.map((c) => (targets.has(c.id) && isPicture(p, c) ? { ...c, effects: { ...effectsOf(c.effects), ...effects } } : c)) };
}

export function setText(p: Project, ids: Iterable<string>, text: Partial<TextStyle>): Project {
	const targets = new Set(ids);
	return { ...p, clips: p.clips.map((c) => (targets.has(c.id) && c.text ? { ...c, text: { ...c.text, ...text } } : c)) };
}

/** Size of a picture clip's source in pixels: its file's, or its drawn text's (`textSize`). */
export function sourceSize(p: Project, c: Clip, textSize?: (c: Clip) => { width: number; height: number } | undefined) {
	if (c.text) return textSize?.(c) ?? { width: 0, height: 0 };
	const asset = assetOf(p, c);
	return { width: asset?.width ?? 0, height: asset?.height ?? 0 };
}

/** A picture clip's size at scale 1: files fitted into the frame, text as drawn. */
export function clipBase(p: Project, c: Clip, textSize?: (c: Clip) => { width: number; height: number } | undefined) {
	return baseSize({ width: p.width, height: p.height }, sourceSize(p, c, textSize), !c.text);
}

/** The clip and the clips linked to it. */
export function withLinked(p: Project, ids: Iterable<string>): Set<string> {
	const out = new Set(ids);
	const links = new Set(p.clips.filter((c) => out.has(c.id) && c.link).map((c) => c.link));
	for (const c of p.clips) if (c.link && links.has(c.link)) out.add(c.id);
	return out;
}

/** Longest a clip can run from `in` at its speed: its source ends; images have no end. */
function sourceEnd(p: Project, c: Clip): number {
	const asset = assetOf(p, c);
	return asset && asset.kind !== 'image' && asset.duration > 0 ? asset.duration : Number.POSITIVE_INFINITY;
}

export function addAsset(p: Project, asset: Asset): Project {
	if (p.assets.some((a) => a.id === asset.id)) return p;
	// The first picture decides the frame size, so a single video exports unchanged.
	const first = !p.assets.some((a) => a.kind !== 'audio') && asset.kind !== 'audio' && asset.width > 0;
	return {
		...p,
		width: first ? Math.round(asset.width / 2) * 2 : p.width,
		height: first ? Math.round(asset.height / 2) * 2 : p.height,
		assets: [...p.assets, asset]
	};
}

function ensureTrack(p: Project, kind: TrackKind, index: number): Project {
	const tracks = p.tracks.filter((t) => t.kind === kind);
	if (tracks.length > index) return p;
	const added: Track[] = [];
	for (let i = tracks.length; i <= index; i++) {
		added.push({ id: newId(kind.charAt(0)), kind, name: `${kind === 'video' ? 'Video' : 'Audio'} ${i + 1}`, off: false });
	}
	const videos = [...p.tracks.filter((t) => t.kind === 'video'), ...(kind === 'video' ? added : [])];
	const audios = [...p.tracks.filter((t) => t.kind === 'audio'), ...(kind === 'audio' ? added : [])];
	return { ...p, tracks: [...videos, ...audios] };
}

export function addTrack(p: Project, kind: TrackKind): Project {
	return ensureTrack(p, kind, p.tracks.filter((t) => t.kind === kind).length);
}

/**
 * Removes a track and its clips; their linked partners stay, unlinked.
 * The last audio track stays, and the last video track while it holds
 * something (without video tracks this is a sound edit). Tracks still named
 * "Video 3" and so on are renumbered.
 */
export function removeTrack(p: Project, trackId: string): Project {
	const track = p.tracks.find((t) => t.id === trackId);
	if (!track || !canRemoveTrack(p, track)) return p;
	const gone = p.clips.filter((c) => c.trackId === trackId);
	const links = new Set(gone.map((c) => c.link).filter(Boolean));
	const clips = p.clips.filter((c) => c.trackId !== trackId).map((c) => (c.link && links.has(c.link) ? { ...c, link: undefined } : c));
	const label = track.kind === 'video' ? 'Video' : 'Audio';
	let n = 0;
	const tracks = p.tracks
		.filter((t) => t.id !== trackId)
		.map((t) => (t.kind !== track.kind ? t : (n++, new RegExp(`^${label} \\d+$`).test(t.name) ? { ...t, name: `${label} ${n}` } : t)));
	return { ...p, tracks, clips };
}

export const canRemoveTrack = (p: Project, track: Track) =>
	p.tracks.filter((t) => t.kind === track.kind).length > 1 || (track.kind === 'video' && p.tracks.some((t) => t.kind === 'audio') && !p.clips.some((c) => c.trackId === track.id));

/** Moves a stretch of a sound clip (seconds of its file) to another pitch; 0 cents is as recorded. */
export function setTune(p: Project, id: string, changes: readonly Shift[]): Project {
	return {
		...p,
		clips: p.clips.map((c) => {
			if (c.id !== id) return c;
			const tune = changes.reduce((shifts, s) => withShift(shifts, s.from, s.to, s.cents), c.tune ?? []);
			return { ...c, tune: tune.length ? tune : undefined };
		})
	};
}

/** Moves whole sound clips up or down; what was tuned inside them moves along. */
export function transpose(p: Project, ids: Iterable<string>, cents: number): Project {
	const targets = new Set(ids);
	let next = p;
	for (const c of p.clips) {
		if (targets.has(c.id) && trackOf(p, c)?.kind === 'audio') next = tuneBy(next, c.id, c.in, c.out, cents);
	}
	return next;
}

/** Moves a stretch (seconds of the file) from the pitch it has now; differences inside it stay. */
export function tuneBy(p: Project, id: string, from: number, to: number, cents: number): Project {
	const c = p.clips.find((c) => c.id === id);
	if (!c) return p;
	const edges = [...new Set([from, to, ...(c.tune ?? []).flatMap((s) => [s.from, s.to])].filter((t) => t >= from && t <= to))].sort((a, b) => a - b);
	return setTune(
		p,
		id,
		edges.slice(1).map((end, i) => ({ from: edges[i]!, to: end, cents: shiftAt(c.tune, (edges[i]! + end) / 2) + cents }))
	);
}

/** The clip's tuned stretches that are heard, or undefined. */
export function tuneOf(c: Clip): Shift[] | undefined {
	const heard = c.tune?.filter((s) => s.to > c.in && s.from < c.out);
	return heard?.length ? heard : undefined;
}

/** Changes the equalizer of sound clips; values are clamped to EQ_MIN..EQ_MAX. */
export function setEq(p: Project, ids: Iterable<string>, changes: Partial<Equalizer>): Project {
	const targets = new Set(ids);
	const clamp = (v: number) => Math.round(Math.min(EQ_MAX, Math.max(EQ_MIN, v)) * 10) / 10;
	return {
		...p,
		clips: p.clips.map((c) => {
			if (!targets.has(c.id) || trackOf(p, c)?.kind !== 'audio') return c;
			const eq = { ...eqOf(c) };
			for (const [k, v] of Object.entries(changes) as [Band, number][]) eq[k] = clamp(v);
			return { ...c, eq: eq.low || eq.mid || eq.high ? eq : undefined };
		})
	};
}

/**
 * Places an asset at `start`. Pictures go on `trackId` (or the first video
 * track), their sound on the audio track with the same position in the list.
 * Returns the project and the new clips' ids.
 */
export function placeAsset(p: Project, assetId: string, start: number, trackId?: string): { project: Project; ids: string[] } {
	const asset = p.assets.find((a) => a.id === assetId);
	if (!asset) return { project: p, ids: [] };
	const length = asset.kind === 'image' ? IMAGE_SECONDS : Math.max(asset.duration, MIN_CLIP);
	const wanted = p.tracks.find((t) => t.id === trackId);
	// Dropped on "Video 2" or "Audio 2": picture and sound go to the second tracks.
	const i = wanted ? p.tracks.filter((t) => t.kind === wanted.kind).indexOf(wanted) : 0;
	let project = p;
	const base = { assetId, start: Math.max(0, start), in: 0, out: length, speed: 1, volume: 1, envelope: [] };
	const clips: Clip[] = [];
	const link = asset.kind === 'video' && asset.hasAudio ? newId('l') : undefined;
	for (const kind of ['video', 'audio'] as const) {
		const wants = kind === 'video' ? asset.kind !== 'audio' : asset.kind === 'audio' || asset.hasAudio;
		if (!wants) continue;
		project = ensureTrack(project, kind, i);
		const track = project.tracks.filter((t) => t.kind === kind)[i]!;
		clips.push({ ...base, id: newId('c'), trackId: track.id, link });
	}
	return { project: { ...project, clips: [...project.clips, ...clips] }, ids: clips.map((c) => c.id) };
}

/** Cuts every clip in `ids` that spans `time` in two. Returns the ids right of the cut. */
export function split(p: Project, ids: Iterable<string>, time: number): { project: Project; ids: string[] } {
	const targets = new Set(ids);
	const right: string[] = [];
	const links = new Map<string, string>();
	const clips: Clip[] = [];
	for (const c of p.clips) {
		if (!targets.has(c.id) || time <= c.start + MIN_CLIP || time >= clipEnd(c) - MIN_CLIP) {
			clips.push(c);
			continue;
		}
		const [first, second] = halves(c, time, links);
		clips.push(first, second);
		right.push(second.id);
	}
	return { project: { ...p, clips }, ids: right };
}

/** A clip as two, cut at `time`. `links` keeps the right halves of linked clips linked. */
function halves(c: Clip, time: number, links: Map<string, string>): [Clip, Clip] {
	const at = c.in + (time - c.start) * c.speed;
	const offset = time - c.start;
	let link: string | undefined;
	if (c.link) {
		link = links.get(c.link) ?? newId('l');
		links.set(c.link, link);
	}
	return [
		{
			...c,
			out: at,
			envelope: splitEnvelope(c, offset, 'left'),
			...(c.keys ? { keys: splitKeys(c, offset, 'left') } : {}),
			...(c.leave ? { leave: undefined } : {}),
			...(c.effects?.fadeOut ? { effects: { ...c.effects, fadeOut: 0 } } : {})
		},
		{
			...c,
			id: newId('c'),
			start: time,
			in: at,
			link,
			envelope: splitEnvelope(c, offset, 'right'),
			...(c.keys ? { keys: splitKeys(c, offset, 'right') } : {}),
			...(c.enter ? { enter: undefined } : {}),
			...(c.effects?.fadeIn ? { effects: { ...c.effects, fadeIn: 0 } } : {})
		}
	];
}

export interface Range {
	start: number;
	end: number;
}

/** Takes stretches of time out of every track; what comes after moves up. */
export function cutOut(p: Project, ranges: readonly Range[]): Project {
	// Cuts next to the edge of a clip go to the edge, so no slivers stay.
	const edges = p.clips.flatMap((c) => [c.start, clipEnd(c)]);
	const snapped = (t: number) => {
		const near = edges.reduce((best, e) => (Math.abs(e - t) < Math.abs(best - t) ? e : best), Infinity);
		return Math.abs(near - t) < MIN_CLIP ? near : t;
	};
	const merged: Range[] = [];
	for (const r of ranges.map((r) => ({ start: Math.max(0, snapped(r.start)), end: snapped(r.end) })).sort((a, b) => a.start - b.start)) {
		const last = merged.at(-1);
		if (r.end - r.start < 1e-3) continue;
		if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
		else merged.push(r);
	}
	if (!merged.length) return p;
	let clips = p.clips;
	let captions = p.captions?.items;
	// From the back, so the times of the ones before stay right.
	for (const { start, end } of merged.reverse()) {
		const links = new Map<string, string>();
		clips = clips.flatMap((c) => {
			const parts: Clip[] = [];
			let rest: Clip | undefined = c;
			if (c.start < start && clipEnd(c) > start) {
				const [left, right] = halves(c, start, new Map());
				parts.push(left);
				// The part after the gap is no longer linked to the part before it.
				rest = clipEnd(c) > end ? { ...right, link: c.link } : undefined;
			} else if (clipEnd(c) <= start) return [c];
			if (rest && rest.start < end) rest = clipEnd(rest) > end ? halves(rest, end, links)[1] : undefined;
			if (rest) parts.push({ ...rest, start: rest.start - (end - start) });
			return parts.filter((k) => clipLength(k) > 1e-3);
		});
		const moved = (t: number) => (t <= start ? t : t < end ? start : t - (end - start));
		// Captions of a file follow its clips; the others are tied to the timeline.
		captions = captions?.flatMap((c) => {
			if (c.assetId) return [c];
			const next = { ...c, in: moved(c.in), out: moved(c.out) };
			return next.out - next.in < MIN_CLIP ? [] : [next];
		});
	}
	return { ...p, clips, ...(p.captions && captions ? { captions: { ...p.captions, items: captions } } : {}) };
}

/** Volume points on one side of a cut, with a point at the cut so the curve stays as it was. */
function splitEnvelope(c: Clip, offset: number, side: 'left' | 'right'): VolumePoint[] {
	if (!c.envelope.length) return [];
	const atCut = { t: offset, gain: gainAt(c.envelope, offset) };
	if (side === 'left') return [...c.envelope.filter((v) => v.t < offset), atCut];
	return [{ ...atCut, t: 0 }, ...c.envelope.filter((v) => v.t > offset).map((v) => ({ ...v, t: v.t - offset }))];
}

/** Gain of a volume curve at `t` seconds from the clip's start (1 without points). */
export function gainAt(envelope: VolumePoint[], t: number): number {
	if (!envelope.length) return 1;
	const points = [...envelope].sort((a, b) => a.t - b.t);
	if (t <= points[0]!.t) return points[0]!.gain;
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1]!;
		const b = points[i]!;
		if (t <= b.t) return a.gain + ((b.gain - a.gain) * (t - a.t)) / Math.max(b.t - a.t, 1e-6);
	}
	return points[points.length - 1]!.gain;
}

/** Moves clips (and their linked clips) by `dt`, keeping them after 0. */
export function move(p: Project, ids: Iterable<string>, dt: number, trackShift = 0): Project {
	const moving = withLinked(p, ids);
	const earliest = Math.min(...p.clips.filter((c) => moving.has(c.id)).map((c) => c.start));
	const shift = Math.max(dt, -earliest);
	const shifted = (c: Clip): string => {
		if (!trackShift) return c.trackId;
		const track = trackOf(p, c);
		if (!track) return c.trackId;
		const same = p.tracks.filter((t) => t.kind === track.kind);
		const i = same.indexOf(track) + trackShift;
		return same[Math.max(0, Math.min(same.length - 1, i))]!.id;
	};
	return { ...p, clips: p.clips.map((c) => (moving.has(c.id) ? { ...c, start: c.start + shift, trackId: shifted(c) } : c)) };
}

/** Moves a clip's left edge to `time` on the timeline, revealing or hiding source. */
export function trimStart(p: Project, id: string, time: number): Project {
	const ids = withLinked(p, [id]);
	const c = p.clips.find((x) => x.id === id);
	if (!c) return p;
	const end = clipEnd(c);
	// Not before the source's start, the timeline's start, or past the end.
	const earliest = Math.max(0, c.start - c.in / c.speed);
	const t = Math.min(Math.max(time, earliest), end - MIN_CLIP);
	const delta = t - c.start;
	return {
		...p,
		clips: p.clips.map((x) => {
			if (!ids.has(x.id)) return x;
			const d = Math.max(delta, -x.in / x.speed);
			return { ...x, start: x.start + d, in: x.in + d * x.speed, envelope: x.envelope.map((v) => ({ ...v, t: v.t - d })), ...(x.keys ? { keys: x.keys.map((k) => ({ ...k, t: k.t - d })) } : {}) };
		})
	};
}

/** Moves a clip's right edge to `time`, up to the end of its source. */
export function trimEnd(p: Project, id: string, time: number): Project {
	const ids = withLinked(p, [id]);
	const c = p.clips.find((x) => x.id === id);
	if (!c) return p;
	const delta = Math.max(time, c.start + MIN_CLIP) - clipEnd(c);
	return {
		...p,
		clips: p.clips.map((x) => {
			if (!ids.has(x.id)) return x;
			const out = Math.min(x.out + delta * x.speed, sourceEnd(p, x));
			return { ...x, out: Math.max(out, x.in + MIN_CLIP * x.speed) };
		})
	};
}

/** Changes speed; the clip keeps its start and its source range, so it gets shorter or longer. */
export function setSpeed(p: Project, ids: Iterable<string>, speed: number): Project {
	const targets = withLinked(p, ids);
	const s = Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
	return {
		...p,
		clips: p.clips.map((c) => {
			if (!targets.has(c.id)) return c;
			const ratio = c.speed / s;
			return { ...c, speed: s, envelope: c.envelope.map((v) => ({ ...v, t: v.t * ratio })), ...(c.keys ? { keys: c.keys.map((k) => ({ ...k, t: k.t * ratio })) } : {}) };
		})
	};
}

export function setVolume(p: Project, ids: Iterable<string>, volume: number): Project {
	const targets = new Set(ids);
	const v = Math.min(MAX_GAIN, Math.max(0, volume));
	return { ...p, clips: p.clips.map((c) => (targets.has(c.id) ? { ...c, volume: v } : c)) };
}

export function setEnvelope(p: Project, id: string, envelope: VolumePoint[]): Project {
	return {
		...p,
		clips: p.clips.map((c) => {
			if (c.id !== id) return c;
			const length = clipLength(c);
			const points = envelope
				.map((v) => ({ t: Math.min(length, Math.max(0, v.t)), gain: Math.min(MAX_GAIN, Math.max(0, v.gain)) }))
				.sort((a, b) => a.t - b.t);
			return { ...c, envelope: points };
		})
	};
}

export function remove(p: Project, ids: Iterable<string>): Project {
	const gone = withLinked(p, ids);
	return { ...p, clips: p.clips.filter((c) => !gone.has(c.id)) };
}

/** Separates linked picture and sound, so they can be edited on their own. */
export function unlink(p: Project, ids: Iterable<string>): Project {
	const targets = withLinked(p, ids);
	return { ...p, clips: p.clips.map((c) => (targets.has(c.id) ? { ...c, link: undefined } : c)) };
}

export function toggleTrack(p: Project, trackId: string): Project {
	return { ...p, tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, off: !t.off } : t)) };
}

/** Clips under `time`, picture clips from the top track down. */
export function activeAt(p: Project, time: number): Clip[] {
	const order = new Map(p.tracks.map((t, i) => [t.id, i]));
	return p.clips
		.filter((c) => !trackOf(p, c)?.off && time >= c.start && time < clipEnd(c))
		.sort((a, b) => (order.get(b.trackId) ?? 0) - (order.get(a.trackId) ?? 0) || b.start - a.start);
}

/** As `activeAt`, with the pictures that stay under the next one while it comes in. */
export function shownAt(p: Project, time: number, held = holds(p)): Clip[] {
	const active = activeAt(p, time);
	if (!held.size) return active;
	const under = p.clips.filter((c) => {
		const end = clipEnd(c);
		return time >= end && time < end + (held.get(c.id) ?? 0) && !trackOf(p, c)?.off && !active.includes(c);
	});
	const order = new Map(p.tracks.map((t, i) => [t.id, i]));
	return under.length ? [...active, ...under].sort((a, b) => (order.get(b.trackId) ?? 0) - (order.get(a.trackId) ?? 0) || b.start - a.start) : active;
}

/** Position in the clip's source at timeline `time`. */
export const sourceTime = (c: Clip, time: number) => c.in + (time - c.start) * c.speed;

/**
 * Edges a moved or trimmed edge snaps to: 0, the playhead and the edges of
 * other clips. Returns `time` unless one is within `tolerance`.
 */
export function snap(p: Project, time: number, tolerance: number, exclude: Set<string>, playhead?: number): number {
	let best = time;
	let distance = tolerance;
	const consider = (edge: number) => {
		const d = Math.abs(edge - time);
		if (d < distance) {
			distance = d;
			best = edge;
		}
	};
	consider(0);
	if (playhead !== undefined) consider(playhead);
	for (const c of p.clips) {
		if (exclude.has(c.id)) continue;
		consider(c.start);
		consider(clipEnd(c));
	}
	return best;
}

/** Where and how the export draws a picture; sizes and positions in frame pixels. */
export interface ExportGeometry {
	/** Visible part of the source, as fractions. */
	cropX: number;
	cropY: number;
	cropW: number;
	cropH: number;
	/** Size of the visible part once scaled. */
	width: number;
	height: number;
	/** Centre of the visible part. */
	cx: number;
	cy: number;
	rotation: number;
	opacity: number;
	flipH: boolean;
	flipV: boolean;
	brightness: number;
	contrast: number;
	saturation: number;
	blur: number;
	/** What stays of a pixel when a colour is made transparent (`keyVector`). */
	key?: number[];
	/** Colour matrix of the other colour effects (`toneMatrix`). */
	tone?: number[];
	sharpen?: number;
	vignette?: number;
	fadeIn: number;
	fadeOut: number;
	/** Movement in the clip's own time; `width` and `height` are then its largest size. */
	motion?: MotionPoint[];
}

export interface ExportClip {
	source: string;
	kind: AssetKind;
	layer: number;
	start: number;
	in: number;
	out: number;
	speed: number;
	volume: number;
	envelope: VolumePoint[];
	geometry?: ExportGeometry;
	eq?: Equalizer;
	/** Seconds the picture stays after its end, under the next one coming in. */
	hold?: number;
	denoise?: boolean;
	even?: boolean;
	tune?: Shift[];
}

/** Largest side the export scales a picture to, so a huge zoom cannot exhaust memory. */
const MAX_SIDE = 16384;
const even = (n: number) => Math.max(2, Math.min(MAX_SIDE, Math.round(n / 2) * 2));

/**
 * What the export needs: visible clips with their sources, drawn by track
 * order, pictures with their place in the frame. Text clips need `text`,
 * which gives the drawn text's picture (a data URL) and size.
 */
export function flatten(
	p: Project,
	text?: (c: Clip) => { url: string; width: number; height: number } | undefined
): { width: number; height: number; fps: number; duration: number; clips: ExportClip[] } {
	const videoTracks = p.tracks.filter((t) => t.kind === 'video');
	const clips: ExportClip[] = [];
	const held = holds(p);
	const frame = { width: p.width, height: p.height };
	for (const c of p.clips) {
		const track = trackOf(p, c);
		const asset = assetOf(p, c);
		const drawn = c.text ? text?.(c) : undefined;
		if (!track || track.off || (!asset && !drawn) || (c.text && track.kind !== 'video')) continue;
		const kind: AssetKind = track.kind === 'audio' ? 'audio' : drawn || asset?.kind === 'image' ? 'image' : 'video';
		let geometry: ExportGeometry | undefined;
		const known = drawn ? true : (asset?.width ?? 0) > 0 && (asset?.height ?? 0) > 0;
		// Pictures of unknown size are fitted into the frame by FFmpeg itself.
		if (track.kind === 'video' && known) {
			let t = transformOf(c.transform);
			const e = effectsOf(c.effects);
			const tone = toneMatrix(e);
			const size = drawn ? { width: drawn.width, height: drawn.height } : { width: asset!.width, height: asset!.height };
			const base = baseSize(frame, size, !drawn);
			const motion = motionPoints(c, clipLength(c), frame, base);
			if (motion) t = { ...t, scale: motion.biggest, rotation: 0, opacity: 1 };
			const at = place(frame, base, t);
			const { left, top, right, bottom } = t.crop;
			geometry = {
				cropX: left,
				cropY: top,
				cropW: 1 - left - right,
				cropH: 1 - top - bottom,
				width: even(at.cropWidth),
				height: even(at.cropHeight),
				cx: at.cx,
				cy: at.cy,
				rotation: t.rotation,
				opacity: t.opacity,
				flipH: t.flipH,
				flipV: t.flipV,
				brightness: e.brightness,
				contrast: e.contrast,
				saturation: e.saturation,
				blur: e.blur,
				...(e.key ? { key: keyVector(e.key) } : {}),
				...(tone ? { tone } : {}),
				...(e.sharpen > 0 ? { sharpen: e.sharpen } : {}),
				...(e.vignette > 0 ? { vignette: e.vignette } : {}),
				fadeIn: e.fadeIn,
				fadeOut: e.fadeOut,
				...(motion ? { motion: motion.points } : {})
			};
		}
		clips.push({
			source: drawn ? drawn.url : asset!.path,
			geometry,
			kind,
			layer: track.kind === 'video' ? videoTracks.indexOf(track) : 0,
			start: c.start,
			in: c.in,
			out: c.out,
			speed: c.speed,
			volume: c.volume,
			envelope: c.envelope,
			eq: track.kind === 'audio' && c.eq ? eqOf(c) : undefined,
			...(held.has(c.id) ? { hold: held.get(c.id) } : {}),
			...(track.kind === 'audio' && c.cleanup?.denoise ? { denoise: true } : {}),
			...(track.kind === 'audio' && c.cleanup?.even ? { even: true } : {}),
			...(track.kind === 'audio' && tuneOf(c) ? { tune: tuneOf(c) } : {})
		});
	}
	return { width: p.width, height: p.height, fps: p.fps, duration: projectLength(p), clips };
}

/** Reads a saved project, filling in what older or hand-edited files leave out. */
export function parseProject(text: string): Project {
	const data = JSON.parse(text) as Partial<Project>;
	if (!data || typeof data !== 'object' || !Array.isArray(data.clips) || !Array.isArray(data.assets)) {
		throw new Error('This is not a CreaCore video project');
	}
	const base = emptyProject();
	const captions = Array.isArray(data.captions?.items) ? { captions: { ...data.captions, style: data.captions.style ?? {}, items: data.captions.items.filter((c) => typeof c?.text === 'string' && c.out > c.in) } } : {};
	return {
		version: 1,
		width: Number(data.width) || base.width,
		height: Number(data.height) || base.height,
		fps: Number(data.fps) || base.fps,
		tracks: Array.isArray(data.tracks) && data.tracks.length ? data.tracks : base.tracks,
		assets: data.assets,
		clips: data.clips.map((c) => ({ ...c, speed: c.speed || 1, volume: c.volume ?? 1, envelope: c.envelope ?? [] })),
		...captions
	};
}

export function formatTime(seconds: number, fps = 30): string {
	const s = Math.max(0, seconds);
	const m = Math.floor(s / 60);
	const sec = Math.floor(s % 60);
	const frames = Math.floor((s % 1) * fps);
	const h = Math.floor(m / 60);
	const mm = h ? String(m % 60).padStart(2, '0') : String(m);
	return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}.${String(frames).padStart(2, '0')}`;
}
