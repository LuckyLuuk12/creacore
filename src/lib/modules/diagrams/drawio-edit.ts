import { findAll, findFirst, parseKept, writeKept, type KeptElement } from '#lib/core/xml/xml.ts';
import type { Point } from '#lib/modules/vector/path.ts';
import { cellsOf, drawPage, inflate, labelOf, type Cell } from './drawio';
import { newId, type Clip, type Diagram, type End, type Head, type Item, type Look } from './edit';
import { colour, esc, num, widthOf, type Box } from './shapes';

/** Changes diagrams.net (draw.io) files. Everything that is not touched stays as it was written. */

const WRAP = 'whiteSpace=wrap;html=1;';
const SHAPES: Record<string, { label: string; style: string; width: number; height: number; text?: string }> = {
	rectangle: { label: 'Rectangle', style: `rounded=0;${WRAP}`, width: 120, height: 60 },
	ellipse: { label: 'Ellipse', style: `ellipse;${WRAP}`, width: 120, height: 80 },
	diamond: { label: 'Diamond', style: `rhombus;${WRAP}`, width: 120, height: 80 },
	text: { label: 'Text', style: 'text;html=1;align=center;verticalAlign=middle;resizable=0;points=[];autosize=1;strokeColor=none;fillColor=none;', width: 60, height: 30, text: 'Text' },
	rounded: { label: 'Rounded Rectangle', style: `rounded=1;${WRAP}`, width: 120, height: 60 },
	container: { label: 'Container', style: `swimlane;${WRAP}`, width: 200, height: 160, text: 'Title' },
	cylinder: { label: 'Database', style: `shape=cylinder3;${WRAP}boundedLbl=1;backgroundOutline=1;size=15;`, width: 60, height: 80 },
	document: { label: 'Document', style: `shape=document;${WRAP}boundedLbl=1;`, width: 120, height: 80 },
	note: { label: 'Note', style: `shape=note;${WRAP}backgroundOutline=1;darkOpacity=0.05;size=20;`, width: 100, height: 100 },
	process: { label: 'Process', style: `shape=process;${WRAP}backgroundOutline=1;`, width: 120, height: 60 },
	parallelogram: { label: 'Data', style: `shape=parallelogram;perimeter=parallelogramPerimeter;${WRAP}`, width: 120, height: 60 },
	hexagon: { label: 'Hexagon', style: `shape=hexagon;perimeter=hexagonPerimeter2;${WRAP}`, width: 120, height: 80 },
	triangle: { label: 'Triangle', style: `triangle;${WRAP}`, width: 60, height: 80 },
	cloud: { label: 'Cloud', style: `ellipse;shape=cloud;${WRAP}`, width: 120, height: 80 },
	actor: { label: 'Person', style: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;', width: 30, height: 60 }
};
const HEADS: Partial<Record<Head, string>> = { none: 'none', arrow: 'classic', triangle: 'block', circle: 'oval', diamond: 'diamond', bar: 'ERone' };
export const EMPTY_DRAWIO = '<mxfile host="CreaCore">\n  <diagram id="page-1" name="Page-1">\n    <mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0">\n      <root>\n        <mxCell id="0" />\n        <mxCell id="1" parent="0" />\n      </root>\n    </mxGraphModel>\n  </diagram>\n</mxfile>\n';

const element = (name: string, attributes: Record<string, string>, children: KeptElement[] = []): KeptElement => ({ name, attributes, children, text: '', gap: '', tail: '' });
function set(el: KeptElement, attributes: Record<string, string | undefined>): void {
	el.tag = undefined;
	for (const [key, value] of Object.entries(attributes)) {
		if (value === undefined) delete el.attributes[key];
		else el.attributes[key] = value;
	}
}
/** Changes parts of a style; the rest and the order stay. */
export function withStyle(text: string, changes: Record<string, string | undefined>): string {
	const rest = new Map(Object.entries(changes));
	const out: string[] = [];
	for (const part of text.split(';')) {
		if (!part) continue;
		const at = part.indexOf('=');
		const key = at < 0 ? '' : part.slice(0, at);
		if (!key || !(key in changes)) out.push(part);
		else if (rest.get(key) !== undefined) {
			out.push(`${key}=${rest.get(key)}`);
			rest.delete(key);
		}
	}
	for (const [key, value] of rest) if (value !== undefined) out.push(`${key}=${value}`);
	return out.map((p) => `${p};`).join('');
}

interface OpenPage {
	el?: KeptElement;
	model: KeptElement;
	/** The page is compressed in the file; its model gets in once it changes. */
	packed: boolean;
}

export class DrawioDiagram implements Diagram {
	readonly shapes = Object.entries(SHAPES).map(([id, { label }]) => ({ id, label }));
	readonly pen = false;
	page = 0;
	#top: KeptElement;
	#pages: OpenPage[];

	private constructor(top: KeptElement, pages: OpenPage[], page = 0) {
		this.#top = top;
		this.#pages = pages;
		this.page = page;
	}
	static async open(text: string): Promise<DrawioDiagram> {
		const top = parseKept(text.trim() ? text : EMPTY_DRAWIO);
		const root = top.children.at(-1)!;
		if (root.name === 'mxGraphModel') return new DrawioDiagram(top, [{ model: root, packed: false }]);
		const pages = (root.name === 'diagram' ? [root] : findAll(root, 'diagram')) as KeptElement[];
		if (!pages.length) throw new Error('There is no diagram in this file');
		return new DrawioDiagram(
			top,
			await Promise.all(
				pages.map(async (el) => {
					const model = findFirst(el, 'mxGraphModel') as KeptElement | undefined;
					if (model) return { el, model, packed: false };
					const inside = el.text.trim();
					return { el, model: inside ? (parseKept(await inflate(inside)).children.at(-1)!) : emptyModel(), packed: true };
				})
			)
		);
	}
	clone(): DrawioDiagram {
		const copies = new Map<KeptElement, KeptElement>();
		const copy = (el: KeptElement): KeptElement => {
			const next = { ...el, attributes: { ...el.attributes }, children: el.children.map(copy) };
			copies.set(el, next);
			return next;
		};
		const top = copy(this.#top);
		return new DrawioDiagram(top, this.#pages.map((p) => ({ el: p.el && copies.get(p.el), model: copies.get(p.model) ?? copy(p.model), packed: p.packed })), this.page);
	}
	toString(): string {
		return writeKept(this.#top);
	}

	get #now(): OpenPage {
		return this.#pages[Math.min(this.page, this.#pages.length - 1)]!;
	}
	get pages(): string[] | undefined {
		return this.#pages[0]!.el && this.#pages.map((p, i) => p.el!.attributes.name || `Page ${i + 1}`);
	}
	get background(): string {
		const c = colour(this.#now.model.attributes.background);
		return c === 'none' ? '#ffffff' : c;
	}
	get grid(): number {
		const a = this.#now.model.attributes;
		return a.grid === '0' ? 0 : Number(a.gridSize) || 10;
	}
	draw(): { svg: string; items: Item[] } {
		return drawPage(this.#now.model);
	}

	/** The model to change. */
	#open(): KeptElement {
		const page = this.#now;
		if (page.packed && page.el) {
			page.el.children = [page.model];
			page.el.tail = '';
			page.packed = false;
		}
		return page.model;
	}
	get #root(): KeptElement {
		const model = this.#open();
		let root = findFirst(model, 'root') as KeptElement | undefined;
		if (!root) model.children.push((root = element('root', {}, [element('mxCell', { id: '0' }), element('mxCell', { id: '1', parent: '0' })])));
		return root;
	}
	#cells(): Map<string, Cell> {
		return new Map(cellsOf(this.#open()).map((c) => [c.id, c]));
	}
	#geometry(c: Cell): KeptElement {
		let g = findFirst(c.cell, 'mxGeometry') as KeptElement | undefined;
		if (!g) (c.cell as KeptElement).children.push((g = element('mxGeometry', c.edge ? { relative: '1', as: 'geometry' } : { as: 'geometry' })));
		return g;
	}
	#style(c: Cell, changes: Record<string, string | undefined>): void {
		set(c.cell as KeptElement, { style: withStyle(c.cell.attributes.style ?? '', changes) });
	}
	/** Sets or removes a point of a geometry. */
	#point(c: Cell, as: string, p: Point | undefined): void {
		const g = this.#geometry(c);
		const before = g.children.find((e) => e.attributes.as === as);
		if (!p) g.children = g.children.filter((e) => e !== before);
		else if (before) set(before, { x: num(p.x - c.origin.x), y: num(p.y - c.origin.y) });
		else g.children.push(element('mxPoint', { x: num(p.x - c.origin.x), y: num(p.y - c.origin.y), as }));
	}
	#shift(el: KeptElement, dx: number, dy: number): void {
		set(el, { x: num((Number(el.attributes.x) || 0) + dx), y: num((Number(el.attributes.y) || 0) + dy) });
	}
	#under(cells: Map<string, Cell>, c: Cell | undefined, ids: ReadonlySet<string>): boolean {
		for (let p = c && cells.get(c.parent ?? ''); p; p = cells.get(p.parent ?? '')) if (ids.has(p.id)) return true;
		return false;
	}
	/** Without what lies in something else that is chosen, as that goes along by itself. */
	#outer(cells: Map<string, Cell>, ids: Iterable<string>): Cell[] {
		const all = new Set(ids);
		return [...all].map((id) => cells.get(id)).filter((c): c is Cell => !!c && !this.#under(cells, c, all));
	}
	#family(cells: Map<string, Cell>, ids: Iterable<string>): Cell[] {
		const all = new Set(ids);
		return [...cells.values()].filter((c) => all.has(c.id) || this.#under(cells, c, all));
	}
	/** The layer for new things. */
	#layer(cells: Map<string, Cell>): string {
		const layers = [...cells.values()].filter((c) => c.parent !== undefined && cells.get(c.parent)?.parent === undefined && !c.vertex && !c.edge);
		return (layers.find((l) => l.style.locked !== '1') ?? layers[0])?.id ?? '1';
	}
	#append(el: KeptElement): void {
		const root = this.#root;
		el.gap = root.children.at(-1)?.gap ?? '';
		root.children.push(el);
	}

	whole(id: string): string[] {
		const cells = new Map(cellsOf(this.#now.model).map((c) => [c.id, c]));
		let top = id;
		for (let c = cells.get(id); c; c = cells.get(c.parent ?? '')) if (c.style.shape === 'group') top = c.id;
		return [top];
	}
	move(ids: Iterable<string>, dx: number, dy: number): void {
		const cells = this.#cells();
		const chosen = this.#outer(cells, ids);
		const moved = new Set(chosen.map((c) => c.id));
		const goes = (id: string | undefined) => !!id && (moved.has(id) || this.#under(cells, cells.get(id), moved));
		const bends = (c: Cell) => this.#geometry(c).children.find((e) => e.attributes.as === 'points')?.children.forEach((p) => this.#shift(p, dx, dy));
		for (const c of chosen) {
			if (c.edge) {
				bends(c);
				for (const p of this.#geometry(c).children) if (p.attributes.as === 'sourcePoint' || p.attributes.as === 'targetPoint') this.#shift(p, dx, dy);
			} else if (this.#geometry(c).attributes.relative === '1') this.#point(c, 'offset', { x: c.offset.x + dx + c.origin.x, y: c.offset.y + dy + c.origin.y });
			else this.#shift(this.#geometry(c), dx, dy);
		}
		// Lines between things that go together keep their corners.
		for (const c of cells.values()) if (c.edge && !goes(c.id) && goes(c.source) && goes(c.target)) bends(c);
	}
	resize(id: string, box: Box): void {
		const cells = this.#cells();
		const c = cells.get(id);
		if (!c?.vertex) return;
		const [kx, ky] = [c.width ? box.width / c.width : 1, c.height ? box.height / c.height : 1];
		set(this.#geometry(c), { x: num(box.x - c.origin.x), y: num(box.y - c.origin.y), width: num(box.width), height: num(box.height) });
		const inside = (parent: Cell) => {
			if (parent.style.shape !== 'group') return;
			for (const k of cells.values()) {
				if (k.parent !== parent.id || !k.vertex) continue;
				const g = this.#geometry(k);
				if (g.attributes.relative === '1') continue;
				const n = (name: string, by: number) => num((Number(g.attributes[name]) || 0) * by);
				set(g, { x: n('x', kx), y: n('y', ky), width: n('width', kx), height: n('height', ky) });
				inside(k);
			}
		};
		inside(c);
	}
	rotate(id: string, degrees: number): void {
		const c = this.#cells().get(id);
		if (c?.vertex) this.#style(c, { rotation: Math.round(degrees) % 360 ? String(Math.round(degrees)) : undefined });
	}
	setText(id: string, text: string): void {
		const c = this.#cells().get(id);
		if (!c || labelOf(c) === text) return;
		const html = c.style.html === '1' || /^\s*</.test(c.value);
		set(c.holder as KeptElement, { [c.holder === c.cell ? 'value' : 'label']: html ? esc(text).replace(/&quot;/g, '"').replace(/\n/g, '<br>') : text });
		if (c.style.shape !== 'text' || c.style.whiteSpace === 'wrap' || !c.width) return;
		// Text without a box around it is as large as its words.
		const size = Number(c.style.fontSize) || 12;
		const lines = text.split('\n');
		const [width, height] = [Math.ceil(Math.max(20, ...lines.map((l) => widthOf(l, size, 'Helvetica, Arial, sans-serif'))) + 16), Math.ceil(lines.length * size * 1.2 + 14)];
		const middle = (c.style.align ?? 'left') === 'center' ? (c.width - width) / 2 : c.style.align === 'right' ? c.width - width : 0;
		set(this.#geometry(c), { x: num(c.x - c.origin.x + middle), width: String(width), height: String(height) });
	}
	setLook(ids: Iterable<string>, look: Look): void {
		const cells = this.#cells();
		for (const id of ids) {
			const c = cells.get(id);
			if (!c) continue;
			const s: Record<string, string | undefined> = {};
			if (look.fill && !c.edge) s.fillColor = look.fill;
			if (look.stroke) s.strokeColor = look.stroke;
			if (look.ink) s.fontColor = look.ink;
			if (look.width) s.strokeWidth = String(look.width);
			if (look.size) s.fontSize = String(look.size);
			if (look.dash) [s.dashed, s.dashPattern] = look.dash === 'solid' ? [undefined, undefined] : ['1', look.dash === 'dotted' ? '1 3' : undefined];
			if (c.edge && look.start && HEADS[look.start]) [s.startArrow, s.startFill] = [HEADS[look.start], look.start === 'bar' ? '0' : '1'];
			if (c.edge && look.end && HEADS[look.end]) [s.endArrow, s.endFill] = [HEADS[look.end], look.end === 'bar' ? '0' : '1'];
			if (Object.keys(s).length) this.#style(c, s);
		}
	}
	add(shape: string, middle: Point): string {
		const kind = SHAPES[shape] ?? SHAPES.rectangle!;
		const id = newId();
		const grid = this.grid || 1;
		const at = (m: number, size: number) => num(Math.round((m - size / 2) / grid) * grid);
		const geometry = element('mxGeometry', { x: at(middle.x, kind.width), y: at(middle.y, kind.height), width: String(kind.width), height: String(kind.height), as: 'geometry' });
		this.#append(element('mxCell', { id, value: kind.text ?? '', style: kind.style, vertex: '1', parent: this.#layer(this.#cells()) }, [geometry]));
		return id;
	}
	addPen(): string {
		throw new Error('draw.io files have no pen drawings');
	}
	connect(from: End, to: End): string {
		const id = newId();
		const geometry = element('mxGeometry', { relative: '1', as: 'geometry' });
		for (const [end, as] of [[from, 'sourcePoint'], [to, 'targetPoint']] as const) if (!end.id) geometry.children.push(element('mxPoint', { x: num(end.point.x), y: num(end.point.y), as }));
		const attributes: Record<string, string> = { id, value: '', style: `${from.id || to.id ? 'edgeStyle=orthogonalEdgeStyle;' : ''}rounded=0;html=1;`, edge: '1', parent: this.#layer(this.#cells()) };
		if (from.id) attributes.source = from.id;
		if (to.id) attributes.target = to.id;
		this.#append(element('mxCell', attributes, [geometry]));
		return id;
	}
	setEnd(id: string, which: 'start' | 'end', end: End): void {
		const c = this.#cells().get(id);
		if (!c?.edge) return;
		const [attribute, point, style] = which === 'start' ? ['source', 'sourcePoint', 'exit'] : ['target', 'targetPoint', 'entry'];
		this.#style(c, Object.fromEntries(['X', 'Y', 'Dx', 'Dy', 'Perimeter'].map((k) => [style + k, undefined])));
		set(c.cell as KeptElement, { [attribute!]: end.id });
		this.#point(c, point!, end.id ? undefined : end.point);
	}
	setBends(id: string, bends: readonly Point[]): void {
		const c = this.#cells().get(id);
		if (!c?.edge) return;
		const g = this.#geometry(c);
		g.children = g.children.filter((e) => e.attributes.as !== 'points');
		if (bends.length) g.children.push(element('Array', { as: 'points' }, bends.map((p) => element('mxPoint', { x: num(p.x - c.origin.x), y: num(p.y - c.origin.y) }))));
	}
	remove(ids: Iterable<string>): void {
		const cells = this.#cells();
		const gone = new Set(this.#family(cells, ids).map((c) => c.id));
		// Lines go with the shapes they hang on, and their labels with them.
		for (const c of [...cells.values()]) if (c.edge && (gone.has(c.source ?? '') || gone.has(c.target ?? ''))) for (const f of this.#family(cells, [c.id])) gone.add(f.id);
		const elements = new Set([...gone].map((id) => cells.get(id)!.holder));
		this.#root.children = this.#root.children.filter((e) => !elements.has(e));
	}
	order(ids: Iterable<string>, to: 'front' | 'back'): void {
		const cells = this.#cells();
		const elements = new Set(this.#family(cells, ids).map((c) => c.holder as KeptElement));
		const root = this.#root;
		const rest = root.children.filter((e) => !elements.has(e));
		const chosen = root.children.filter((e) => elements.has(e));
		// Behind everything, but after the layers and the things it lies in.
		const parents = new Set(this.#outer(cells, ids).map((c) => cells.get(c.parent ?? '')?.holder));
		const start = Math.max(rest.findLastIndex((e) => parents.has(e)), rest.findLastIndex((e) => e.name === 'mxCell' && !e.attributes.vertex && !e.attributes.edge)) + 1;
		root.children = to === 'front' ? [...rest, ...chosen] : [...rest.slice(0, start), ...chosen, ...rest.slice(start)];
	}
	copy(ids: Iterable<string>): Clip {
		const copy = this.clone();
		const cells = copy.#cells();
		const outer = new Set(copy.#outer(cells, ids));
		const family = copy.#family(cells, ids);
		const inside = new Set(family.map((c) => c.id));
		const ways = new Map(this.draw().items.map((i) => [i.id, i.way]));
		for (const c of family) {
			if (c.edge) {
				const way = ways.get(c.id);
				if (c.source && !inside.has(c.source)) copy.setEnd(c.id, 'start', { point: way?.[0] ?? c.origin });
				if (c.target && !inside.has(c.target)) copy.setEnd(c.id, 'end', { point: way?.at(-1) ?? c.origin });
			}
			if (!outer.has(c)) continue;
			// Out of what it lay in: from here on its places count from the page.
			const g = copy.#geometry(c);
			if (c.edge) {
				for (const p of g.children.flatMap((e) => (e.attributes.as === 'points' ? e.children : e.attributes.as === 'offset' ? [] : [e]))) copy.#shift(p, c.origin.x, c.origin.y);
			} else set(g, { x: num(c.x), y: num(c.y), relative: undefined });
			set(c.cell as KeptElement, { parent: undefined });
		}
		return { kind: 'drawio', content: writeKept(element('cells', {}, family.map((c) => c.holder as KeptElement))) };
	}
	paste(clip: Clip, dx: number, dy: number): string[] {
		if (clip.kind !== 'drawio') return [];
		const layer = this.#layer(this.#cells());
		const added = parseKept(clip.content).children[0]!.children;
		const cellOf = (el: KeptElement) => (el.name === 'mxCell' ? el : (findFirst(el, 'mxCell') as KeptElement));
		const ids = new Map(added.map((el) => [el.attributes.id ?? cellOf(el).attributes.id ?? '', newId()]));
		const tops: string[] = [];
		for (const el of added) {
			const cell = cellOf(el);
			const id = ids.get(el.attributes.id ?? cell.attributes.id ?? '')!;
			set(el, { id });
			if (cell !== el) set(cell, { id: undefined });
			const a = cell.attributes;
			if (a.parent === undefined) tops.push(id);
			set(cell, { parent: ids.get(a.parent ?? '') ?? layer, ...(a.source && { source: ids.get(a.source) }), ...(a.target && { target: ids.get(a.target) }) });
			this.#append(el);
		}
		this.move(tops, dx, dy);
		return tops;
	}

	addPage(name: string): void {
		const last = this.#pages.at(-1)!.el;
		const file = this.#top.children.at(-1)!;
		if (!last || file.name === 'diagram') return;
		const model = emptyModel();
		const el = { ...element('diagram', { id: newId(), name }, [model]), gap: last.gap };
		file.children.splice(file.children.indexOf(last) + 1, 0, el);
		this.#pages.push({ el, model, packed: false });
		this.page = this.#pages.length - 1;
	}
	renamePage(name: string): void {
		const { el } = this.#now;
		if (el) set(el, { name });
	}
	removePage(): void {
		if (this.#pages.length < 2) return;
		const { el } = this.#now;
		const file = this.#top.children.at(-1)!;
		file.children = file.children.filter((e) => e !== el);
		this.#pages = this.#pages.filter((p) => p.el !== el);
		this.page = Math.min(this.page, this.#pages.length - 1);
	}
}

const emptyModel = (): KeptElement => findFirst(parseKept(EMPTY_DRAWIO), 'mxGraphModel') as KeptElement;
