/** Paths and matrices of vector drawings. */

export interface Point {
	x: number;
	y: number;
}
export interface Box extends Point {
	width: number;
	height: number;
}
/** As in `matrix(a b c d e f)`. */
export type Matrix = readonly [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** First `b`, then `a`. */
export function multiply(a: Matrix, b: Matrix): Matrix {
	return [
		a[0] * b[0] + a[2] * b[1],
		a[1] * b[0] + a[3] * b[1],
		a[0] * b[2] + a[2] * b[3],
		a[1] * b[2] + a[3] * b[3],
		a[0] * b[4] + a[2] * b[5] + a[4],
		a[1] * b[4] + a[3] * b[5] + a[5]
	];
}
export function invert(m: Matrix): Matrix | undefined {
	const det = m[0] * m[3] - m[1] * m[2];
	if (!det || !Number.isFinite(det)) return undefined;
	return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const applyTo = (m: Matrix, p: Point): Point => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scaling = (sx: number, sy: number, at: Point): Matrix => [sx, 0, 0, sy, at.x - sx * at.x, at.y - sy * at.y];
export function rotation(degrees: number, at: Point): Matrix {
	const r = (degrees * Math.PI) / 180;
	const [c, s] = [Math.cos(r), Math.sin(r)];
	return [c, s, -s, c, at.x - c * at.x + s * at.y, at.y - s * at.x - c * at.y];
}

/** A number as short as it can be without a visible difference. */
export function short(n: number, digits = 3): string {
	const text = String(Number(n.toFixed(digits)));
	return text === '-0' ? '0' : text;
}

const TRANSFORM = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
export function parseTransform(text: string | null | undefined): Matrix {
	let m = IDENTITY;
	for (const [, name, args] of (text ?? '').matchAll(TRANSFORM)) {
		const n = args!.trim().split(/[\s,]+/).map(Number);
		if (n.some((v) => !Number.isFinite(v))) continue;
		const tan = Math.tan(((n[0] ?? 0) * Math.PI) / 180);
		const next: Matrix =
			name === 'matrix' && n.length === 6
				? (n as unknown as Matrix)
				: name === 'translate'
					? translation(n[0] ?? 0, n[1] ?? 0)
					: name === 'scale'
						? scaling(n[0] ?? 1, n[1] ?? n[0] ?? 1, { x: 0, y: 0 })
						: name === 'rotate'
							? rotation(n[0] ?? 0, { x: n[1] ?? 0, y: n[2] ?? 0 })
							: name === 'skewX'
								? [1, 0, tan, 1, 0, 0]
								: name === 'skewY'
									? [1, tan, 0, 1, 0, 0]
									: IDENTITY;
		m = multiply(m, next);
	}
	return m;
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
export function writeTransform(m: Matrix): string {
	if (near(m[0], 1) && near(m[1], 0) && near(m[2], 0) && near(m[3], 1)) return near(m[4], 0) && near(m[5], 0) ? '' : `translate(${short(m[4])} ${short(m[5])})`;
	return `matrix(${m.map((n, i) => short(n, i < 4 ? 6 : 3)).join(' ')})`;
}

// ---- path data ----------------------------------------------------------------

/** Absolute, and only these kinds: the others are written in terms of them. */
export type Segment =
	| { type: 'M' | 'L'; x: number; y: number }
	| { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
	| { type: 'Z' };

const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Reads the numbers of one command; the flags of an arc may be written without spaces. */
function numbers(text: string, arc: boolean): number[] {
	const out: number[] = [];
	const number = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
	const flag = /[\s,]*([01])/y;
	let at = 0;
	for (;;) {
		const re = arc && (out.length % 7 === 3 || out.length % 7 === 4) ? flag : number;
		re.lastIndex = at;
		const m = re.exec(text);
		if (!m) return out;
		out.push(Number(m[1]));
		at = re.lastIndex;
	}
}

/** Up to the first mistake, as browsers draw it. */
export function parsePath(d: string): Segment[] {
	const out: Segment[] = [];
	let at: Point = { x: 0, y: 0 };
	let start: Point = at;
	/** The last handle, which S and T mirror. */
	let handle: { p: Point; kind: 'C' | 'Q' } | undefined;
	for (const [, letter, text] of d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
		const kind = letter!.toUpperCase();
		const relative = letter !== kind;
		if (!out.length && kind !== 'M') return out;
		if (kind === 'Z') {
			out.push({ type: 'Z' });
			at = start;
			handle = undefined;
			continue;
		}
		const size = ARGS[kind]!;
		const n = numbers(text!, kind === 'A');
		if (n.length < size) return out;
		for (let i = 0; i + size <= n.length; i += size) {
			const [ox, oy] = relative ? [at.x, at.y] : [0, 0];
			const p = (k: number): Point => ({ x: n[i + k]! + ox, y: n[i + k + 1]! + oy });
			let next: Point;
			let mirrored: typeof handle;
			if (kind === 'M' || kind === 'L') {
				next = p(0);
				const move = kind === 'M' && i === 0;
				out.push({ type: move ? 'M' : 'L', ...next });
				if (move) start = next;
			} else if (kind === 'H' || kind === 'V') {
				next = kind === 'H' ? { x: n[i]! + ox, y: at.y } : { x: at.x, y: n[i]! + oy };
				out.push({ type: 'L', ...next });
			} else if (kind === 'C' || kind === 'S') {
				const a = kind === 'C' ? p(0) : handle?.kind === 'C' ? { x: 2 * at.x - handle.p.x, y: 2 * at.y - handle.p.y } : at;
				const b = kind === 'C' ? p(2) : p(0);
				next = kind === 'C' ? p(4) : p(2);
				out.push({ type: 'C', x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...next });
				mirrored = { p: b, kind: 'C' };
			} else if (kind === 'Q' || kind === 'T') {
				const q = kind === 'Q' ? p(0) : handle?.kind === 'Q' ? { x: 2 * at.x - handle.p.x, y: 2 * at.y - handle.p.y } : at;
				next = kind === 'Q' ? p(2) : p(0);
				out.push({ type: 'C', x1: at.x + (2 / 3) * (q.x - at.x), y1: at.y + (2 / 3) * (q.y - at.y), x2: next.x + (2 / 3) * (q.x - next.x), y2: next.y + (2 / 3) * (q.y - next.y), ...next });
				mirrored = { p: q, kind: 'Q' };
			} else {
				next = p(5);
				out.push(...arc(at, n[i]!, n[i + 1]!, n[i + 2]!, !!n[i + 3], !!n[i + 4], next));
			}
			at = next;
			handle = mirrored;
		}
	}
	return out;
}

/** An arc as curves of at most a quarter turn. */
function arc(from: Point, rx: number, ry: number, angle: number, large: boolean, sweep: boolean, to: Point): Segment[] {
	rx = Math.abs(rx);
	ry = Math.abs(ry);
	if (!rx || !ry) return [{ type: 'L', ...to }];
	if (near(from.x, to.x) && near(from.y, to.y)) return [];
	const phi = (angle * Math.PI) / 180;
	const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
	const dx = (from.x - to.x) / 2;
	const dy = (from.y - to.y) / 2;
	const x = cos * dx + sin * dy;
	const y = -sin * dx + cos * dy;
	const over = (x * x) / (rx * rx) + (y * y) / (ry * ry);
	if (over > 1) {
		rx *= Math.sqrt(over);
		ry *= Math.sqrt(over);
	}
	const under = rx * rx * y * y + ry * ry * x * x;
	const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - under) / under));
	const cx = (k * rx * y) / ry;
	const cy = (-k * ry * x) / rx;
	const mx = cos * cx - sin * cy + (from.x + to.x) / 2;
	const my = sin * cx + cos * cy + (from.y + to.y) / 2;
	const start = Math.atan2((y - cy) / ry, (x - cx) / rx);
	let turn = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start;
	if (sweep && turn < 0) turn += 2 * Math.PI;
	if (!sweep && turn > 0) turn -= 2 * Math.PI;
	const parts = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
	const step = turn / parts;
	const t = (4 / 3) * Math.tan(step / 4);
	const place = (u: number, v: number): Point => ({ x: cos * rx * u - sin * ry * v + mx, y: sin * rx * u + cos * ry * v + my });
	return Array.from({ length: parts }, (_, i): Segment => {
		const a = start + i * step;
		const b = a + step;
		const p1 = place(Math.cos(a) - t * Math.sin(a), Math.sin(a) + t * Math.cos(a));
		const p2 = place(Math.cos(b) + t * Math.sin(b), Math.sin(b) - t * Math.cos(b));
		const end = i === parts - 1 ? to : place(Math.cos(b), Math.sin(b));
		return { type: 'C', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, ...end };
	});
}

export function writePath(segments: readonly Segment[]): string {
	return segments
		.map((s) => (s.type === 'Z' ? 'Z' : s.type === 'C' ? `C${[s.x1, s.y1, s.x2, s.y2, s.x, s.y].map((n) => short(n)).join(' ')}` : `${s.type}${short(s.x)} ${short(s.y)}`))
		.join(' ');
}

export function transformPath(segments: readonly Segment[], m: Matrix): Segment[] {
	return segments.map((s) => {
		if (s.type === 'Z') return s;
		const p = applyTo(m, s);
		if (s.type !== 'C') return { type: s.type, ...p };
		const a = applyTo(m, { x: s.x1, y: s.y1 });
		const b = applyTo(m, { x: s.x2, y: s.y2 });
		return { type: 'C', x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...p };
	});
}

// ---- points to edit -------------------------------------------------------------

/** A point of a path, with the handles of the curves before and after it. */
export interface Node extends Point {
	before?: Point;
	after?: Point;
}
export interface Subpath {
	nodes: Node[];
	closed: boolean;
}

export function toNodes(segments: readonly Segment[]): Subpath[] {
	const out: Subpath[] = [];
	let current: Subpath | undefined;
	for (const s of segments) {
		if (s.type === 'M') out.push((current = { nodes: [{ x: s.x, y: s.y }], closed: false }));
		else if (!current) continue;
		else if (s.type === 'Z') {
			const [first, last] = [current.nodes[0]!, current.nodes.at(-1)!];
			// A curve back to the start ends in the first point.
			if (current.nodes.length > 1 && near(first.x, last.x) && near(first.y, last.y)) {
				current.nodes.pop();
				if (last.before) first.before = last.before;
			}
			current.closed = true;
			// What follows without a move starts at the same point.
			current = undefined;
		} else {
			const last = current.nodes.at(-1)!;
			if (s.type === 'C') {
				if (!near(s.x1, last.x) || !near(s.y1, last.y)) last.after = { x: s.x1, y: s.y1 };
				current.nodes.push({ x: s.x, y: s.y, ...(!near(s.x2, s.x) || !near(s.y2, s.y) ? { before: { x: s.x2, y: s.y2 } } : {}) });
			} else current.nodes.push({ x: s.x, y: s.y });
		}
	}
	return out;
}

export function fromNodes(paths: readonly Subpath[]): Segment[] {
	const out: Segment[] = [];
	for (const { nodes, closed } of paths) {
		if (!nodes.length) continue;
		out.push({ type: 'M', x: nodes[0]!.x, y: nodes[0]!.y });
		const join = (a: Node, b: Node) => {
			if (!a.after && !b.before) return void out.push({ type: 'L', x: b.x, y: b.y });
			const [p, q] = [a.after ?? a, b.before ?? b];
			out.push({ type: 'C', x1: p.x, y1: p.y, x2: q.x, y2: q.y, x: b.x, y: b.y });
		};
		for (let i = 1; i < nodes.length; i++) join(nodes[i - 1]!, nodes[i]!);
		if (closed) {
			const [last, first] = [nodes.at(-1)!, nodes[0]!];
			if (nodes.length > 1 && (last.after || first.before)) join(last, first);
			out.push({ type: 'Z' });
		}
	}
	return out;
}

/** Puts a point halfway between a point and the next one, without changing the shape. */
export function splitAfter(path: Subpath, index: number): Subpath {
	const next = (index + 1) % path.nodes.length;
	if (path.nodes.length < 2 || (next === 0 && !path.closed)) return path;
	const nodes = path.nodes.map((n) => ({ ...n }));
	const [a, b] = [nodes[index]!, nodes[next]!];
	const half = (p: Point, q: Point): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
	if (!a.after && !b.before) nodes.splice(index + 1, 0, half(a, b));
	else {
		const [p1, p2] = [a.after ?? a, b.before ?? b];
		const [l, m, r] = [half(a, p1), half(p1, p2), half(p2, b)];
		const [lm, mr] = [half(l, m), half(m, r)];
		a.after = l;
		b.before = r;
		nodes.splice(index + 1, 0, { ...half(lm, mr), before: lm, after: mr });
	}
	return { ...path, nodes };
}

/** A smooth path through what was drawn by hand, with as few points as `tolerance` allows. */
export function smooth(points: readonly Point[], tolerance: number): Subpath {
	const keep = simplify(points, tolerance);
	const nodes: Node[] = keep.map((p, i) => {
		const [a, b] = [keep[i - 1], keep[i + 1]];
		if (!a || !b) return { ...p };
		const [dx, dy] = [(b.x - a.x) / 6, (b.y - a.y) / 6];
		return { ...p, before: { x: p.x - dx, y: p.y - dy }, after: { x: p.x + dx, y: p.y + dy } };
	});
	return { nodes, closed: false };
}

/** Ramer, Douglas and Peucker: leaves out points that hardly matter. */
export function simplify(points: readonly Point[], tolerance: number): Point[] {
	if (points.length < 3) return [...points];
	const keep = new Uint8Array(points.length);
	keep[0] = keep[points.length - 1] = 1;
	const todo: [number, number][] = [[0, points.length - 1]];
	for (let range = todo.pop(); range; range = todo.pop()) {
		const [from, to] = range;
		const [a, b] = [points[from]!, points[to]!];
		const length = Math.hypot(b.x - a.x, b.y - a.y);
		let [far, most] = [-1, tolerance];
		for (let i = from + 1; i < to; i++) {
			const p = points[i]!;
			const d = length ? Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / length : Math.hypot(p.x - a.x, p.y - a.y);
			if (d > most) [far, most] = [i, d];
		}
		if (far < 0) continue;
		keep[far] = 1;
		todo.push([from, far], [far, to]);
	}
	return points.filter((_, i) => keep[i]);
}

/** The box around points. */
export function around(points: readonly Point[]): Box | undefined {
	if (!points.length) return undefined;
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	const [x, y] = [Math.min(...xs), Math.min(...ys)];
	return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
