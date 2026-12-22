/**
 * Boards in the JSON Canvas format (https://jsoncanvas.org), as Obsidian
 * writes them, and changes to them. Everything here is plain data; fields
 * and card types this app does not know are kept.
 */

export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}
export interface Point {
	x: number;
	y: number;
}

export interface Card extends Rect {
	id: string;
	type: string;
	/** "1" to "6", or a hex colour. */
	color?: string;
	/** Text cards: Markdown. */
	text?: string;
	/** File cards: path from the vault's root, with `/`. */
	file?: string;
	subpath?: string;
	/** Link cards. */
	url?: string;
	/** Groups. */
	label?: string;
	[field: string]: unknown;
}

export interface Line {
	id: string;
	fromNode: string;
	toNode: string;
	fromSide?: Side;
	toSide?: Side;
	fromEnd?: 'none' | 'arrow';
	toEnd?: 'none' | 'arrow';
	color?: string;
	label?: string;
	[field: string]: unknown;
}

export interface Board {
	/** Back to front. */
	nodes: Card[];
	edges: Line[];
	[field: string]: unknown;
}

export const EMPTY_BOARD: Board = { nodes: [], edges: [] };
export const TEXT_SIZE = { width: 260, height: 120 };
export const FILE_SIZE = { width: 400, height: 400 };
export const GRID = 20;
const MIN_SIZE = 40;

