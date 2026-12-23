import type { Point } from '#lib/modules/vector/path.ts';
import type { Box } from './shapes';

/** What draw.io and Excalidraw files have in common for the editor. All places are in the drawing's own measure. */

export type Dash = 'solid' | 'dashed' | 'dotted';
/** `other` is one that is only shown. */
export type Head = 'none' | 'arrow' | 'triangle' | 'circle' | 'diamond' | 'bar' | 'other';
/** What is missing does not go for the item. */
export interface Look {
	fill?: string;
	stroke?: string;
	/** Colour of the text. */
	ink?: string;
	width?: number;
	dash?: Dash;
	/** Of the text. */
	size?: number;
	start?: Head;
	end?: Head;
}
export interface Item extends Box {
	id: string;
	kind: 'shape' | 'line' | 'text';
	/** In degrees. */
	angle: number;
	/** The line as drawn. */
	way?: Point[];
	/** The corners that someone gave a line; undefined when it finds its own way. */
	bends?: Point[];
	/** Undefined when it cannot have text. */
	text?: string;
	/** Where its text stands. */
	label?: Box;
	/** Filled, so that a click inside is a click on it. */
	solid: boolean;
	resizable: boolean;
	locked: boolean;
	look: Look;
}

/** An end of a line: on a shape, or loose at a point. */
export interface End {
	id?: string;
	point: Point;
}
export interface ShapeKind {
	id: string;
	label: string;
}

/** A diagram that can be changed. Every change happens on a `clone`, so that the one before stays. */
export interface Diagram {
	readonly shapes: readonly ShapeKind[];
	readonly pen: boolean;
	/** Things snap to this; 0 for not. */
	readonly grid: number;
	readonly background: string;
	/** Undefined when the file has one page and can have no more. */
	readonly pages?: readonly string[];
	page: number;
	clone(): Diagram;
	toString(): string;
	draw(): { svg: string; items: Item[] };
	/** All that a click on something selects: its whole group. */
	whole(id: string): string[];
	move(ids: Iterable<string>, dx: number, dy: number): void;
	resize(id: string, box: Box): void;
	rotate(id: string, degrees: number): void;
	setText(id: string, text: string): void;
	setLook(ids: Iterable<string>, look: Look): void;
	add(shape: string, middle: Point): string;
	addPen(points: readonly Point[]): string;
	connect(from: End, to: End): string;
	setEnd(id: string, which: 'start' | 'end', end: End): void;
	setBends(id: string, bends: readonly Point[]): void;
	remove(ids: Iterable<string>): void;
	order(ids: Iterable<string>, to: 'front' | 'back'): void;
	copy(ids: Iterable<string>): Clip;
	paste(clip: Clip, dx: number, dy: number): string[];
	addPage(name: string): void;
	renamePage(name: string): void;
	removePage(): void;
}
/** Copied things; they only fit in a file of the same kind. */
export interface Clip {
	kind: 'drawio' | 'excalidraw';
	content: string;
}

export function turned(p: Point, middle: Point, degrees: number): Point {
	if (!degrees) return p;
	const a = (degrees * Math.PI) / 180;
	const [c, s] = [Math.cos(a), Math.sin(a)];
	return { x: middle.x + (p.x - middle.x) * c - (p.y - middle.y) * s, y: middle.y + (p.x - middle.x) * s + (p.y - middle.y) * c };
}
export const middleOf = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const within = (b: Box, p: Point, more = 0) => p.x >= b.x - more && p.x <= b.x + b.width + more && p.y >= b.y - more && p.y <= b.y + b.height + more;

export function distanceTo(way: readonly Point[], p: Point): number {
	let best = Infinity;
	for (let i = 0; i < way.length; i++) {
		const [a, b] = [way[i]!, way[i + 1] ?? way[i]!];
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
		best = Math.min(best, Math.hypot(p.x - a.x - dx * k, p.y - a.y - dy * k));
	}
	return best;
}

/** What lies at a point. The inside of something without a fill counts only when nothing else is there. */
export function itemAt(items: readonly Item[], p: Point, near: number, only?: (item: Item) => boolean): Item | undefined {
	let inside: Item | undefined;
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]!;
		if (item.locked || only?.(item) === false) continue;
		if (item.way && distanceTo(item.way, p) <= near) return item;
		const q = turned(p, middleOf(item), -item.angle);
		if (item.label && item.label.width && within(item.label, q)) return item;
		if (item.kind === 'line' && !item.solid) continue;
		if (!within(item, q, near)) continue;
		if (item.solid || item.kind === 'text') return item;
		const edge = Math.min(q.x - item.x, item.x + item.width - q.x, q.y - item.y, item.y + item.height - q.y);
		if (edge <= near && !item.way) return item;
		// The smallest one: a frame lies around the others.
		if (!inside || item.width * item.height < inside.width * inside.height) inside = item;
	}
	return inside;
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/** The box after a handle went to a point; the other side stays where it is, also when it is turned. */
export function resized(box: Box, angle: number, handle: Handle, to: Point, keepShape: boolean, min = 5): Box {
	const m = middleOf(box);
	const p = turned(to, m, -angle);
	let [x1, y1, x2, y2] = [box.x, box.y, box.x + box.width, box.y + box.height];
	if (handle.includes('w')) x1 = Math.min(p.x, x2 - min);
	if (handle.includes('e')) x2 = Math.max(p.x, x1 + min);
	if (handle.includes('n')) y1 = Math.min(p.y, y2 - min);
	if (handle.includes('s')) y2 = Math.max(p.y, y1 + min);
	if (keepShape && handle.length === 2 && box.width && box.height) {
		const k = Math.max((x2 - x1) / box.width, (y2 - y1) / box.height);
		if (handle.includes('w')) x1 = x2 - box.width * k;
		else x2 = x1 + box.width * k;
		if (handle.includes('n')) y1 = y2 - box.height * k;
		else y2 = y1 + box.height * k;
	}
	const [width, height] = [x2 - x1, y2 - y1];
	const now = turned({ x: x1 + width / 2, y: y1 + height / 2 }, m, angle);
	return { x: now.x - width / 2, y: now.y - height / 2, width, height };
}

export const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'[b & 63]).join('');
