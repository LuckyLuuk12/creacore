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
}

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
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
export const MAX_GAIN = 2;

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
		const at = c.in + (time - c.start) * c.speed;
		const offset = time - c.start;
		let link: string | undefined;
		if (c.link) {
			link = links.get(c.link) ?? newId('l');
			links.set(c.link, link);
		}
		const second: Clip = {
			...c,
			id: newId('c'),
			start: time,
			in: at,
			link,
			envelope: splitEnvelope(c, offset, 'right')
		};
		clips.push({ ...c, out: at, envelope: splitEnvelope(c, offset, 'left') }, second);
		right.push(second.id);
	}
	return { project: { ...p, clips }, ids: right };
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
			return { ...x, start: x.start + d, in: x.in + d * x.speed, envelope: x.envelope.map((v) => ({ ...v, t: v.t - d })) };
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
	const s = Math.min(16, Math.max(0.1, speed));
	return {
		...p,
		clips: p.clips.map((c) => {
			if (!targets.has(c.id)) return c;
			const ratio = c.speed / s;
			return { ...c, speed: s, envelope: c.envelope.map((v) => ({ ...v, t: v.t * ratio })) };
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
}

/** What the export needs: visible clips with their sources, drawn by track order. */
export function flatten(p: Project): { width: number; height: number; fps: number; duration: number; clips: ExportClip[] } {
	const videoTracks = p.tracks.filter((t) => t.kind === 'video');
	const clips: ExportClip[] = [];
	for (const c of p.clips) {
		const track = trackOf(p, c);
		const asset = assetOf(p, c);
		if (!track || !asset || track.off) continue;
		const kind: AssetKind = track.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'image' : 'video';
		clips.push({
			source: asset.path,
			kind,
			layer: track.kind === 'video' ? videoTracks.indexOf(track) : 0,
			start: c.start,
			in: c.in,
			out: c.out,
			speed: c.speed,
			volume: c.volume,
			envelope: c.envelope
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
	return {
		version: 1,
		width: Number(data.width) || base.width,
		height: Number(data.height) || base.height,
		fps: Number(data.fps) || base.fps,
		tracks: Array.isArray(data.tracks) && data.tracks.length ? data.tracks : base.tracks,
		assets: data.assets,
		clips: data.clips.map((c) => ({ ...c, speed: c.speed || 1, volume: c.volume ?? 1, envelope: c.envelope ?? [] }))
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
