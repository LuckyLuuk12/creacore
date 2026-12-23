import type { Point } from '#lib/modules/vector/path.ts';
import { middleOf, newId, type Clip, type Diagram, type End, type Head, type Item, type Look } from './edit';
import { drawScene, FONTS, type Element, type Scene } from './excalidraw';
import { borderPoint, boxOf, colour, widthOf, wrap, type Box } from './shapes';

/** Changes Excalidraw files. What it does not know stays in them. */

const SHAPES: Record<string, { label: string; type: string; width: number; height: number }> = {
	rectangle: { label: 'Rectangle', type: 'rectangle', width: 160, height: 80 },
	ellipse: { label: 'Ellipse', type: 'ellipse', width: 160, height: 100 },
	diamond: { label: 'Diamond', type: 'diamond', width: 160, height: 120 },
	text: { label: 'Text', type: 'text', width: 40, height: 25 },
	frame: { label: 'Frame', type: 'frame', width: 400, height: 300 }
};
const HEADS: Partial<Record<Head, string | null>> = { none: null, arrow: 'arrow', triangle: 'triangle', circle: 'circle', diamond: 'diamond', bar: 'bar' };
const GAP = 5;
export const EMPTY_EXCALIDRAW = `${JSON.stringify({ type: 'excalidraw', version: 2, source: 'CreaCore', elements: [], appState: { gridSize: 20, viewBackgroundColor: '#ffffff' }, files: {} }, null, 2)}\n`;

const random = () => Math.floor(Math.random() * 2 ** 31);
const round = (n: number) => Math.round(n * 1000) / 1000;
/** A way along the axes, as arrows with corners go. */
const elbow = (a: Point, b: Point): Point[] => {
	if (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1) return [a, b];
	if (Math.abs(b.x - a.x) > Math.abs(b.y - a.y)) return [a, { x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }, b];
	return [a, { x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 }, b];
};

export class ExcalidrawDiagram implements Diagram {
	readonly shapes = Object.entries(SHAPES).map(([id, { label }]) => ({ id, label }));
	readonly pen = true;
	readonly grid = 0;
	readonly pages = undefined;
	page = 0;
	#scene: Scene;
	#indent: string;
	#end: string;

