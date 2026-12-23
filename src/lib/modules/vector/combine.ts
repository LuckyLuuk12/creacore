import { transformPath, type Point, type Segment } from './path';

/**
 * Combining filled shapes, with curves staying curves.
 *
 * Every outline is cut where it meets another one. A piece belongs to the
 * result when the result lies on one side of it only, which is asked just
 * beside its middle. So edges that lie on top of each other need no rules of
 * their own. The pieces are then joined again.
 */
export type Combination = 'union' | 'subtract' | 'intersect' | 'exclude';

export interface Filled {
	path: readonly Segment[];
	evenOdd?: boolean;
}
/** One object: a shape, or the shapes of a group. */
export type Operand = readonly Filled[];

/** A line has two points, a curve four. */
type Curve = readonly Point[];

const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function split(c: Curve, t: number): [Curve, Curve] {
	if (c.length === 2) {
		const m = mix(c[0]!, c[1]!, t);
		return [[c[0]!, m], [m, c[1]!]];
	}
	const [a, b, d, e] = c as [Point, Point, Point, Point];
	const [p, q, r] = [mix(a, b, t), mix(b, d, t), mix(d, e, t)];
	const [u, v] = [mix(p, q, t), mix(q, r, t)];
	const m = mix(u, v, t);
	return [[a, p, u, m], [m, v, r, e]];
}
function part(c: Curve, from: number, to: number): Curve {
	const right = from > 0 ? split(c, from)[1] : c;
	return to < 1 ? split(right, (to - from) / (1 - from))[0] : right;
}
function pointAt(c: Curve, t: number): Point {
	if (c.length === 2) return mix(c[0]!, c[1]!, t);
	const s = 1 - t;
	const [a, b, d, e] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
	return { x: a * c[0]!.x + b * c[1]!.x + d * c[2]!.x + e * c[3]!.x, y: a * c[0]!.y + b * c[1]!.y + d * c[2]!.y + e * c[3]!.y };
}
const boxOf = (c: Curve) => {
	let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const p of c) {
		x0 = Math.min(x0, p.x);
		y0 = Math.min(y0, p.y);
		x1 = Math.max(x1, p.x);
		y1 = Math.max(y1, p.y);
	}
	return { x0, y0, x1, y1 };
};
type Bounds = ReturnType<typeof boxOf>;
const meet = (a: Bounds, b: Bounds, by: number) => a.x0 <= b.x1 + by && b.x0 <= a.x1 + by && a.y0 <= b.y1 + by && b.y0 <= a.y1 + by;

function flat(c: Curve, eps: number): boolean {
	if (c.length === 2) return true;
	// How far the handles are from where they are on a straight line.
	const [a, b, d, e] = c as [Point, Point, Point, Point];
	return distance(b, mix(a, e, 1 / 3)) < eps && distance(d, mix(a, e, 2 / 3)) < eps;
}

/** The place on a curve closest to `p`, when that is within `eps`. */
function locate(c: Curve, p: Point, eps: number): number | undefined {
	const b = boxOf(c);
	if (p.x < b.x0 - eps || p.x > b.x1 + eps || p.y < b.y0 - eps || p.y > b.y1 + eps) return undefined;
	const steps = c.length === 2 ? 1 : 24;
	let [best, least] = [0, Infinity];
	for (let i = 0; i <= steps; i++) {
		const d = distance(pointAt(c, i / steps), p);
		if (d < least) [best, least] = [i / steps, d];
	}
	if (c.length === 2) {
		const [dx, dy] = [c[1]!.x - c[0]!.x, c[1]!.y - c[0]!.y];
		best = Math.min(1, Math.max(0, ((p.x - c[0]!.x) * dx + (p.y - c[0]!.y) * dy) / (dx * dx + dy * dy || 1)));
	} else
		for (let step = 1 / steps; step > 1e-9; step /= 2)
			for (const t of [best - step, best + step]) {
				if (t < 0 || t > 1) continue;
				const d = distance(pointAt(c, t), p);
				if (d < least) [best, least] = [t, d];
			}
	return distance(pointAt(c, best), p) <= eps ? best : undefined;
}

