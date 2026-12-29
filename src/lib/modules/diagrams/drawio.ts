import { htmlText } from '#lib/core/html/html-text.ts';
import { decodeEntities, findAll, findFirst, parseXml, type XmlElement } from '#lib/core/xml/xml.ts';
import type { Point } from '#lib/modules/vector/path.ts';
import type { Dash, Head, Item } from './edit';
import { arrowHead, borderPoint, boxOf, Bounds, colour, curveThrough, esc, num, roundedLine, textSvg, widthOf, wrap } from './shapes';

/** Reads diagrams.net (draw.io) files and draws their pages as SVG. */

export interface Page {
	name: string;
	model: XmlElement;
}

export async function inflate(text: string): Promise<string> {
	const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
	return decodeURIComponent(await new Response(stream).text());
}

export async function readPages(text: string): Promise<Page[]> {
	if (!text.trim()) return [];
	const root = parseXml(text.trim());
	if (root.name === 'mxGraphModel') return [{ name: 'Page 1', model: root }];
	const pages = root.name === 'diagram' ? [root] : findAll(root, 'diagram');
	return Promise.all(
		pages.map(async (page, i) => {
			const model = findFirst(page, 'mxGraphModel') ?? parseXml(await inflate(page.text.trim()));
			return { name: page.attributes.name || `Page ${i + 1}`, model };
		})
	);
}

export interface Cell {
	/** The element with its id and label, and the one with the rest; mostly the same. */
	holder: XmlElement;
	cell: XmlElement;
	/** Where the space in which it lies begins. */
	origin: Point;
	id: string;
	parent?: string;
	value: string;
	style: Record<string, string>;
	vertex: boolean;
	edge: boolean;
	source?: string;
	target?: string;
	/** Absolute. */
	x: number;
	y: number;
	width: number;
	height: number;
	relative: boolean;
	points: Point[];
	from?: Point;
	to?: Point;
	offset: Point;
	hidden: boolean;
}

export function styleOf(text = ''): Record<string, string> {
	const out: Record<string, string> = {};
	for (const part of text.split(';')) {
		if (!part) continue;
		const at = part.indexOf('=');
		if (at < 0) out.shape ??= part;
		else out[part.slice(0, at)] = part.slice(at + 1);
	}
	return out;
}

/** A label written in HTML, as lines of text. */
export function labelLines(value: string, html: boolean): string {
	if (!html || !/[<&]/.test(value)) return value.replace(/\r/g, '');
	const text = htmlText(value.replace(/\s*\n\s*/g, ' '), {
		tag: (name, closing) => (name === 'li' ? (closing ? '' : '\n• ') : /^(br|hr|div|p|h\d|ul|ol|table|tr)$/.test(name) ? '\n' : '')
	});
	return decodeEntities(text)
		.replace(/\u00a0/g, ' ')
		.replace(/[ \t]*\n[ \t]*/g, '\n')
		.replace(/\n{2,}/g, '\n')
		.trim();
}