	private constructor(scene: Scene, indent: string, end: string) {
		this.#scene = scene;
		this.#indent = indent;
		this.#end = end;
	}
	static async open(text: string): Promise<ExcalidrawDiagram> {
		const source = text.trim() ? text : EMPTY_EXCALIDRAW;
		const scene = JSON.parse(source) as Scene;
		if (!scene || typeof scene !== 'object' || Array.isArray(scene) || (scene.elements !== undefined && !Array.isArray(scene.elements))) throw new Error('This is not an Excalidraw drawing');
		return new ExcalidrawDiagram(scene, /^\s*\{\r?\n([ \t]+)/.exec(source)?.[1] ?? '', /\s*$/.exec(source)![0]);
	}
	clone(): ExcalidrawDiagram {
		return new ExcalidrawDiagram({ ...this.#scene, elements: [...(this.#scene.elements ?? [])] }, this.#indent, this.#end);
	}
	toString(): string {
		return JSON.stringify(this.#scene, null, this.#indent) + this.#end;
	}
	get background(): string {
		const c = this.#scene.appState?.viewBackgroundColor;
		return c && /^#[\da-f]{3,8}$/i.test(c) ? c : '#ffffff';
	}
	draw(): { svg: string; items: Item[] } {
		return drawScene(this.#scene);
	}

	get #all(): Element[] {
		return this.#scene.elements!;
	}
	#get(id: string | null | undefined): Element | undefined {
		return id ? this.#all.find((e) => e.id === id && !e.isDeleted) : undefined;
	}
	#set(id: string, changes: Partial<Element>): void {
		const at = this.#all.findIndex((e) => e.id === id);
		const e = this.#all[at];
		if (e) this.#all[at] = { ...e, ...changes, version: (e.version ?? 1) + 1, versionNonce: random(), updated: Date.now() };
	}
	#push(e: Partial<Element> & { type: string }): string {
		const id = newId();
		this.#all.push({ id, x: 0, y: 0, width: 0, height: 0, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: random(), version: 1, versionNonce: random(), isDeleted: false, boundElements: null, updated: Date.now(), link: null, locked: false, ...e });
		return id;
	}
	#label(id: string): Element | undefined {
		return this.#all.find((e) => e.type === 'text' && e.containerId === id && !e.isDeleted);
	}
	#points(e: Element): Point[] {
		return (e.points ?? []).map(([x, y]) => ({ x: e.x + x, y: e.y + y }));
	}
	#setWay(id: string, way: readonly Point[], more: Partial<Element> = {}): void {
		const first = way[0]!;
		const box = boxOf(way);
		const e = this.#get(id);
		this.#set(id, { x: round(first.x), y: round(first.y), width: round(box.width), height: round(box.height), points: way.map((p) => [round(p.x - first.x), round(p.y - first.y)]), ...(e?.elbowed && { fixedSegments: null }), ...more });
	}
	#family(e: Element): string {
		return FONTS[e.fontFamily ?? 1] ?? FONTS[2]!;
	}
	/** Puts the text of a shape or arrow back in its middle, in lines that fit. */
	#settle(id: string): void {
		const [holder, label] = [this.#get(id), this.#label(id)];
		if (!holder || !label) return;
		const size = label.fontSize ?? 20;
		const arrow = !!holder.points;
		const room = holder.type === 'ellipse' ? holder.width * Math.SQRT1_2 : holder.type === 'diamond' ? holder.width / 2 : arrow ? Math.max(120, holder.width * 0.7) : holder.width;
		const lines = wrap(label.originalText ?? label.text ?? '', room - (arrow ? 0 : 10), size, this.#family(label));
		const width = Math.max(...lines.map((l) => widthOf(l, size, this.#family(label))));
		const height = lines.length * size * (label.lineHeight ?? 1.25);
		const way = this.#points(holder);
		const half = way.length >> 1;
		const m = !arrow ? middleOf(holder) : way.length % 2 ? way[half]! : { x: (way[half - 1]!.x + way[half]!.x) / 2, y: (way[half - 1]!.y + way[half]!.y) / 2 };
		const free = arrow ? 0 : (room - 10 - width) / 2;
		const x = m.x - width / 2 + (label.textAlign === 'left' ? -free : label.textAlign === 'right' ? free : 0);
		const down = arrow ? 0 : (holder.height - 10 - height) / 2;
		const y = m.y - height / 2 + (label.verticalAlign === 'top' ? -down : label.verticalAlign === 'bottom' ? down : 0);
		this.#set(label.id, { x: round(x), y: round(y), width: round(width), height: round(height), text: lines.join('\n') });
		// A shape grows with its text.
		if (!arrow && holder.type === 'rectangle' && height + 10 > holder.height) {
			this.#set(id, { height: round(height + 10) });
			this.#set(label.id, { y: round(holder.y + 5) });
		}
	}
	/** Lets the arrows on changed shapes follow. `to` tells where a point of the old shape is now. */
	#follow(id: string, before: Box, except: ReadonlySet<string>): void {
		const shape = this.#get(id);
		if (!shape) return;
		for (const e of this.#all.filter((a) => a.points && !a.isDeleted && !except.has(a.id) && (a.startBinding?.elementId === id || a.endBinding?.elementId === id))) {
			const way = this.#points(e);
			const more: Partial<Element> = {};
			for (const [key, at, next, other] of [['startBinding', 0, 1, e.endBinding], ['endBinding', way.length - 1, way.length - 2, e.startBinding]] as const) {
				const binding = e[key];
				if (binding?.elementId !== id || way.length < 2) continue;
				if (binding.fixedPoint || e.elbowed) {
					const p = way[at]!;
					way[at] = { x: shape.x + (before.width ? ((p.x - before.x) / before.width) * shape.width : p.x - before.x), y: shape.y + (before.height ? ((p.y - before.y) / before.height) * shape.height : p.y - before.y) };
				} else {
					const far = way.length === 2 && this.#get(other?.elementId);
					way[at] = borderPoint(shape, shape.type, far ? middleOf(far) : way[next]!, Number(binding.gap) || GAP);
					more[key] = { ...binding, focus: 0 };
					// The other end looks at the middle of this one.
					if (far && !other!.fixedPoint) way[next] = borderPoint(far, far.type, middleOf(shape), Number(other!.gap) || GAP);
				}
			}
			this.#setWay(e.id, e.elbowed ? elbow(way[0]!, way.at(-1)!) : way, more);
			this.#settle(e.id);
		}
	}
	/** With what belongs to them: their text, what lies in a frame, and lines between them. */
	#with(ids: Iterable<string>, lines = true): Set<string> {
		const all = new Set(ids);
		for (const e of this.#all) if (e.frameId && all.has(e.frameId)) all.add(e.id);
		if (lines) for (const e of this.#all) if (e.startBinding && e.endBinding && all.has(e.startBinding.elementId) && all.has(e.endBinding.elementId)) all.add(e.id);
		for (const e of this.#all) if (e.containerId && all.has(e.containerId)) all.add(e.id);
		return all;
	}
	/** Ties an end of an arrow to a shape, or loosens it. */
	#bind(id: string, which: 'start' | 'end', shape: string | undefined): void {
		const key = which === 'start' ? 'startBinding' : 'endBinding';
		const e = this.#get(id)!;
		const old = e[key]?.elementId;
		this.#set(id, { [key]: shape ? { elementId: shape, focus: 0, gap: GAP } : null });
		const now = this.#get(id)!;
		if (old && old !== shape && now.startBinding?.elementId !== old && now.endBinding?.elementId !== old) this.#set(old, { boundElements: (this.#get(old)?.boundElements ?? []).filter((b) => b.id !== id) });
		const bound = this.#get(shape)?.boundElements ?? [];
		if (shape && !bound.some((b) => b.id === id)) this.#set(shape, { boundElements: [...bound, { id, type: 'arrow' }] });
	}
	/** Only these can hold an arrow. */
	#holds(id: string | undefined): Element | undefined {
		const e = this.#get(id);
		return e && !e.points ? e : undefined;
	}

	whole(id: string): string[] {
		const group = this.#get(id)?.groupIds?.at(-1);
		return group ? this.#all.filter((e) => e.groupIds?.includes(group) && !e.isDeleted && !(e.type === 'text' && this.#get(e.containerId))).map((e) => e.id) : [id];
	}
	move(ids: Iterable<string>, dx: number, dy: number): void {
		const moved = this.#with(ids);
		const before = new Map(this.#all.filter((e) => moved.has(e.id)).map((e) => [e.id, e]));
		for (const e of before.values()) this.#set(e.id, { x: round(e.x + dx), y: round(e.y + dy) });
		for (const e of before.values()) {
			if (e.startBinding && !moved.has(e.startBinding.elementId)) this.#bind(e.id, 'start', undefined);
			if (e.endBinding && !moved.has(e.endBinding.elementId)) this.#bind(e.id, 'end', undefined);
			if (!e.points) this.#follow(e.id, e, moved);
		}
	}
	resize(id: string, box: Box): void {
		const e = this.#get(id);
		if (!e) return;
		if (e.points) {
			const old = boxOf(this.#points(e));
			const [kx, ky] = [old.width ? box.width / old.width : 1, old.height ? box.height / old.height : 1];
			this.#setWay(id, this.#points(e).map((p) => ({ x: box.x + (p.x - old.x) * kx, y: box.y + (p.y - old.y) * ky })));
		} else if (e.type === 'text') {
			const k = Math.abs(box.height - e.height) > 0.01 ? box.height / (e.height || 1) : box.width / (e.width || 1);
			this.#set(id, { x: round(box.x), y: round(box.y), width: round(e.width * k), height: round(e.height * k), fontSize: round((e.fontSize ?? 20) * k) });
		} else this.#set(id, { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) });
		this.#settle(id);
		this.#follow(id, e, new Set());
	}
	rotate(id: string, degrees: number): void {
		const angle = round((((degrees % 360) + 360) % 360) * (Math.PI / 180));
		this.#set(id, { angle });
		const label = this.#label(id);
		if (label && !this.#get(id)?.points) this.#set(label.id, { angle });
	}
	setText(id: string, text: string): void {
		const e = this.#get(id);
		if (!e) return;
		if (e.type === 'frame' || e.type === 'magicframe') return this.#set(id, { name: text || null });
		if (e.type === 'text') {
			if (!text.trim()) return this.remove([id]);
			const size = e.fontSize ?? 20;
			const lines = e.autoResize === false ? wrap(text, e.width, size, this.#family(e)) : text.split('\n');
			const width = e.autoResize === false ? e.width : Math.max(...lines.map((l) => widthOf(l, size, this.#family(e))));
			const x = e.x + (e.textAlign === 'center' ? (e.width - width) / 2 : e.textAlign === 'right' ? e.width - width : 0);
			return this.#set(id, { x: round(x), text: lines.join('\n'), originalText: text, width: round(width), height: round(lines.length * size * (e.lineHeight ?? 1.25)) });
		}
		const label = this.#label(id);
		if (!text.trim()) return label && this.remove([label.id]);
		if (label) this.#set(label.id, { text, originalText: text });
		else {
			const made = this.#push({ type: 'text', angle: e.points ? 0 : (e.angle ?? 0), strokeColor: e.strokeColor, groupIds: e.groupIds ?? [], frameId: e.frameId ?? null, text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: 'center', verticalAlign: 'middle', containerId: id, autoResize: true, lineHeight: 1.25 });
			// Right above its shape, below what covers that.
			this.#all.splice(this.#all.findIndex((o) => o.id === id) + 1, 0, this.#all.pop()!);
			this.#set(id, { boundElements: [...(e.boundElements ?? []), { type: 'text', id: made }] });
		}
		this.#settle(id);
	}
	setLook(ids: Iterable<string>, look: Look): void {
		for (const id of ids) {
			const e = this.#get(id);
			if (!e || e.type === 'frame' || e.type === 'magicframe') continue;
			const text = e.type === 'text' ? e : this.#label(id);
			const own: Partial<Element> = {};
			if (e.type !== 'text' && e.type !== 'image') {
				if (look.fill && e.type !== 'arrow') own.backgroundColor = look.fill === 'none' ? 'transparent' : look.fill;
				if (look.fill && colour(e.backgroundColor) === 'none') own.fillStyle = 'solid';
				if (look.stroke) own.strokeColor = look.stroke === 'none' ? 'transparent' : look.stroke;
				if (look.width) own.strokeWidth = look.width;
				if (look.dash) own.strokeStyle = look.dash;
				if (look.start && look.start in HEADS && (e.type === 'line' || e.type === 'arrow')) own.startArrowhead = HEADS[look.start];
				if (look.end && look.end in HEADS && (e.type === 'line' || e.type === 'arrow')) own.endArrowhead = HEADS[look.end];
			}
			if (Object.keys(own).length) this.#set(id, own);
			if (text && look.ink) this.#set(text.id, { strokeColor: look.ink });
			if (text && look.size) {
				this.#set(text.id, { fontSize: look.size });
				if (text === e) this.setText(id, text.originalText ?? text.text ?? '');
				else this.#settle(id);
			}
		}
	}
	add(shape: string, middle: Point): string {
		const { type, width, height } = SHAPES[shape] ?? SHAPES.rectangle!;
		const place = { x: round(middle.x - width / 2), y: round(middle.y - height / 2), width, height };
		if (type === 'text') {
			const id = this.#push({ type, ...place, text: 'Text', originalText: 'Text', fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null, autoResize: true, lineHeight: 1.25 });
			this.setText(id, 'Text');
			return id;
		}
		return this.#push({ type, ...place, ...(type === 'frame' ? { name: null, strokeColor: '#bbb' } : { roundness: type === 'ellipse' ? null : { type: type === 'rectangle' ? 3 : 2 } }) });
	}
	addPen(points: readonly Point[]): string {
		const id = this.#push({ type: 'freedraw', points: [], pressures: [], simulatePressure: true, lastCommittedPoint: null });
		this.#setWay(id, points);
		return id;
	}
	connect(from: End, to: End): string {
		const id = this.#push({ type: 'arrow', roundness: { type: 2 }, points: [], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: 'arrow', elbowed: false });
		this.#setWay(id, [from.point, to.point]);
		this.setEnd(id, 'start', from);
		this.setEnd(id, 'end', to);
		return id;
	}
	setEnd(id: string, which: 'start' | 'end', end: End): void {
		const e = this.#get(id);
		if (!e?.points?.length) return;
		const way = this.#points(e);
		const shape = e.type === 'arrow' ? this.#holds(end.id) : undefined;
		const [at, next] = which === 'start' ? [0, 1] : [way.length - 1, way.length - 2];
		if (e.type === 'arrow') this.#bind(id, which, shape?.id);
		const other = this.#get((which === 'start' ? e.endBinding : e.startBinding)?.elementId);
		way[at] = shape ? borderPoint(shape, shape.type, way.length === 2 && other && other !== shape ? middleOf(other) : way[next]!, GAP) : end.point;
		if (way.length === 2 && other && other !== shape) way[next] = borderPoint(other, other.type, shape ? middleOf(shape) : way[at]!, GAP);
		this.#setWay(id, e.elbowed ? elbow(way[0]!, way.at(-1)!) : way);
		this.#settle(id);
	}
	setBends(id: string, bends: readonly Point[]): void {
		const e = this.#get(id);
		if (!e?.points?.length) return;
		const way = this.#points(e);
		this.#setWay(id, [way[0]!, ...bends, way.at(-1)!]);
		this.#settle(id);
	}
	remove(ids: Iterable<string>): void {
		const gone = new Set(ids);
		for (const e of this.#all) if (e.containerId && gone.has(e.containerId)) gone.add(e.id);
		this.#scene.elements = this.#all.filter((e) => !gone.has(e.id));
		for (const e of [...this.#all]) {
			const changes: Partial<Element> = {};
			if (e.boundElements?.some((b) => gone.has(b.id))) changes.boundElements = e.boundElements.filter((b) => !gone.has(b.id));
			if (gone.has(e.startBinding?.elementId ?? '')) changes.startBinding = null;
			if (gone.has(e.endBinding?.elementId ?? '')) changes.endBinding = null;
			if (gone.has(e.frameId ?? '')) changes.frameId = null;
			if (Object.keys(changes).length) this.#set(e.id, changes);
		}
	}
	order(ids: Iterable<string>, to: 'front' | 'back'): void {
		const all = this.#with(ids, false);
		// Their place in the list counts; Excalidraw makes new marks for the order from that.
		const chosen = this.#all.filter((e) => all.has(e.id)).map(({ index: _, ...e }) => e as Element);
		const rest = this.#all.filter((e) => !all.has(e.id));
		this.#scene.elements = to === 'front' ? [...rest, ...chosen] : [...chosen, ...rest];
	}
	copy(ids: Iterable<string>): Clip {
		const all = this.#with(ids);
		const elements = this.#all.filter((e) => all.has(e.id));
		const files = Object.fromEntries(Object.entries(this.#scene.files ?? {}).filter(([id]) => elements.some((e) => e.fileId === id)));
		return { kind: 'excalidraw', content: JSON.stringify({ elements, files }) };
	}
	paste(clip: Clip, dx: number, dy: number): string[] {
		if (clip.kind !== 'excalidraw') return [];
		const { elements = [], files = {} } = JSON.parse(clip.content) as Scene;
		const ids = new Map(elements.map((e) => [e.id, newId()]));
		const groups = new Map<string, string>();
		const group = (g: string) => groups.get(g) ?? (groups.set(g, newId()), groups.get(g)!);
		const bound = (b: Element['startBinding']) => (b && ids.has(b.elementId) ? { ...b, elementId: ids.get(b.elementId)! } : null);
		this.#scene.files = { ...this.#scene.files, ...files };
		for (const { index: _, ...e } of elements)
			this.#all.push({ ...(e as Element), id: ids.get(e.id as string)!, x: round((e.x as number) + dx), y: round((e.y as number) + dy), seed: random(), version: 1, versionNonce: random(), updated: Date.now(), groupIds: ((e.groupIds as string[] | undefined) ?? []).map(group), frameId: ids.get((e.frameId as string) ?? '') ?? null, ...(e.type === 'text' && { containerId: ids.get((e.containerId as string) ?? '') ?? null }), boundElements: ((e.boundElements as Element['boundElements']) ?? []).filter((b) => ids.has(b.id)).map((b) => ({ ...b, id: ids.get(b.id)! })), ...(e.points ? { startBinding: bound(e.startBinding as Element['startBinding']), endBinding: bound(e.endBinding as Element['endBinding']) } : {}) });
		return elements.filter((e) => !(e.containerId && ids.has(e.containerId))).map((e) => ids.get(e.id)!);
	}
	addPage(): void {}
	renamePage(): void {}
	removePage(): void {}
}