/** Where two curves cross, as places on each. */
function crossings(a: Curve, b: Curve, eps: number): [number, number][] {
	const out: [number, number][] = [];
	const todo: [Curve, number, number, Curve, number, number][] = [[a, 0, 1, b, 0, 1]];
	for (let n = 0; todo.length && n < 20000 && out.length < 200; n++) {
		const [c, c0, c1, d, d0, d1] = todo.pop()!;
		const [p, q] = [boxOf(c), boxOf(d)];
		if (!meet(p, q, eps)) continue;
		const [cFlat, dFlat] = [flat(c, eps / 4), flat(d, eps / 4)];
		if (cFlat && dFlat) {
			const [a0, a1, b0, b1] = [c[0]!, c.at(-1)!, d[0]!, d.at(-1)!];
			const [rx, ry, sx, sy] = [a1.x - a0.x, a1.y - a0.y, b1.x - b0.x, b1.y - b0.y];
			const cross = rx * sy - ry * sx;
			const [la, lb] = [Math.hypot(rx, ry), Math.hypot(sx, sy)];
			if (!la || !lb || Math.abs(cross) < 1e-9 * la * lb) continue;
			const t = ((b0.x - a0.x) * sy - (b0.y - a0.y) * sx) / cross;
			const u = ((b0.x - a0.x) * ry - (b0.y - a0.y) * rx) / cross;
			if (t < -eps / la || t > 1 + eps / la || u < -eps / lb || u > 1 + eps / lb) continue;
			const clamp = (v: number) => Math.min(1, Math.max(0, v));
			out.push([c0 + (c1 - c0) * clamp(t), d0 + (d1 - d0) * clamp(u)]);
			continue;
		}
		const size = (o: Bounds) => Math.max(o.x1 - o.x0, o.y1 - o.y0);
		if (dFlat || (!cFlat && size(p) >= size(q))) {
			const [l, r] = split(c, 0.5);
			const m = (c0 + c1) / 2;
			todo.push([l, c0, m, d, d0, d1], [r, m, c1, d, d0, d1]);
		} else {
			const [l, r] = split(d, 0.5);
			const m = (d0 + d1) / 2;
			todo.push([c, c0, c1, l, d0, m], [c, c0, c1, r, m, d1]);
		}
	}
	return out;
}

/** Where a curve turns back up or down (or left or right): between those it goes one way. */
function turns(c: Curve, axis: 'x' | 'y'): number[] {
	if (c.length === 2) return [];
	const [p, q, r, s] = c.map((v) => v[axis]) as [number, number, number, number];
	const [a, b, d] = [3 * (s - 3 * r + 3 * q - p), 6 * (r - 2 * q + p), 3 * (q - p)];
	const roots: number[] = [];
	if (Math.abs(a) < 1e-12) {
		if (Math.abs(b) > 1e-12) roots.push(-d / b);
	} else {
		const under = b * b - 4 * a * d;
		if (under >= 0) roots.push((-b + Math.sqrt(under)) / (2 * a), (-b - Math.sqrt(under)) / (2 * a));
	}
	return roots.filter((t) => t > 1e-6 && t < 1 - 1e-6).sort((m, n) => m - n);
}

function onLine([a, b, c, d]: Curve, eps: number): boolean {
	const length = distance(a!, d!);
	const off = (p: Point) => Math.abs((d!.x - a!.x) * (a!.y - p.y) - (a!.x - p.x) * (d!.y - a!.y)) / length;
	return length > eps && off(b!) < eps && off(c!) < eps;
}

/** Closed outlines as curves; what is open is filled as if it were closed, so it is closed. */
function curvesOf(path: readonly Segment[], eps: number): Curve[] {
	const out: Curve[] = [];
	let [start, at]: Point[] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
	const close = () => {
		if (distance(at!, start!) > eps) out.push([at!, start!]);
		// A tiny gap is closed by moving the end.
		else if (out.length && at !== start) out[out.length - 1] = [...out.at(-1)!.slice(0, -1), start!];
		at = start;
	};
	for (const s of path) {
		if (s.type === 'M') {
			if (out.length) close();
			start = at = { x: s.x, y: s.y };
		} else if (s.type === 'Z') close();
		else {
			const to = { x: s.x, y: s.y };
			let curve: Curve = s.type === 'C' ? [at!, { x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }, to] : [at!, to];
			// A curve without a bend may run back over itself; the line fills the same.
			if (curve.length === 4 && onLine(curve, eps)) curve = [at!, to];
			const b = boxOf(curve);
			if (Math.max(b.x1 - b.x0, b.y1 - b.y0) <= eps) continue;
			out.push(curve);
			at = to;
		}
	}
	if (out.length) close();
	return out;
}

/** Pieces that only go up or only go down, to count how often an outline goes around a point. */
interface Slope {
	curve: Curve;
	box: Bounds;
	up: boolean;
}
const slopes = (curves: readonly Curve[]): Slope[] =>
	curves.flatMap((c) => {
		const at = [0, ...turns(c, 'y'), 1];
		return at.slice(1).map((to, i) => {
			const curve = part(c, at[i]!, to);
			return { curve, box: boxOf(curve), up: curve.at(-1)!.y > curve[0]!.y };
		});
	});