export function cellsOf(model: XmlElement): Cell[] {
	const root = findFirst(model, 'root') ?? model;
	const cells: Cell[] = [];
	for (const el of root.children) {
		// Cells with own data are wrapped in an element that holds their label and id.
		const cell = el.name === 'mxCell' ? el : findFirst(el, 'mxCell');
		if (!cell) continue;
		const a = cell.attributes;
		const g = findFirst(cell, 'mxGeometry');
		const n = (name: string) => Number(g?.attributes[name] ?? 0) || 0;
		const point = (p: XmlElement | undefined): Point | undefined => p && { x: Number(p.attributes.x ?? 0) || 0, y: Number(p.attributes.y ?? 0) || 0 };
		const as = (name: string) => g?.children.find((c) => c.attributes.as === name);
		cells.push({
			holder: el,
			cell,
			origin: { x: 0, y: 0 },
			id: el.attributes.id ?? a.id ?? '',
			parent: a.parent,
			value: el === cell ? (a.value ?? '') : (el.attributes.label ?? ''),
			style: styleOf(a.style),
			vertex: a.vertex === '1',
			edge: a.edge === '1',
			source: a.source,
			target: a.target,
			x: n('x'),
			y: n('y'),
			width: n('width'),
			height: n('height'),
			relative: g?.attributes.relative === '1',
			points: (as('points')?.children ?? []).map((p) => point(p)!),
			from: point(as('sourcePoint')),
			to: point(as('targetPoint')),
			offset: point(as('offset')) ?? { x: 0, y: 0 },
			hidden: a.visible === '0'
		});
	}
	const byId = new Map(cells.map((c) => [c.id, c]));
	const done = new Set<Cell>();
	const place = (c: Cell, depth = 0) => {
		if (done.has(c) || depth > 50) return;
		done.add(c);
		const parent = c.parent === undefined ? undefined : byId.get(c.parent);
		if (!parent) return;
		place(parent, depth + 1);
		if (parent.hidden || (parent.vertex && parent.style.collapsed === '1')) c.hidden = true;
		if (!parent.vertex) return;
		c.origin = { x: parent.x, y: parent.y };
		const move = (p: Point) => ((p.x += parent.x), (p.y += parent.y));
		if (c.edge) {
			c.points.forEach(move);
			if (c.from) move(c.from);
			if (c.to) move(c.to);
		} else if (c.relative) {
			c.x = parent.x + c.x * parent.width + c.offset.x;
			c.y = parent.y + c.y * parent.height + c.offset.y;
			c.relative = false;
		} else move(c);
	};
	cells.forEach((c) => place(c));
	return cells.filter((c) => !c.hidden);
}

const center = (c: Cell): Point => ({ x: c.x + c.width / 2, y: c.y + c.height / 2 });

const border = (c: Cell, towards: Point): Point => borderPoint(c, c.style.shape, towards);

/** The way of a line between two shapes, along the axes when the diagram asks for that. */
function route(edge: Cell, source: Cell | undefined, target: Cell | undefined): Point[] {
	const s = edge.style;
	const fixed = (c: Cell | undefined, x?: string, y?: string, dx?: string, dy?: string): Point | undefined => (c && x !== undefined && y !== undefined && x !== '' && y !== '' ? { x: c.x + c.width * Number(x) + (Number(dx) || 0), y: c.y + c.height * Number(y) + (Number(dy) || 0) } : undefined);
	let start = fixed(source, s.exitX, s.exitY, s.exitDx, s.exitDy) ?? (source ? undefined : (edge.from ?? { x: 0, y: 0 }));
	let end = fixed(target, s.entryX, s.entryY, s.entryDx, s.entryDy) ?? (target ? undefined : (edge.to ?? { x: 0, y: 0 }));
	const middle = edge.points;
	if (!/orthogonal|elbow|entityRelation|isometric/i.test(s.edgeStyle ?? '')) {
		start ??= border(source!, middle[0] ?? end ?? center(target!));
		end ??= border(target!, middle.at(-1) ?? start);
		return [start, ...middle, end];
	}
	// Leaves from the side that faces the next point, straight on.
	const side = (c: Cell, to: Point): { p: Point; across: boolean } => {
		const inX = to.x >= c.x && to.x <= c.x + c.width;
		const inY = to.y >= c.y && to.y <= c.y + c.height;
		const m = center(c);
		const across = inY && !inX ? true : inX && !inY ? false : Math.abs(to.x - m.x) - c.width / 2 > Math.abs(to.y - m.y) - c.height / 2;
		return across ? { p: { x: to.x > m.x ? c.x + c.width : c.x, y: inY ? to.y : m.y }, across } : { p: { x: inX ? to.x : m.x, y: to.y > m.y ? c.y + c.height : c.y }, across };
	};
	const goesAcross = (c: Cell | undefined, p: Point) => !!c && (Math.abs(p.x - c.x) < 1 || Math.abs(p.x - c.x - c.width) < 1);
	const a = start ? { p: start, across: goesAcross(source, start) || (!source && Math.abs((middle[0] ?? end ?? center(target!)).x - start.x) > Math.abs((middle[0] ?? end ?? center(target!)).y - start.y)) } : side(source!, middle[0] ?? end ?? center(target!));
	const b = end ? { p: end, across: goesAcross(target, end) || (!target && a.across) } : side(target!, middle.at(-1) ?? a.p);
	const out = [a.p];
	let across = a.across;
	for (const p of middle) {
		const last = out.at(-1)!;
		if (Math.abs(last.x - p.x) > 1 && Math.abs(last.y - p.y) > 1) out.push(across ? { x: p.x, y: last.y } : { x: last.x, y: p.y });
		else across = !across;
		out.push(p);
		if (Math.abs(last.x - p.x) > 1 && Math.abs(last.y - p.y) > 1) continue;
	}
	const last = out.at(-1)!;
	if (Math.abs(last.x - b.p.x) > 1 && Math.abs(last.y - b.p.y) > 1) {
		if (middle.length || across !== b.across) out.push(b.across ? { x: last.x, y: b.p.y } : { x: b.p.x, y: last.y });
		else if (across) out.push({ x: (last.x + b.p.x) / 2, y: last.y }, { x: (last.x + b.p.x) / 2, y: b.p.y });
		else out.push({ x: last.x, y: (last.y + b.p.y) / 2 }, { x: b.p.x, y: (last.y + b.p.y) / 2 });
	}
	out.push(b.p);
	return out;
}

