/** What the recorder's studio shows: sources (a screen, a camera, a text) and scenes that place them. No live streams in here. */

export type SourceKind = 'screen' | 'camera' | 'microphone' | 'image' | 'text' | 'color';

export interface Source {
	id: string;
	kind: SourceKind;
	name: string;
	/** Chosen microphone or camera; without one the system chooses. */
	device?: string;
	/** Of an image. */
	path?: string;
	text?: string;
	/** Of a text or a plain area. */
	color?: string;
	/** Loudness of its sound in dB. */
	gain: number;
	muted: boolean;
	/** Recorded as a file of its own: a camera also there, a sound only there. */
	apart: boolean;
}

/** A place in the picture, as parts (0 to 1) of its width and height. */
export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** A source in a scene. The last one is in front. */
export interface Item {
	source: string;
	visible: boolean;
	locked: boolean;
	/** Unknown until the source's size is known. */
	box?: Box;
	mirror?: boolean;
	/** Cut out as a circle (or oval). */
	round?: boolean;
}

export interface Scene {
	id: string;
	name: string;
	items: Item[];
}

export interface Setup {
	sources: Source[];
	scenes: Scene[];
	current: string;
}

export const GAIN = { min: -60, max: 12 };
export const PICTURES: readonly SourceKind[] = ['screen', 'camera', 'image', 'text', 'color'];
export const isPicture = (s: Pick<Source, 'kind'>) => PICTURES.includes(s.kind);

export const newSetup = (): Setup => ({ sources: [], scenes: [{ id: 'scene-1', name: 'Scene 1', items: [] }], current: 'scene-1' });

/** An id that is not taken: "camera-2". */
export function freshId(kind: string, taken: readonly { id: string }[]): string {
	let n = 1;
	while (taken.some((t) => t.id === `${kind}-${n}`)) n++;
	return `${kind}-${n}`;
}

/** A name that is not taken: "Camera", "Camera 2". */
export function freshName(name: string, taken: readonly { name: string }[]): string {
	if (!taken.some((t) => t.name === name)) return name;
	let n = 2;
	while (taken.some((t) => t.name === `${name} ${n}`)) n++;
	return `${name} ${n}`;
}

const text = (v: unknown, most = 2000) => (typeof v === 'string' && v ? v.slice(0, most) : undefined);
const part = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);

function readBox(raw: unknown): Box | undefined {
	const b = (raw ?? {}) as Partial<Box>;
	const [x, y, w, h] = [part(b.x, -4, 4), part(b.y, -4, 4), part(b.w, 0.005, 8), part(b.h, 0.005, 8)];
	return x === undefined || y === undefined || !w || !h ? undefined : { x, y, w, h };
}

/** Saved data made safe to use; whatever makes no sense is left out. */
export function readSetup(raw: unknown): Setup {
	const d = (raw ?? {}) as Partial<Setup>;
	const sources: Source[] = [];
	for (const s of Array.isArray(d.sources) ? d.sources : []) {
		const id = text(s?.id, 100);
		if (!id || !(s.kind === 'microphone' || isPicture(s)) || sources.some((o) => o.id === id)) continue;
		const color = text(s.color, 20);
		sources.push({
			id,
			kind: s.kind,
			name: text(s.name, 200) ?? id,
			device: text(s.device, 500),
			path: text(s.path),
			text: text(s.text),
			color: color && /^#[0-9a-f]{6}$/i.test(color) ? color : undefined,
			gain: part(s.gain, GAIN.min, GAIN.max) ?? 0,
			muted: s.muted === true,
			apart: s.apart === true
		});
	}
	const scenes: Scene[] = [];
	for (const s of Array.isArray(d.scenes) ? d.scenes : []) {
		const id = text(s?.id, 100);
		if (!id || scenes.some((o) => o.id === id)) continue;
		const items: Item[] = [];
		for (const i of Array.isArray(s.items) ? s.items : []) {
			if (!sources.some((o) => o.id === i?.source && isPicture(o)) || items.some((o) => o.source === i.source)) continue;
			items.push({ source: i.source, visible: i.visible !== false, locked: i.locked === true, box: readBox(i.box), mirror: i.mirror === true, round: i.round === true });
		}
		scenes.push({ id, name: text(s.name, 200) ?? id, items });
	}
	if (!scenes.length) return { ...newSetup(), sources: sources.filter((s) => !isPicture(s)) };
	return { sources, scenes, current: scenes.some((s) => s.id === d.current) ? d.current! : scenes[0]!.id };
}