function winding(list: readonly Slope[], p: Point): number {
	let n = 0;
	for (const { curve, box, up } of list) {
		if (box.x1 < p.x) continue;
		const [a, b] = [curve[0]!.y, curve.at(-1)!.y];
		if (!(up ? a <= p.y && p.y < b : b <= p.y && p.y < a)) continue;
		let x = box.x0;
		if (box.x0 <= p.x) {
			let [low, high] = [0, 1];
			for (let i = 0; i < 40; i++) {
				const m = (low + high) / 2;
				if (pointAt(curve, m).y > p.y === up) high = m;
				else low = m;
			}
			x = pointAt(curve, (low + high) / 2).x;
		}
		if (x > p.x) n += up ? 1 : -1;
	}
	return n;
}

interface Piece {
	from: number;
	to: number;
	curve: Curve;
	/** Where it was cut from, to put neighbours together again. */
	source: number;
	t0: number;
	t1: number;
}

/** More than this takes too long to be worth the wait. */
export const MOST_CURVES = 6000;

export function combine(operands: readonly Operand[], how: Combination): Segment[] {
	let result = attempt(operands, how);
	// Shapes that nearly touch can leave an outline open. Moved by far less than can be seen, they do not.
	for (let n = 1; n < 6 && !result.whole; n++) result = attempt(operands, how, n);
	return result.path;
}