function along(points: readonly Point[], part: number): Point {
	const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
	let rest = lengths.reduce((a, b) => a + b, 0) * Math.min(1, Math.max(0, part));
	for (let i = 0; i < lengths.length; i++) {
		if (rest <= lengths[i]! || i === lengths.length - 1) {
			const k = lengths[i] ? rest / lengths[i]! : 0;
			return { x: points[i]!.x + (points[i + 1]!.x - points[i]!.x) * k, y: points[i]!.y + (points[i + 1]!.y - points[i]!.y) * k };
		}
		rest -= lengths[i]!;
	}
	return points[0]!;
}

const HEADS: Record<string, string> = { classic: 'classic', classicThin: 'classic', block: 'triangle', blockThin: 'triangle', open: 'open', openThin: 'open', oval: 'circle', diamond: 'diamond', diamondThin: 'diamond', ERone: 'bar', ERmandOne: 'bar', ERmany: 'open', ERoneToMany: 'open', ERzeroToMany: 'open', ERzeroToOne: 'circle', dash: 'bar', cross: 'bar' };

export const labelOf = (c: Cell): string => labelLines(c.value, c.style.html === '1' || /^\s*</.test(c.value));

function outline(c: Cell, look: string, stroke: string): string {
	const { x, y, width: w, height: h, style: s } = c;
	const poly = (points: [number, number][]) => `<path d="M${points.map(([px, py]) => `${num(x + px * w)} ${num(y + py * h)}`).join('L')}Z" ${look}/>`;
	const p = (px: number, py: number) => `${num(x + px)} ${num(y + py)}`;
	switch (s.shape) {
		case 'text':
		case 'group':
		case 'edgeLabel':
			return s.fillColor || s.strokeColor ? `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" ${look}/>` : '';
		case 'ellipse':
		case 'mxgraph.flowchart.start_2':
			return `<ellipse cx="${num(x + w / 2)}" cy="${num(y + h / 2)}" rx="${num(w / 2)}" ry="${num(h / 2)}" ${look}/>${s.double === '1' ? `<ellipse cx="${num(x + w / 2)}" cy="${num(y + h / 2)}" rx="${num(w / 2 - 4)}" ry="${num(h / 2 - 4)}" fill="none" stroke="${stroke}"/>` : ''}`;
		case 'doubleEllipse':
			return outline({ ...c, style: { ...s, shape: 'ellipse', double: '1' } }, look, stroke);
		case 'rhombus':
			return poly([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]);
		case 'triangle':
			return poly(s.direction === 'north' ? [[0.5, 0], [1, 1], [0, 1]] : s.direction === 'south' ? [[0, 0], [1, 0], [0.5, 1]] : s.direction === 'west' ? [[1, 0], [1, 1], [0, 0.5]] : [[0, 0], [1, 0.5], [0, 1]]);
		case 'hexagon':
			return poly([[0.2, 0], [0.8, 0], [1, 0.5], [0.8, 1], [0.2, 1], [0, 0.5]]);
		case 'parallelogram':
			return poly([[0.2, 0], [1, 0], [0.8, 1], [0, 1]]);
		case 'trapezoid':
			return poly([[0.2, 0], [0.8, 0], [1, 1], [0, 1]]);
		case 'step':
			return poly([[0, 0], [0.8, 0], [1, 0.5], [0.8, 1], [0, 1], [0.2, 0.5]]);
		case 'process':
			return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" ${look}/><path d="M${p(w * 0.1, 0)}v${num(h)}M${p(w * 0.9, 0)}v${num(h)}" stroke="${stroke}" fill="none"/>`;
		case 'line':
			return `<path d="M${p(0, h / 2)}h${num(w)}" ${look}/>`;
		case 'cylinder':
		case 'cylinder2':
		case 'cylinder3':
		case 'datastore': {
			const r = Math.min(h / 4, Number(s.size) || 15);
			return `<path d="M${p(0, r)}A${num(w / 2)} ${num(r)} 0 0 1 ${p(w, r)}V${num(y + h - r)}A${num(w / 2)} ${num(r)} 0 0 1 ${p(0, h - r)}Z" ${look}/><path d="M${p(0, r)}A${num(w / 2)} ${num(r)} 0 0 0 ${p(w, r)}" fill="none" stroke="${stroke}"/>`;
		}
		case 'document':
			return `<path d="M${p(0, 0)}h${num(w)}V${num(y + h * 0.85)}Q${p(w * 0.75, h * 0.7)} ${p(w / 2, h * 0.85)}T${p(0, h * 0.85)}Z" ${look}/>`;
		case 'note':
		case 'note2':
		case 'card': {
			const f = Math.min(w, h, Number(s.size) || 20);
			return `<path d="M${p(0, 0)}H${num(x + w - f)}L${p(w, f)}V${num(y + h)}H${num(x)}Z" ${look}/>${s.shape === 'card' ? '' : `<path d="M${p(w - f, 0)}V${num(y + f)}H${num(x + w)}" fill="none" stroke="${stroke}"/>`}`;
		}
		case 'cloud':
			return `<path d="M${p(w * 0.25, h * 0.25)}C${p(w * 0.05, h * 0.25)} ${p(0, h * 0.5)} ${p(w * 0.16, h * 0.55)}C${p(0, h * 0.66)} ${p(w * 0.18, h * 0.9)} ${p(w * 0.31, h * 0.8)}C${p(w * 0.4, h)} ${p(w * 0.7, h)} ${p(w * 0.8, h * 0.8)}C${p(w, h * 0.8)} ${p(w, h * 0.6)} ${p(w * 0.875, h * 0.5)}C${p(w, h * 0.3)} ${p(w * 0.8, h * 0.1)} ${p(w * 0.625, h * 0.2)}C${p(w * 0.5, h * 0.05)} ${p(w * 0.3, h * 0.05)} ${p(w * 0.25, h * 0.25)}Z" ${look}/>`;
		case 'umlActor':
		case 'actor':
			return `<circle cx="${num(x + w / 2)}" cy="${num(y + h / 8)}" r="${num(Math.min(w / 2, h / 8))}" ${look}/><path d="M${p(w / 2, h / 4)}V${num(y + h * 0.66)}M${p(0, h / 3)}H${num(x + w)}M${p(0, h)}L${p(w / 2, h * 0.66)}L${p(w, h)}" ${look.replace(/fill="[^"]*"/, 'fill="none"')}/>`;
		case 'image': {
			const image = s.image?.replace(/^data:image\/([\w+.-]+),(?!.*%)/, 'data:image/$1;base64,');
			return image && /^data:image\//.test(image) ? `<image x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"${s.imageAspect === '0' ? ' preserveAspectRatio="none"' : ''} href="${esc(image)}"/>` : `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="none" stroke="#999999" stroke-dasharray="4 4"/>`;
		}
		case 'swimlane': {
			const size = Number(s.startSize ?? 23) || 0;
			const body = colour(s.swimlaneFillColor);
			const [hw, hh] = s.horizontal === '0' ? [size, h] : [w, size];
			return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="${body}" stroke="${stroke}"/><rect x="${num(x)}" y="${num(y)}" width="${num(hw)}" height="${num(hh)}" ${look}/>`;
		}
	}
	const radius = s.rounded === '1' ? (s.absoluteArcSize === '1' ? (Number(s.arcSize) || 20) / 2 : (Math.min(w, h) * (Number(s.arcSize) || 15)) / 100) : 0;
	return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"${radius ? ` rx="${num(radius)}"` : ''} ${look}/>`;
}

const HEAD_KINDS: Record<string, Head> = { classic: 'arrow', open: 'arrow', triangle: 'triangle', circle: 'circle', diamond: 'diamond', bar: 'bar' };
export const pageSvg = (page: Page): string => drawPage(page.model).svg;

/** The drawing, and what is where in it. */
export function drawPage(model: XmlElement): { svg: string; items: Item[] } {
	const cells = cellsOf(model);
	const byId = new Map(cells.map((c) => [c.id, c]));
	const bounds = new Bounds();
	const ways = new Map<Cell, Point[]>();
	const background = colour(model.attributes.background);
	let body = '';
	const items: Item[] = [];
	let words: Item['label'];

	const label = (c: Cell, box: { x: number; y: number; width: number; height: number }, onLine = false) => {
		const s = c.style;
		const text = labelOf(c);
		if (!text || s.noLabel === '1') return '';
		const size = Number(s.fontSize) || (onLine ? 11 : 12);
		const flags = Number(s.fontStyle) || 0;
		const family = `${(s.fontFamily ?? 'Helvetica').replace(/[^\w\s,-]/g, '')}, Arial, sans-serif`;
		const lines = onLine || s.whiteSpace !== 'wrap' ? text.split('\n') : wrap(text, box.width - 8, size, family, !!(flags & 1));
		const high = lines.length * size * 1.2;
		const align = onLine ? 'center' : (s.align ?? (s.shape === 'text' ? 'left' : 'center'));
		const vertical = onLine ? 'middle' : (s.verticalAlign ?? (s.shape === 'swimlane' ? 'middle' : 'middle'));
		const pad = 4 + (Number(s.spacing) || 0) / 2;
		const [left, top] = [Number(s.spacingLeft) || 0, Number(s.spacingTop) || 0];
		let x = align === 'left' ? box.x + pad + left : align === 'right' ? box.x + box.width - pad - (Number(s.spacingRight) || 0) : box.x + box.width / 2;
		let y = vertical === 'top' ? box.y + pad + top : vertical === 'bottom' ? box.y + box.height - high - pad - (Number(s.spacingBottom) || 0) : box.y + (box.height - high) / 2;
		// Beside the shape, as with icons.
		if (s.verticalLabelPosition === 'bottom') y = box.y + box.height + 4;
		if (s.verticalLabelPosition === 'top') y = box.y - high - 4;
		let anchor: 'start' | 'middle' | 'end' = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
		if (s.labelPosition === 'right') [x, anchor] = [box.x + box.width + 4, 'start'];
		if (s.labelPosition === 'left') [x, anchor] = [box.x - 4, 'end'];
		const wide = Math.max(...lines.map((l) => widthOf(l, size, family)));
		const from = anchor === 'middle' ? x - wide / 2 : anchor === 'end' ? x - wide : x;
		bounds.add({ x: from, y }, { x: from + wide, y: y + high });
		words = { x: from, y, width: wide, height: high };
		return textSvg(lines, x, y, { size, family, fill: colour(s.fontColor, '#000000'), anchor, bold: !!(flags & 1), italic: !!(flags & 2), underline: !!(flags & 4), halo: onLine ? (background === 'none' ? '#ffffff' : background) : undefined });
	};

	const layerLocked = (c: Cell) => {
		for (let p = byId.get(c.parent ?? ''); p; p = byId.get(p.parent ?? '')) if (p.style.locked === '1') return true;
		return false;
	};
	for (const c of cells) {
		const s = c.style;
		const stroke = colour(s.strokeColor, s.shape === 'text' ? 'none' : '#000000');
		const width = Number(s.strokeWidth) || 1;
		const pattern = (s.dashPattern ?? '3 3').split(/\s+/).map((n) => (Number(n) || 1) * width).join(' ');
		const line = `stroke="${stroke}" stroke-width="${num(width)}"${s.dashed === '1' ? ` stroke-dasharray="${pattern}"` : ''} stroke-linejoin="round"`;
		let shape = '';
		let way: Point[] | undefined;
		let onLine = false;
		words = undefined;
		if (c.edge) {
			const [source, target] = [byId.get(c.source ?? ''), byId.get(c.target ?? '')];
			if ((!source && !c.from) || (!target && !c.to)) continue;
			way = route(c, source, target);
			ways.set(c, way);
			bounds.add(...way);
			shape = `<path d="${s.curved === '1' ? curveThrough(way) : roundedLine(way, s.rounded === '1' ? 10 : 0)}" fill="none" ${line}/>`;
			const size = 6 + 2 * width;
			const [end, start] = [HEADS[s.endArrow ?? 'classic'], HEADS[s.startArrow ?? 'none']];
			if (end) shape += arrowHead(end, way.at(-1)!, way.at(-2)!, s.endSize ? Number(s.endSize) + width : size, stroke, width, s.endFill !== '0');
			if (start) shape += arrowHead(start, way[0]!, way[1]!, s.startSize ? Number(s.startSize) + width : size, stroke, width, s.startFill !== '0');
			if (c.value) {
				const p = along(way, 0.5 + c.x / 2);
				shape += label(c, { x: p.x + c.offset.x, y: p.y + c.offset.y, width: 0, height: 0 }, true);
			}
		} else if (c.vertex) {
			const owner = c.relative ? ways.get(byId.get(c.parent ?? '')!) : undefined;
			if (owner) {
				onLine = true;
				const p = along(owner, 0.5 + c.x / 2);
				shape = label(c, { x: p.x + c.offset.x, y: p.y + c.offset.y, width: 0, height: 0 }, true);
			} else {
				bounds.add({ x: c.x, y: c.y }, { x: c.x + c.width, y: c.y + c.height });
				const fill = colour(s.fillColor, s.shape === 'text' || s.shape === 'line' ? 'none' : '#ffffff');
				shape = outline(c, `fill="${fill}" ${line}`, stroke);
				const head = Number(s.startSize ?? 23) || 0;
				shape += label(c, s.shape === 'swimlane' ? { x: c.x, y: c.y, width: s.horizontal === '0' ? head : c.width, height: s.horizontal === '0' ? c.height : head } : c);
			}
		}
		if (c.edge || c.vertex) {
			const kind = c.edge ? 'line' : onLine || s.shape === 'text' || s.shape === 'edgeLabel' ? 'text' : 'shape';
			const head = (name: string): Head => (name === 'none' ? 'none' : (HEAD_KINDS[HEADS[name] ?? ''] ?? 'other'));
			const box = onLine && words ? words : way ? boxOf(way) : { x: c.x, y: c.y, width: c.width, height: c.height };
			const dash: Dash = s.dashed !== '1' ? 'solid' : /^1 /.test(s.dashPattern ?? '') ? 'dotted' : 'dashed';
			items.push({
				id: c.id,
				kind,
				...box,
				angle: c.edge ? 0 : Number(s.rotation) || 0,
				way,
				bends: c.edge ? c.points : undefined,
				text: labelOf(c),
				label: words,
				solid: s.fillColor !== 'none' && s.shape !== 'group' && kind === 'shape',
				resizable: c.vertex && !onLine && !c.relative,
				locked: s.locked === '1' || layerLocked(c),
				look: {
					fill: c.edge ? undefined : colour(s.fillColor, kind === 'text' ? 'none' : '#ffffff'),
					stroke: onLine ? undefined : stroke,
					ink: colour(s.fontColor, '#000000'),
					width: onLine ? undefined : width,
					dash: onLine ? undefined : dash,
					size: Number(s.fontSize) || (c.edge || onLine ? 11 : 12),
					start: c.edge ? head(s.startArrow ?? 'none') : undefined,
					end: c.edge ? head(s.endArrow ?? 'classic') : undefined
				}
			});
		}
		if (!shape) continue;
		const turn = Number(s.rotation) || 0;
		const m = center(c);
		const extra = `${turn && !c.edge ? ` transform="rotate(${num(turn)} ${num(m.x)} ${num(m.y)})"` : ''}${s.opacity && Number(s.opacity) < 100 ? ` opacity="${num(Number(s.opacity) / 100)}"` : ''}`;
		body += extra ? `<g${extra}>${shape}</g>\n` : `${shape}\n`;
	}
	return { svg: bounds.svg(body), items };
}