export function newId(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A copied row in the file can repeat an id, and a line may have none; the later one gets its own. */
function withOwnIds<T extends Record<string, unknown>>(items: T[]): T[] {
	const seen = new Set<unknown>();
	return items.map((item) => {
		const own = typeof item.id === 'string' && !seen.has(item.id) ? item : { ...item, id: newId() };
		seen.add(own.id);
		return own;
	});
}

/** Reads a board; throws when the text is not one. An empty file is an empty board. */
export function parseBoard(text: string): Board {
	if (!text.trim()) return EMPTY_BOARD;
	const data: unknown = JSON.parse(text);
	if (!isObject(data)) throw new Error('This file is not a board');
	const list = (value: unknown) => (Array.isArray(value) ? value.filter(isObject) : []);
	const nodes = list(data.nodes);
	const edges = list(data.edges);
	for (const n of nodes) if (typeof n.id !== 'string' || ![n.x, n.y, n.width, n.height].every((v) => typeof v === 'number' && Number.isFinite(v))) throw new Error('A card in this board has no id, place or size');
	return { ...data, nodes: withOwnIds(nodes) as Card[], edges: withOwnIds(edges) as Line[] };
}

/** One card or line per row, as Obsidian writes it, so changes read well in git. */
export function writeBoard(board: Board): string {
	const parts = Object.entries(board).map(([key, value]) => {
		if ((key === 'nodes' || key === 'edges') && Array.isArray(value)) {
			return `\t${JSON.stringify(key)}:[${value.length ? `\n${value.map((v) => `\t\t${JSON.stringify(v)}`).join(',\n')}\n\t` : ''}]`;
		}
		return `\t${JSON.stringify(key)}:${JSON.stringify(value)}`;
	});
	return `{\n${parts.join(',\n')}\n}`;
}

// ---- geometry ---------------------------------------------------------------------

export function boundsOf(rects: readonly Rect[]): Rect | undefined {
	if (!rects.length) return undefined;
	let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const r of rects) {
		x1 = Math.min(x1, r.x);
		y1 = Math.min(y1, r.y);
		x2 = Math.max(x2, r.x + r.width);
		y2 = Math.max(y2, r.y + r.height);
	}
	return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
export const contains = (outer: Rect, inner: Rect) =>
	inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

export function sidePoint(r: Rect, side: Side): Point {
	switch (side) {
		case 'top':
			return { x: r.x + r.width / 2, y: r.y };
		case 'bottom':
			return { x: r.x + r.width / 2, y: r.y + r.height };
		case 'left':
			return { x: r.x, y: r.y + r.height / 2 };
		case 'right':
			return { x: r.x + r.width, y: r.y + r.height / 2 };
	}
}

const NORMALS: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

/** The side of `r` that faces a point. */
export function facingSide(r: Rect, p: Point): Side {
	const dx = (p.x - (r.x + r.width / 2)) / Math.max(r.width, 1);
	const dy = (p.y - (r.y + r.height / 2)) / Math.max(r.height, 1);
	return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top';
}

export interface Curve {
	from: Point;
	c1: Point;
	c2: Point;
	to: Point;
	/** The way the line arrives, for the arrow head. */
	endSide: Side;
	startSide: Side;
}

export function curveBetween(from: Point, startSide: Side, to: Point, endSide: Side): Curve {
	const reach = Math.min(Math.max(Math.hypot(to.x - from.x, to.y - from.y) / 2, 30), 200);
	const n1 = NORMALS[startSide];
	const n2 = NORMALS[endSide];
	return {
		from,
		c1: { x: from.x + n1.x * reach, y: from.y + n1.y * reach },
		c2: { x: to.x + n2.x * reach, y: to.y + n2.y * reach },
		to,
		startSide,
		endSide
	};
}

export function curveOf(line: Line, cards: ReadonlyMap<string, Card>): Curve | undefined {
	const a = cards.get(line.fromNode);
	const b = cards.get(line.toNode);
	if (!a || !b) return undefined;
	const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
	const startSide = line.fromSide ?? facingSide(a, center(b));
	const endSide = line.toSide ?? facingSide(b, center(a));
	return curveBetween(sidePoint(a, startSide), startSide, sidePoint(b, endSide), endSide);
}

const f = (n: number) => Math.round(n * 10) / 10;
export const pathOf = (c: Curve) => `M${f(c.from.x)} ${f(c.from.y)}C${f(c.c1.x)} ${f(c.c1.y)} ${f(c.c2.x)} ${f(c.c2.y)} ${f(c.to.x)} ${f(c.to.y)}`;
export const middleOf = (c: Curve): Point => ({ x: (c.from.x + 3 * c.c1.x + 3 * c.c2.x + c.to.x) / 8, y: (c.from.y + 3 * c.c1.y + 3 * c.c2.y + c.to.y) / 8 });
export const curveBounds = (c: Curve): Rect => boundsOf([c.from, c.c1, c.c2, c.to].map((p) => ({ ...p, width: 1, height: 1 })))!;

/** An arrow head whose tip touches `tip`, for a line that arrives at `side`. */
export function arrowPath(tip: Point, side: Side, size = 9): string {
	const n = NORMALS[side];
	const back = { x: tip.x + n.x * size, y: tip.y + n.y * size };
	const across = { x: n.y * size * 0.6, y: n.x * size * 0.6 };
	return `M${f(tip.x)} ${f(tip.y)}L${f(back.x + across.x)} ${f(back.y + across.y)}L${f(back.x - across.x)} ${f(back.y - across.y)}Z`;
}

export interface Guide {
	axis: 'x' | 'y';
	at: number;
	from: number;
	to: number;
}

/** Moves `rect` onto the nearest edge or centre of another card within `tolerance`, or else onto the grid. */
export function snapMove(rect: Rect, others: readonly Rect[], tolerance: number): { dx: number; dy: number; guides: Guide[] } {
	const guides: Guide[] = [];
	const axis = (a: 'x' | 'y') => {
		const size = a === 'x' ? 'width' : 'height';
		const cross = a === 'x' ? 'y' : 'x';
		const crossSize = a === 'x' ? 'height' : 'width';
		let best = tolerance;
		let shift: number | undefined;
		let match: { at: number; other: Rect } | undefined;
		for (const o of others)
			for (const at of [o[a], o[a] + o[size] / 2, o[a] + o[size]])
				for (const own of [rect[a], rect[a] + rect[size] / 2, rect[a] + rect[size]])
					if (Math.abs(at - own) < best) {
						best = Math.abs(at - own);
						shift = at - own;
						match = { at, other: o };
					}
		if (match) guides.push({ axis: a, at: match.at, from: Math.min(rect[cross], match.other[cross]), to: Math.max(rect[cross] + rect[crossSize], match.other[cross] + match.other[crossSize]) });
		return shift ?? Math.round(rect[a] / GRID) * GRID - rect[a];
	};
	const dx = axis('x');
	const dy = axis('y');
	return { dx, dy, guides };
}

// ---- changes (each returns a new board) ---------------------------------------------

const update = (board: Board, ids: ReadonlySet<string>, change: (card: Card) => Card): Board => ({ ...board, nodes: board.nodes.map((n) => (ids.has(n.id) ? change(n) : n)) });

/** The cards that move along: the given ones and what lies fully inside the groups among them. */
export function withGroupContents(board: Board, ids: Iterable<string>): Set<string> {
	const out = new Set(ids);
	for (const group of board.nodes) if (out.has(group.id) && group.type === 'group') for (const n of board.nodes) if (n !== group && contains(group, n)) out.add(n.id);
	return out;
}

export const moveCards = (board: Board, ids: ReadonlySet<string>, dx: number, dy: number) =>
	dx || dy ? update(board, ids, (n) => ({ ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) })) : board;