function attempt(operands: readonly Operand[], how: Combination, nudge = 0): { path: Segment[]; whole: boolean } {
	const points = operands.flat().flatMap((s) => s.path.flatMap((p) => (p.type === 'Z' ? [] : [p])));
	if (!points.length) return { path: [], whole: true };
	const all = boxOf(points);
	const size = Math.max(all.x1 - all.x0, all.y1 - all.y0) || 1;
	const eps = size * 2e-6;

	const moved = (path: readonly Segment[], i: number) => transformPath(path, [1 + nudge * i * 7e-6, 0, 0, 1, nudge * i * eps * 5.3, nudge * i * eps * 3.1]);
	const shapes = operands.map((o, i) => o.map((s, j) => ({ curves: curvesOf(nudge ? moved(s.path, i + j + 1) : s.path, eps), evenOdd: !!s.evenOdd })));
	const curves = shapes.flat().flatMap((s) => s.curves);
	if (curves.length > MOST_CURVES) throw new Error('These shapes have too many points to combine');
	const outlines = shapes.map((o) => o.map((s) => ({ list: slopes(s.curves), evenOdd: s.evenOdd })));
	const within = (p: Point): boolean => {
		const inside = outlines.map((o) => o.some((s) => (s.evenOdd ? winding(s.list, p) % 2 !== 0 : winding(s.list, p) !== 0)));
		if (how === 'union') return inside.includes(true);
		if (how === 'intersect') return !inside.includes(false);
		if (how === 'subtract') return !!inside[0] && !inside.includes(true, 1);
		return inside.filter(Boolean).length % 2 === 1;
	};

	// Cut everything where it meets something else, or itself.
	const boxes = curves.map(boxOf);
	const cuts: number[][] = curves.map((c) => [0, 1, ...turns(c, 'x'), ...turns(c, 'y')]);
	const order = curves.map((_, i) => i).sort((a, b) => boxes[a]!.x0 - boxes[b]!.x0);
	for (let i = 0; i < order.length; i++) {
		const a = order[i]!;
		for (let j = i + 1; j < order.length; j++) {
			const b = order[j]!;
			if (boxes[b]!.x0 > boxes[a]!.x1 + eps) break;
			if (!meet(boxes[a]!, boxes[b]!, eps)) continue;
			const [c, d] = [curves[a]!, curves[b]!];
			const shared: [number, number][] = [];
			const touch = (t: number | undefined, u: number | undefined) => t !== undefined && u !== undefined && shared.push([t, u]);
			touch(0, locate(d, c[0]!, eps));
			touch(1, locate(d, c.at(-1)!, eps));
			touch(locate(c, d[0]!, eps), 0);
			touch(locate(c, d.at(-1)!, eps), 1);
			for (const [t, u] of shared) {
				cuts[a]!.push(t);
				cuts[b]!.push(u);
			}
			// Curves lying on each other for a stretch meet everywhere there.
			const [t0, t1] = [Math.min(...shared.map((s) => s[0])), Math.max(...shared.map((s) => s[0]))];
			const along = shared.length > 1 && distance(pointAt(c, t0), pointAt(c, t1)) > eps * 4 && [0.25, 0.5, 0.75].every((k) => locate(d, pointAt(c, t0 + (t1 - t0) * k), eps * 2) !== undefined);
			if (along) continue;
			// Where they only just touch, they seem to cross many times: once is enough.
			const met = [...shared.map((s) => ({ s, end: true })), ...crossings(c, d, eps).map((s) => ({ s, end: false }))].sort((x, y) => x.s[0] - y.s[0]);
			const same = (x: [number, number], y: [number, number]) => locate(d, pointAt(c, (x[0] + y[0]) / 2), eps * 8) !== undefined && distance(pointAt(c, x[0]), pointAt(c, y[0])) < size / 20;
			for (let from = 0, to = 1; from < met.length; from = to++) {
				while (to < met.length && same(met[to - 1]!.s, met[to]!.s)) to++;
				const run = met.slice(from, to);
				if (run.some((m) => m.end)) continue;
				const [t, u] = run[run.length >> 1]!.s;
				cuts[a]!.push(t);
				cuts[b]!.push(u);
			}
		}
		// A curve with a loop crosses itself: its parts between turns do not.
		const own = curves[a]!;
		if (own.length === 4) {
			const at = [...new Set([0, 1, ...turns(own, 'x'), ...turns(own, 'y')])].sort((x, y) => x - y);
			for (let m = 0; m + 1 < at.length; m++)
				for (let n = m + 2; n + 1 < at.length; n++)
					for (const [t, u] of crossings(part(own, at[m]!, at[m + 1]!), part(own, at[n]!, at[n + 1]!), eps)) {
						cuts[a]!.push(at[m]! + (at[m + 1]! - at[m]!) * t, at[n]! + (at[n + 1]! - at[n]!) * u);
					}
		}
	}

	// Ends that are as good as equal become the same corner.
	const corners: Point[] = [];
	const cell = eps * 8;
	const grid = new Map<string, number[]>();
	const cornerAt = (p: Point): number => {
		const [gx, gy] = [Math.floor(p.x / cell), Math.floor(p.y / cell)];
		for (let x = gx - 1; x <= gx + 1; x++)
			for (let y = gy - 1; y <= gy + 1; y++) for (const i of grid.get(`${x},${y}`) ?? []) if (distance(corners[i]!, p) <= cell) return i;
		const key = `${gx},${gy}`;
		grid.set(key, [...(grid.get(key) ?? []), corners.push(p) - 1]);
		return corners.length - 1;
	};
	// The ends of the drawn curves first, so that those are the ones kept.
	for (const c of curves) cornerAt(c[0]!);

	const kept: Piece[] = [];
	const seen = new Map<string, Point[]>();
	curves.forEach((c, source) => {
		const at = [...new Set(cuts[source])].sort((a, b) => a - b);
		let t0 = 0;
		for (const t1 of at.slice(1)) {
			const curve = part(c, t0, t1);
			const [from, to] = [cornerAt(curve[0]!), cornerAt(curve.at(-1)!)];
			const middle = pointAt(curve, 0.5);
			if (from === to && distance(middle, corners[from]!) <= cell) {
				// Too short to matter: the next piece begins here instead.
				const last = kept.at(-1);
				if (t1 === 1 && last?.source === source) {
					if (last.t1 === t0) last.t1 = 1;
					else if (last.t0 === t0) last.t0 = 1;
				}
				continue;
			}
			const begin = t0;
			t0 = t1;
			// The same stretch in another outline counts once.
			const key = from < to ? `${from}-${to}` : `${to}-${from}`;
			const twins = seen.get(key) ?? [];
			if (twins.some((p) => distance(p, middle) <= cell)) continue;
			seen.set(key, [...twins, middle]);
			const [a, b] = [pointAt(curve, 0.499), pointAt(curve, 0.501)];
			const l = distance(a, b) || 1;
			// Not so far aside that a short piece at a sharp end sees past the next one.
			const length = distance(curve[0]!, curve.at(-1)!);
			const aside = length && length < cell * 200 ? Math.min(cell, length) / 4000 : cell;
			const side = { x: ((b.y - a.y) / l) * aside, y: (-(b.x - a.x) / l) * aside };
			const right = within({ x: middle.x + side.x, y: middle.y + side.y });
			const left = within({ x: middle.x - side.x, y: middle.y - side.y });
			if (left === right) continue;
			kept.push(left ? { from, to, curve, source, t0: begin, t1 } : { from: to, to: from, curve: [...curve].reverse(), source, t0: t1, t1: begin });
		}
	});

	// Join them: at each corner as many pieces leave as arrive.
	const leaving = new Map<number, Piece[]>();
	for (const p of kept) leaving.set(p.from, [...(leaving.get(p.from) ?? []), p]);
	const balance = new Map<number, number>();
	for (const p of kept) {
		balance.set(p.from, (balance.get(p.from) ?? 0) + 1);
		balance.set(p.to, (balance.get(p.to) ?? 0) - 1);
	}
	const whole = [...balance.values()].every((n) => !n);
	const used = new Set<Piece>();
	const out: Segment[] = [];
	for (const first of kept) {
		if (used.has(first)) continue;
		let ring: Piece[] = [];
		for (let next: Piece | undefined = first; next; ) {
			used.add(next);
			ring.push(next);
			if (next.to === first.from) break;
			const arrived: Piece = next;
			const free: Piece[] = (leaving.get(arrived.to) ?? []).filter((p) => !used.has(p));
			// Going on along the same outline gives the fewest points.
			next = free.find((p) => p.source === arrived.source && p.t0 === arrived.t1) ?? sharpest(arrived, free);
		}
		if (ring.at(-1)!.to !== first.from && ring.length < 2) continue;
		const joins = (a: Piece, b: Piece) => a.source === b.source && a.t1 === b.t0 && a !== b;
		const start = ring.findIndex((p, i) => !joins(ring.at(i - 1)!, p));
		if (start > 0) ring = [...ring.slice(start), ...ring.slice(0, start)];
		const joined: Piece[] = [];
		for (const p of ring) {
			const last = joined.at(-1);
			if (last && joins(last, p)) joined[joined.length - 1] = { ...last, to: p.to, t1: p.t1, curve: [] };
			else joined.push(p);
		}
		// Straight on over a corner that is no corner any more.
		const lines: { curve: Curve; to: Point }[] = [];
		for (const p of joined) {
			const c = curves[p.source]!;
			const curve = p.t0 < p.t1 ? part(c, p.t0, p.t1) : [...part(c, p.t1, p.t0)].reverse();
			const [from, to] = [corners[p.from]!, corners[p.to]!];
			const exact = curve.length === 2 ? [from, to] : [from, curve[1]!, curve[2]!, to];
			const last = lines.at(-1);
			if (last && straight(last.curve, exact, eps)) lines[lines.length - 1] = { curve: [last.curve[0]!, to], to };
			else lines.push({ curve: exact, to });
		}
		while (lines.length > 2 && straight(lines.at(-1)!.curve, lines[0]!.curve, eps)) lines[0] = { curve: [lines.pop()!.curve[0]!, lines[0]!.to], to: lines[0]!.to };
		out.push({ type: 'M', ...pick(lines[0]!.curve[0]!) });
		lines.forEach(({ curve, to }, i) => {
			if (curve.length === 4) out.push({ type: 'C', x1: curve[1]!.x, y1: curve[1]!.y, x2: curve[2]!.x, y2: curve[2]!.y, ...pick(to) });
			else if (i < lines.length - 1) out.push({ type: 'L', ...pick(to) });
		});
		out.push({ type: 'Z' });
	}
	return { path: out, whole };
}
const pick = (p: Point): Point => ({ x: p.x, y: p.y });

/** Whether two lines after each other are one line. */
function straight(a: Curve, b: Curve, eps: number): boolean {
	if (a.length !== 2 || b.length !== 2) return false;
	const [p, q, r] = [a[0]!, a[1]!, b[1]!];
	const length = distance(p, r);
	const forward = (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y) > 0;
	return forward && length > 0 && Math.abs((r.x - p.x) * (p.y - q.y) - (p.x - q.x) * (r.y - p.y)) / length <= eps;
}

/** Where outlines touch in a point, the turn that keeps them apart. */
function sharpest(arrived: Piece, free: readonly Piece[]): Piece | undefined {
	if (free.length < 2) return free[0];
	const back = pointAt(arrived.curve, 0.99);
	const at = arrived.curve.at(-1)!;
	const from = Math.atan2(back.y - at.y, back.x - at.x);
	let [best, most] = [free[0]!, -Infinity];
	for (const p of free) {
		const on = pointAt(p.curve, 0.01);
		const angle = (((Math.atan2(on.y - p.curve[0]!.y, on.x - p.curve[0]!.x) - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
		if (angle > most) [best, most] = [p, angle];
	}
	return best;
}