/** Pictures no scene shows any more. */
export const unused = (setup: Setup) => setup.sources.filter((s) => isPicture(s) && !setup.scenes.some((c) => c.items.some((i) => i.source === s.id)));

/** The largest box of a shape (`aspect`, width by height) inside another; `frame` is the shape of the whole picture. */
export function contain(aspect: number, frame: number, into: Box = { x: 0, y: 0, w: 1, h: 1 }): Box {
	const w = Math.min(into.w, (into.h * aspect) / frame);
	const h = (w * frame) / aspect;
	return { x: into.x + (into.w - w) / 2, y: into.y + (into.h - h) / 2, w, h };
}

/** Where a new source goes: a camera over something else in the corner, the rest as large as it fits. */
export function firstBox(kind: SourceKind, aspect: number, frame: number, alone: boolean): Box {
	if (kind === 'color') return { x: 0, y: 0, w: 1, h: 1 };
	if (kind === 'text') return contain(aspect, frame, { x: 0.1, y: 0.82, w: 0.8, h: 0.12 });
	if (kind === 'camera' && !alone) {
		const b = contain(aspect, frame, { x: 0, y: 0, w: 0.28, h: 0.28 });
		return { ...b, x: 0.98 - b.w, y: 1 - (0.02 * frame) - b.h };
	}
	return contain(aspect, frame);
}

/** The front item under a point. */
export function itemAt(items: readonly Item[], x: number, y: number): Item | undefined {
	return items.findLast((i) => i.visible && !i.locked && i.box && x >= i.box.x && x <= i.box.x + i.box.w && y >= i.box.y && y <= i.box.y + i.box.h);
}

/** Moves a box to a place near by when its sides or middle are close to the edges or middle of the picture or of other boxes. */
export function snapped(box: Box, others: readonly Box[], nearX: number, nearY: number): Box {
	const axis = (at: number, size: number, lines: number[], near: number) => {
		let best = near;
		let move = 0;
		for (const line of lines)
			for (const mine of [at, at + size / 2, at + size]) {
				if (Math.abs(line - mine) >= best) continue;
				best = Math.abs(line - mine);
				move = line - mine;
			}
		return at + move;
	};
	return {
		...box,
		x: axis(box.x, box.w, [0, 0.5, 1, ...others.flatMap((o) => [o.x, o.x + o.w])], nearX),
		y: axis(box.y, box.h, [0, 0.5, 1, ...others.flatMap((o) => [o.y, o.y + o.h])], nearY)
	};
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** Pulls a corner of a box to a point; it keeps its shape unless `free`. */
export function resized(box: Box, corner: Corner, x: number, y: number, free: boolean): Box {
	const right = corner.endsWith('e');
	const bottom = corner.startsWith('s');
	const fixed = { x: right ? box.x : box.x + box.w, y: bottom ? box.y : box.y + box.h };
	let w = Math.max(0.02, right ? x - fixed.x : fixed.x - x);
	let h = Math.max(0.02, bottom ? y - fixed.y : fixed.y - y);
	if (!free) {
		const scale = Math.max(w / box.w, h / box.h, 0.02 / Math.min(box.w, box.h));
		w = box.w * scale;
		h = box.h * scale;
	}
	return { x: right ? fixed.x : fixed.x - w, y: bottom ? fixed.y : fixed.y - h, w, h };
}

/** Moves an item to another place in the order. */
export function reorder<T>(list: readonly T[], from: number, to: number): T[] {
	const out = [...list];
	if (from < 0 || from >= out.length) return out;
	const [one] = out.splice(from, 1);
	out.splice(Math.max(0, Math.min(out.length, to)), 0, one!);
	return out;
}