/** Drags the edges named in `handle` ("n", "se", ...) by dx, dy. `ratio` (width / height) is kept when given. */
export function resizeRect(r: Rect, handle: string, dx: number, dy: number, ratio?: number): Rect {
	let { x, y, width, height } = r;
	if (handle.includes('e')) width += dx;
	if (handle.includes('w')) width -= dx;
	if (handle.includes('s')) height += dy;
	if (handle.includes('n')) height -= dy;
	width = Math.max(MIN_SIZE, width);
	height = Math.max(MIN_SIZE, height);
	if (ratio) {
		if (handle === 'n' || handle === 's') width = height * ratio;
		else height = width / ratio;
	}
	if (handle.includes('w')) x = r.x + r.width - width;
	if (handle.includes('n')) y = r.y + r.height - height;
	return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

export const changeCard = (board: Board, id: string, change: Partial<Card>) => update(board, new Set([id]), (n) => ({ ...n, ...change }));

/** Groups go behind the other cards; everything else in front. */
export function addCards(board: Board, cards: readonly Card[], lines: readonly Line[] = []): Board {
	const groups = cards.filter((c) => c.type === 'group');
	return { ...board, nodes: [...groups, ...board.nodes, ...cards.filter((c) => c.type !== 'group')], edges: lines.length ? [...board.edges, ...lines] : board.edges };
}

/** Removes cards and lines, and the lines that hung on removed cards. */
export function remove(board: Board, ids: ReadonlySet<string>): Board {
	return { ...board, nodes: board.nodes.filter((n) => !ids.has(n.id)), edges: board.edges.filter((e) => !ids.has(e.id) && !ids.has(e.fromNode) && !ids.has(e.toNode)) };
}

export function setColor(board: Board, ids: ReadonlySet<string>, color: string | undefined): Board {
	const paint = <T extends { id: string; color?: string }>(item: T): T => {
		if (!ids.has(item.id)) return item;
		const next = { ...item, color };
		if (!color) delete next.color;
		return next;
	};
	return { ...board, nodes: board.nodes.map(paint), edges: board.edges.map(paint) };
}

/** Copies of cards and the lines between them, under new ids and moved. */
export function cloneCards(cards: readonly Card[], lines: readonly Line[], dx: number, dy: number): { cards: Card[]; lines: Line[] } {
	const ids = new Map(cards.map((c) => [c.id, newId()]));
	return {
		cards: cards.map((c) => ({ ...c, id: ids.get(c.id)!, x: Math.round(c.x + dx), y: Math.round(c.y + dy) })),
		lines: lines.filter((l) => ids.has(l.fromNode) && ids.has(l.toNode)).map((l) => ({ ...l, id: newId(), fromNode: ids.get(l.fromNode)!, toNode: ids.get(l.toNode)! }))
	};
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'spread-x' | 'spread-y';

export function align(board: Board, ids: ReadonlySet<string>, how: Alignment): Board {
	const cards = board.nodes.filter((n) => ids.has(n.id));
	const box = boundsOf(cards);
	if (!box || cards.length < 2) return board;
	if (how === 'spread-x' || how === 'spread-y') {
		const [at, size] = how === 'spread-x' ? (['x', 'width'] as const) : (['y', 'height'] as const);
		const sorted = [...cards].sort((a, b) => a[at] + a[size] / 2 - (b[at] + b[size] / 2));
		const gap = (box[size] - cards.reduce((sum, c) => sum + c[size], 0)) / (cards.length - 1);
		let place = box[at];
		const places = new Map<string, number>();
		for (const c of sorted) {
			places.set(c.id, Math.round(place));
			place += c[size] + gap;
		}
		return update(board, ids, (n) => ({ ...n, [at]: places.get(n.id)! }));
	}
	return update(board, ids, (n) => {
		switch (how) {
			case 'left':
				return { ...n, x: box.x };
			case 'center':
				return { ...n, x: Math.round(box.x + (box.width - n.width) / 2) };
			case 'right':
				return { ...n, x: box.x + box.width - n.width };
			case 'top':
				return { ...n, y: box.y };
			case 'middle':
				return { ...n, y: Math.round(box.y + (box.height - n.height) / 2) };
			default:
				return { ...n, y: box.y + box.height - n.height };
		}
	});
}

/** A group around cards, with room for its label. */
export function groupAround(cards: readonly Rect[], label: string): Card | undefined {
	const box = boundsOf(cards);
	return box && { id: newId(), type: 'group', x: box.x - 20, y: box.y - 20, width: box.width + 40, height: box.height + 40, label };
}

/** Left to right, top to bottom: cards whose middle lies in the height of a row's first card are on that row. */
export function readingOrder<T extends Rect>(cards: readonly T[]): T[] {
	const rest = [...cards].sort((a, b) => a.y - b.y || a.x - b.x);
	const out: T[] = [];
	while (rest.length) {
		const first = rest[0]!;
		const row = rest.filter((c) => c === first || c.y + c.height / 2 < first.y + first.height);
		out.push(...row.sort((a, b) => a.x - b.x));
		for (const c of row) rest.splice(rest.indexOf(c), 1);
	}
	return out;
}

/** Points file cards at a file or folder's new place (paths as cards hold them). */
export function renameFile(board: Board, from: string, to: string): Board {
	let changed = false;
	const nodes = board.nodes.map((n) => {
		if (n.type !== 'file' || (n.file !== from && !n.file?.startsWith(`${from}/`))) return n;
		changed = true;
		return { ...n, file: to + n.file!.slice(from.length) };
	});
	return changed ? { ...board, nodes } : board;
}

/** Free place for new cards: `at` when nothing is there, else the first gap to its right and below. */
export function freePlace(board: Board, size: { width: number; height: number }, at: Point): Point {
	const cards = board.nodes.filter((n) => n.type !== 'group');
	for (let row = 0; row < 50; row++)
		for (let column = 0; column < 4; column++) {
			const place = { x: Math.round(at.x + column * (size.width + GRID)), y: Math.round(at.y + row * (size.height + GRID)) };
			if (!cards.some((n) => intersects({ ...place, ...size }, n))) return place;
		}
	return at;
}
