import type { Point } from '#lib/modules/vector/path.ts';
import type { Head, Item } from './edit';
import { arrowHead, boxOf, Bounds, colour, curveThrough, esc, num, roundedLine, textSvg } from './shapes';

/** Draws an Excalidraw file (https://docs.excalidraw.com) as SVG. */

interface Binding {
	elementId: string;
	fixedPoint?: [number, number] | null;
	[key: string]: unknown;
}
export interface Element {
	id: string;
	type: string;
	x: number;
	y: number;
	width: number;
	height: number;
	angle?: number;
	strokeColor?: string;
	backgroundColor?: string;
	fillStyle?: string;
	strokeWidth?: number;
	strokeStyle?: string;
	opacity?: number;
	roundness?: unknown;
	isDeleted?: boolean;
	points?: [number, number][];
	pressures?: number[];
	text?: string;
	fontSize?: number;
	fontFamily?: number;
	lineHeight?: number;
	textAlign?: string;
	containerId?: string | null;
	startArrowhead?: string | null;
	endArrowhead?: string | null;
	fileId?: string;
	name?: string | null;
	polygon?: boolean;
	groupIds?: string[];
	frameId?: string | null;
	locked?: boolean;
	elbowed?: boolean;
	startBinding?: Binding | null;
	endBinding?: Binding | null;
	boundElements?: { id: string; type: string }[] | null;
	originalText?: string;
	autoResize?: boolean;
	version?: number;
	[key: string]: unknown;
}
export interface Scene {
	elements?: Element[];
	[key: string]: unknown;
	appState?: { viewBackgroundColor?: string };
	files?: Record<string, { mimeType?: string; dataURL?: string }>;
}

export const FONTS: Record<number, string> = { 1: "Virgil, 'Segoe Print', 'Comic Sans MS', cursive", 2: 'Helvetica, Arial, sans-serif', 3: "'Cascadia Code', Consolas, monospace", 5: "Excalifont, 'Segoe Print', 'Comic Sans MS', cursive", 6: 'Nunito, Arial, sans-serif', 7: "'Lilita One', Impact, sans-serif", 8: "'Comic Shanns', Consolas, monospace" };
const HEADS: Record<string, [string, boolean]> = { arrow: ['open', true], bar: ['bar', true], dot: ['circle', true], circle: ['circle', true], circle_outline: ['circle', false], triangle: ['triangle', true], triangle_outline: ['triangle', false], diamond: ['diamond', true], diamond_outline: ['diamond', false], crowfoot_many: ['open', true], crowfoot_one: ['bar', true], crowfoot_one_or_many: ['open', true] };

const HEAD_KINDS: Record<string, Head> = { arrow: 'arrow', triangle: 'triangle', triangle_outline: 'triangle', dot: 'circle', circle: 'circle', circle_outline: 'circle', diamond: 'diamond', diamond_outline: 'diamond', bar: 'bar' };
export const excalidrawSvg = (scene: Scene): string => drawScene(scene).svg;

/** The drawing, and what is where in it. Text that belongs to a shape or arrow is part of that. */
export function drawScene(scene: Scene): { svg: string; items: Item[] } {
	const out: Item[] = [];
	const items = (scene.elements ?? []).filter((e) => e && !e.isDeleted && Number.isFinite(e.x) && Number.isFinite(e.y));
	const bounds = new Bounds();
	const patterns = new Map<string, string>();
	let body = '';

	const byId = new Map(items.map((e) => [e.id, e]));
	const labels = new Map(items.filter((e) => e.type === 'text' && e.containerId && byId.has(e.containerId)).map((e) => [e.containerId!, e]));
	const fill = (e: Element): string => {
		const c = colour(e.backgroundColor);
		if (c === 'none' || !e.fillStyle || e.fillStyle === 'solid') return c;
		const id = `${e.fillStyle === 'hachure' ? 'lines' : 'cross'}-${c.replace(/\W/g, '')}`;
		const w = 2;
		patterns.set(id, `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-41)"><path d="M0 4H8${e.fillStyle === 'hachure' ? '' : 'M4 0V8'}" stroke="${c}" stroke-width="${w}"/></pattern>`);
		return `url(#${id})`;
	};

	for (const e of items) {
		const [x, y, w, h] = [e.x, e.y, e.width || 0, e.height || 0];
		const stroke = colour(e.strokeColor, '#1e1e1e');
		const width = e.strokeWidth ?? 2;
		const dash = e.strokeStyle === 'dashed' ? ` stroke-dasharray="${num(8)} ${num(8 + width)}"` : e.strokeStyle === 'dotted' ? ` stroke-dasharray="1.5 ${num(6 + width)}"` : '';
		const look = `fill="${fill(e)}" stroke="${stroke}" stroke-width="${num(width)}" stroke-linecap="round" stroke-linejoin="round"${dash}`;
		const points: Point[] = (e.points ?? []).map(([px, py]) => ({ x: x + px, y: y + py }));
		const middle = points.length ? { x: (Math.min(...points.map((p) => p.x)) + Math.max(...points.map((p) => p.x))) / 2, y: (Math.min(...points.map((p) => p.y)) + Math.max(...points.map((p) => p.y))) / 2 } : { x: x + w / 2, y: y + h / 2 };
		const turn = (p: Point): Point => {
			const [c, s] = [Math.cos(e.angle ?? 0), Math.sin(e.angle ?? 0)];
			return { x: middle.x + (p.x - middle.x) * c - (p.y - middle.y) * s, y: middle.y + (p.x - middle.x) * s + (p.y - middle.y) * c };
		};
		bounds.add(...(points.length ? points : [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]).map(turn));

		let shape = '';
		switch (e.type) {
			case 'rectangle':
			case 'embeddable':
			case 'iframe':
				shape = `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"${e.roundness ? ` rx="${num(Math.min(32, Math.min(w, h) / 4))}"` : ''} ${look}/>`;
				break;
			case 'frame':
			case 'magicframe':
				shape = `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="8" fill="none" stroke="#bbbbbb" stroke-width="2"/>${textSvg([e.name || 'Frame'], x, y - 20, { size: 14, family: 'sans-serif', fill: '#999999', anchor: 'start' })}`;
				bounds.add({ x, y: y - 20 });
				break;
			case 'diamond': {
				const corners = [{ x: x + w / 2, y }, { x: x + w, y: y + h / 2 }, { x: x + w / 2, y: y + h }, { x, y: y + h / 2 }];
				if (!e.roundness) shape = `<path d="M${corners.map((p) => `${num(p.x)} ${num(p.y)}`).join('L')}Z" ${look}/>`;
				else {
					const start = { x: (corners[3]!.x + corners[0]!.x) / 2, y: (corners[3]!.y + corners[0]!.y) / 2 };
					shape = `<path d="${roundedLine([start, ...corners, start], 16)}Z" ${look}/>`;
				}
				break;
			}
			case 'ellipse':
				shape = `<ellipse cx="${num(x + w / 2)}" cy="${num(y + h / 2)}" rx="${num(w / 2)}" ry="${num(h / 2)}" ${look}/>`;
				break;
			case 'line':
			case 'arrow': {
				if (points.length < 2) break;
				const [first, last] = [points[0]!, points.at(-1)!];
				const closed = points.length > 2 && Math.hypot(first.x - last.x, first.y - last.y) < 1;
				const d = e.roundness ? curveThrough(closed ? points.slice(0, -1) : points, closed) : roundedLine(points, 0) + (closed ? 'Z' : '');
				shape = `<path d="${d}" ${e.type === 'arrow' ? look.replace(/fill="[^"]*"/, 'fill="none"') : look}/>`;
				const length = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y), 0);
				const size = Math.min(10 + width * 3, Math.max(4, length / 2));
				const end = e.endArrowhead === undefined && e.type === 'arrow' ? 'arrow' : e.endArrowhead;
				if (end && HEADS[end]) shape += arrowHead(HEADS[end][0], last, points.at(-2)!, size, stroke, width, HEADS[end][1]);
				if (e.startArrowhead && HEADS[e.startArrowhead]) shape += arrowHead(HEADS[e.startArrowhead]![0], first, points[1]!, size, stroke, width, HEADS[e.startArrowhead]![1]);
				break;
			}
			case 'freedraw':
				if (points.length === 1) shape = `<circle cx="${num(x)}" cy="${num(y)}" r="${num(width)}" fill="${stroke}"/>`;
				else if (points.length) shape = `<path d="${curveThrough(points)}" fill="${fill(e)}" stroke="${stroke}" stroke-width="${num(width * 1.8)}" stroke-linecap="round" stroke-linejoin="round"/>`;
				break;
			case 'text': {
				const anchor = e.textAlign === 'center' ? 'middle' : e.textAlign === 'right' ? 'end' : 'start';
				const lines = (e.text ?? '').split('\n');
				// Text in the middle of an arrow stands on the page, not on the line.
				const holder = e.containerId && byId.get(e.containerId);
				shape = textSvg(lines, anchor === 'middle' ? x + w / 2 : anchor === 'end' ? x + w : x, y, { size: e.fontSize ?? 20, family: FONTS[e.fontFamily ?? 1] ?? FONTS[2]!, fill: stroke, anchor, line: e.lineHeight ?? 1.25, halo: holder && holder.type === 'arrow' ? colour(scene.appState?.viewBackgroundColor, '#ffffff') : undefined });
				break;
			}
			case 'image': {
				const data = e.fileId ? scene.files?.[e.fileId]?.dataURL : undefined;
				if (data && /^data:image\//.test(data)) shape = `<image x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" preserveAspectRatio="none" href="${esc(data)}"/>`;
				break;
			}
		}
		if (e.type !== 'text' || labels.get(e.containerId ?? '') !== e) {
			const text = labels.get(e.id) ?? (e.type === 'text' ? e : undefined);
			const line = e.type === 'line' || e.type === 'arrow';
			const frame = e.type === 'frame' || e.type === 'magicframe';
			const head = (h: string | null | undefined): Head => (h ? (HEAD_KINDS[h] ?? 'other') : 'none');
			out.push({
				id: e.id,
				kind: line ? 'line' : e.type === 'text' ? 'text' : 'shape',
				...(points.length ? boxOf(points) : { x, y, width: w, height: h }),
				angle: ((e.angle ?? 0) * 180) / Math.PI,
				way: points.length ? points.map(turn) : undefined,
				bends: line && !e.elbowed ? points.slice(1, -1) : undefined,
				text: frame ? (e.name ?? '') : ['line', 'freedraw', 'image'].includes(e.type) ? undefined : (text?.originalText ?? text?.text ?? ''),
				label: text && { x: text.x, y: text.y, width: text.width, height: text.height },
				solid: e.type === 'image' || (colour(e.backgroundColor) !== 'none' && e.type !== 'arrow'),
				resizable: !line || !!e.angle,
				locked: !!e.locked,
				look: frame
					? {}
					: {
							fill: ['text', 'arrow', 'image'].includes(e.type) ? undefined : colour(e.backgroundColor),
							stroke: e.type === 'text' || e.type === 'image' ? undefined : stroke,
							ink: text ? colour(text.strokeColor, '#1e1e1e') : undefined,
							width: e.type === 'text' || e.type === 'image' ? undefined : width,
							dash: e.type === 'text' || e.type === 'image' || e.type === 'freedraw' ? undefined : e.strokeStyle === 'dashed' ? 'dashed' : e.strokeStyle === 'dotted' ? 'dotted' : 'solid',
							size: text?.fontSize,
							start: line ? head(e.startArrowhead) : undefined,
							end: line ? head(e.endArrowhead === undefined && e.type === 'arrow' ? 'arrow' : e.endArrowhead) : undefined
						}
			});
		}
		if (!shape) continue;
		const extra = `${e.angle ? ` transform="rotate(${num((e.angle * 180) / Math.PI)} ${num(middle.x)} ${num(middle.y)})"` : ''}${(e.opacity ?? 100) < 100 ? ` opacity="${num((e.opacity ?? 100) / 100)}"` : ''}`;
		body += extra ? `<g${extra}>${shape}</g>\n` : `${shape}\n`;
	}
	const svg = bounds.svg((patterns.size ? `<defs>${[...patterns.values()].join('')}</defs>\n` : '') + body, 20);
	return { svg, items: out };
}
