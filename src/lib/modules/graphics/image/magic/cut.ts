/**
 * Finds an object in a picture (GrabCut): colours inside and outside a box
 * are learned, then the cheapest border between them is looked for, along
 * the edges in the picture. Works on a small copy; `refine` brings the
 * result back to full size. No model, no network.
 */
import { polishMask, type Mask } from './mask-tools';

export interface Area {
	x: number;
	y: number;
	w: number;
	h: number;
}
export interface Picture {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}
export type Aim = { box: Area } | { point: { x: number; y: number } };

/** Longest side of the copy that is worked on. */
const WORK = 240;
const K = 5;
const DIMS = 4;

/** Perceptual colour and opacity of each pixel of a scaled-down part of the picture. */
function sample(p: Picture, area: Area, w: number, h: number): Float32Array {
	const out = new Float32Array(w * h * DIMS);
	const lin = LINEAR;
	for (let y = 0, o = 0; y < h; y++) {
		const y0 = area.y + Math.floor((y * area.h) / h);
		const y1 = Math.max(y0 + 1, area.y + Math.floor(((y + 1) * area.h) / h));
		for (let x = 0; x < w; x++, o += DIMS) {
			const x0 = area.x + Math.floor((x * area.w) / w);
			const x1 = Math.max(x0 + 1, area.x + Math.floor(((x + 1) * area.w) / w));
			// A few samples say enough about a large block.
			const sx = Math.max(1, Math.floor((x1 - x0) / 4));
			const sy = Math.max(1, Math.floor((y1 - y0) / 4));
			let r = 0, g = 0, b = 0, a = 0, n = 0;
			for (let yy = y0; yy < y1; yy += sy)
				for (let xx = x0; xx < x1; xx += sx, n++) {
					const i = (yy * p.width + xx) * 4;
					const alpha = p.data[i + 3]! / 255;
					r += lin[p.data[i]!]! * alpha;
					g += lin[p.data[i + 1]!]! * alpha;
					b += lin[p.data[i + 2]!]! * alpha;
					a += alpha;
				}
			lab(r / n, g / n, b / n, out, o);
			out[o + 3] = (a / n) * 60;
		}
	}
	return out;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** CIE Lab of a linear colour. */
export function lab(r: number, g: number, b: number, out: Float32Array, at: number): void {
	const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
	const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
	const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
	out[at] = 116 * y - 16;
	out[at + 1] = 500 * (x - y);
	out[at + 2] = 200 * (y - z);
}

/** A handful of colour groups: middle, spread and share of each. */
class Colors {
	readonly #mean = new Float64Array(K * DIMS);
	readonly #scale = new Float64Array(K * DIMS);
	readonly #base = new Float64Array(K);

	constructor(px: Float32Array, members: Int32Array) {
		const n = members.length;
		const mean = this.#mean;
		// Groups start spread out along the pixels sorted by lightness.
		const sorted = Int32Array.from(members).sort((a, b) => px[a * DIMS]! + px[a * DIMS + 1]! * 0.5 - px[b * DIMS]! - px[b * DIMS + 1]! * 0.5);
		for (let k = 0; k < K; k++) for (let d = 0; d < DIMS; d++) mean[k * DIMS + d] = px[(sorted[Math.min(n - 1, Math.floor(((k + 0.5) * n) / K))] ?? 0) * DIMS + d]!;
		const count = new Float64Array(K);
		const sum = new Float64Array(K * DIMS);
		const square = new Float64Array(K * DIMS);
		for (let round = 0; round < 6; round++) {
			count.fill(0);
			sum.fill(0);
			square.fill(0);
			for (let i = 0; i < n; i++) {
				const o = members[i]! * DIMS;
				let best = 0;
				let least = Infinity;
				for (let k = 0; k < K; k++) {
					let dist = 0;
					for (let d = 0; d < DIMS; d++) dist += (px[o + d]! - mean[k * DIMS + d]!) ** 2;
					if (dist < least) [least, best] = [dist, k];
				}
				count[best]!++;
				for (let d = 0; d < DIMS; d++) {
					sum[best * DIMS + d]! += px[o + d]!;
					square[best * DIMS + d]! += px[o + d]! ** 2;
				}
			}
			for (let k = 0; k < K; k++) if (count[k]) for (let d = 0; d < DIMS; d++) mean[k * DIMS + d] = sum[k * DIMS + d]! / count[k]!;
		}
		for (let k = 0; k < K; k++) {
			let base = count[k] ? -Math.log(count[k]! / n) : 1e6;
			for (let d = 0; d < DIMS; d++) {
				const spread = Math.max(6, count[k] ? square[k * DIMS + d]! / count[k]! - mean[k * DIMS + d]! ** 2 : 1);
				this.#scale[k * DIMS + d] = 0.5 / spread;
				base += 0.5 * Math.log(spread);
			}
			this.#base[k] = base;
		}
	}

	/** How badly a pixel fits these colours. */
	cost(px: Float32Array, at: number): number {
		let best = Infinity;
		for (let k = 0; k < K; k++) {
			let c = this.#base[k]!;
			for (let d = 0; d < DIMS; d++) c += (px[at + d]! - this.#mean[k * DIMS + d]!) ** 2 * this.#scale[k * DIMS + d]!;
			if (c < best) best = c;
		}
		return best;
	}
}

/**
 * The cheapest cut of a grid with 8 neighbours (Dinic's algorithm).
 * `terminal` is what a pixel wins by being foreground (below 0: background);
 * `links` are the costs of parting it from the right, lower left, lower and
 * lower right neighbour. Returns 1 for foreground.
 */
export function gridCut(w: number, h: number, terminal: Float32Array, links: Float32Array): Uint8Array {
	const n = w * h;
	const S = n;
	const T = n + 1;
	const DX = [1, -1, 0, 1];
	const DY = [0, 1, 1, 1];
	// Arcs come in pairs: `a ^ 1` goes back.
	const pairs = n * 5;
	const to = new Int32Array(pairs * 2);
	const cap = new Float32Array(pairs * 2);
	const next = new Int32Array(pairs * 2);
	const head = new Int32Array(n + 2).fill(-1);
	let m = 0;
	const link = (a: number, b: number, there: number, back: number) => {
		to[m] = b; cap[m] = there; next[m] = head[a]!; head[a] = m++;
		to[m] = a; cap[m] = back; next[m] = head[b]!; head[b] = m++;
	};
	for (let y = 0, i = 0; y < h; y++)
		for (let x = 0; x < w; x++, i++) {
			for (let k = 0; k < 4; k++) {
				const [nx, ny] = [x + DX[k]!, y + DY[k]!];
				if (nx >= 0 && nx < w && ny < h && links[i * 4 + k]! > 0) link(i, ny * w + nx, links[i * 4 + k]!, links[i * 4 + k]!);
			}
			const t = terminal[i]!;
			if (t > 0) link(S, i, t, 0);
			else if (t < 0) link(i, T, -t, 0);
		}
	const EPS = 1e-3;
	const level = new Int32Array(n + 2);
	const queue = new Int32Array(n + 2);
	const arc = new Int32Array(n + 2);
	const path = new Int32Array(n + 2);
	const reach = (): boolean => {
		level.fill(-1);
		level[S] = 0;
		queue[0] = S;
		for (let at = 0, end = 1; at < end; at++) {
			const u = queue[at]!;
			for (let a = head[u]!; a >= 0; a = next[a]!) {
				const v = to[a]!;
				if (level[v]! >= 0 || cap[a]! <= EPS) continue;
				level[v] = level[u]! + 1;
				queue[end++] = v;
			}
		}
		return level[T]! >= 0;
	};
	while (reach()) {
		arc.set(head);
		let depth = 0;
		let u = S;
		for (;;) {
			if (u === T) {
				let flow = Infinity;
				for (let i = 0; i < depth; i++) flow = Math.min(flow, cap[path[i]!]!);
				let back = 0;
				for (let i = depth - 1; i >= 0; i--) {
					const a = path[i]!;
					cap[a]! -= flow;
					cap[a ^ 1]! += flow;
					if (cap[a]! <= EPS) back = i;
				}
				depth = back;
				u = to[path[back]! ^ 1]!;
				continue;
			}
			let a = arc[u]!;
			while (a >= 0 && !(cap[a]! > EPS && level[to[a]!]! === level[u]! + 1)) a = next[a]!;
			arc[u] = a;
			if (a >= 0) {
				path[depth++] = a;
				u = to[a]!;
			} else {
				if (u === S) break;
				level[u] = -1;
				u = to[path[--depth]! ^ 1]!;
			}
		}
	}
	const out = new Uint8Array(n);
	for (let i = 0; i < n; i++) out[i] = level[i]! >= 0 ? 1 : 0;
	return out;
}

const SURE = 1e4;

/** The object in the box, or the one at the point, as a mask of the whole picture (1 is selected). */
export function findObject(picture: Picture, aim: Aim): Uint8Array {
	const { width: W, height: H } = picture;
	const box = 'box' in aim ? clamp(aim.box, W, H) : undefined;
	const whole = { x: 0, y: 0, w: W, h: H };
	// Around the box there has to be background to learn from.
	const area = box ? clamp({ x: box.x - box.w * 0.35 - 4, y: box.y - box.h * 0.35 - 4, w: box.w * 1.7 + 8, h: box.h * 1.7 + 8 }, W, H) : whole;
	const scale = Math.min(1, WORK / Math.max(area.w, area.h));
	const w = Math.max(1, Math.round(area.w * scale));
	const h = Math.max(1, Math.round(area.h * scale));
	const px = sample(picture, area, w, h);
	const n = w * h;

	/** 1: surely in, 2: surely out. */
	const sure = new Uint8Array(n);
	let mask: Uint8Array = new Uint8Array(n);
	const point = 'point' in aim ? { x: Math.min(w - 1, Math.floor((aim.point.x - area.x) * scale)), y: Math.min(h - 1, Math.floor((aim.point.y - area.y) * scale)) } : undefined;
	if (box) {
		const x0 = Math.round((box.x - area.x) * scale);
		const y0 = Math.round((box.y - area.y) * scale);
		const x1 = Math.round((box.x + box.w - area.x) * scale);
		const y1 = Math.round((box.y + box.h - area.y) * scale);
		for (let y = 0, i = 0; y < h; y++)
			for (let x = 0; x < w; x++, i++) {
				const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
				if (inside) mask[i] = 1;
				else sure[i] = 2;
			}
	} else {
		const r = Math.max(1, Math.round(Math.max(w, h) * 0.012));
		mask = near(px, w, h, point!, 9 + 3 * r);
		for (let y = -r; y <= r; y++)
			for (let x = -r; x <= r; x++) {
				const [cx, cy] = [point!.x + x, point!.y + y];
				if (x * x + y * y <= r * r && cx >= 0 && cy >= 0 && cx < w && cy < h) mask[cy * w + cx] = sure[cy * w + cx] = 1;
			}
	}
	// A box over the whole picture leaves nothing outside: its edge is background then.
	if (!sure.includes(2)) {
		for (let x = 0; x < w; x++) for (const i of [x, (h - 1) * w + x]) if (!mask[i] || box) [sure[i], mask[i]] = [2, 0];
		for (let y = 0; y < h; y++) for (const i of [y * w, y * w + w - 1]) if (!mask[i] || box) [sure[i], mask[i]] = [2, 0];
	}

	const links = edges(px, w, h);
	const terminal = new Float32Array(n);
	for (let round = 0; round < 4; round++) {
		const inside: number[] = [];
		const outside: number[] = [];
		for (let i = 0; i < n; i++) (mask[i] ? inside : outside).push(i);
		if (inside.length < K || outside.length < K) break;
		const fore = new Colors(px, Int32Array.from(inside));
		const back = new Colors(px, Int32Array.from(outside));
		for (let i = 0; i < n; i++) terminal[i] = sure[i] === 1 ? SURE : sure[i] === 2 ? -SURE : back.cost(px, i * DIMS) - fore.cost(px, i * DIMS);
		const cut = gridCut(w, h, terminal, links);
		let changed = 0;
		for (let i = 0; i < n; i++) if (cut[i] !== mask[i]) changed++;
		mask = cut;
		if (changed < n * 0.001) break;
	}
	const small: Mask = { width: w, height: h, data: polishMask({ width: w, height: h, data: mask }, point) };
	return refine(picture, area, small, px);
}

/** The pixels around a point that are like it, as a first guess of the object. */
function near(px: Float32Array, w: number, h: number, at: { x: number; y: number }, limit: number): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(w * h);
	const start = at.y * w + at.x;
	const stack = [start];
	out[start] = 1;
	while (stack.length) {
		const i = stack.pop()!;
		const x = i % w;
		for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
			if (j < 0 || j >= out.length || out[j]) continue;
			let far = 0;
			for (let d = 0; d < DIMS; d++) far += (px[j * DIMS + d]! - px[start * DIMS + d]!) ** 2;
			if (far > limit * limit * 2) continue;
			out[j] = 1;
			stack.push(j);
		}
	}
	return out;
}

/** Costs of parting neighbours: low where the colour changes. */
function edges(px: Float32Array, w: number, h: number): Float32Array {
	const out = new Float32Array(w * h * 4);
	const [DX, DY] = [[1, -1, 0, 1], [0, 1, 1, 1]];
	let sum = 0;
	let count = 0;
	for (let y = 0, i = 0; y < h; y++)
		for (let x = 0; x < w; x++, i++)
			for (let k = 0; k < 4; k++) {
				const [nx, ny] = [x + DX[k]!, y + DY[k]!];
				if (nx < 0 || nx >= w || ny >= h) {
					out[i * 4 + k] = -1;
					continue;
				}
				let d = 0;
				for (let c = 0; c < DIMS; c++) d += (px[i * DIMS + c]! - px[(ny * w + nx) * DIMS + c]!) ** 2;
				out[i * 4 + k] = d;
				sum += d;
				count++;
			}
	const beta = count / (2 * sum || 1);
	for (let i = 0; i < out.length; i++) out[i] = out[i]! < 0 ? 0 : ((i & 3) % 2 ? 28 : 40) * Math.exp(-beta * out[i]!) + 1;
	return out;
}

/** The mask at full size. Along its edge every pixel goes with the side whose nearby colours it is most like. */
function refine(p: Picture, area: Area, small: Mask, px: Float32Array): Uint8Array {
	const { width: w, height: h, data } = small;
	const out = new Uint8Array(p.width * p.height);
	const own = new Float32Array(3);
	for (let y = 0; y < area.h; y++) {
		const fy = ((y + 0.5) * h) / area.h - 0.5;
		const cy = Math.min(h - 1, Math.max(0, Math.round(fy)));
		for (let x = 0; x < area.w; x++) {
			const fx = ((x + 0.5) * w) / area.w - 0.5;
			const cx = Math.min(w - 1, Math.max(0, Math.round(fx)));
			const value = data[cy * w + cx]!;
			const at = (area.y + y) * p.width + area.x + x;
			out[at] = value;
			if (w === area.w && h === area.h) continue;
			const edge =
				(cx > 0 && data[cy * w + cx - 1] !== value) || (cx < w - 1 && data[cy * w + cx + 1] !== value) ||
				(cy > 0 && data[(cy - 1) * w + cx] !== value) || (cy < h - 1 && data[(cy + 1) * w + cx] !== value);
			if (!edge) continue;
			const i = at * 4;
			lab(LINEAR[p.data[i]!]!, LINEAR[p.data[i + 1]!]!, LINEAR[p.data[i + 2]!]!, own, 0);
			let vote = 0;
			for (let sy = Math.max(0, cy - 2); sy <= Math.min(h - 1, cy + 2); sy++)
				for (let sx = Math.max(0, cx - 2); sx <= Math.min(w - 1, cx + 2); sx++) {
					const s = (sy * w + sx) * DIMS;
					const colour = (px[s]! - own[0]!) ** 2 + (px[s + 1]! - own[1]!) ** 2 + (px[s + 2]! - own[2]!) ** 2;
					const weight = Math.exp(-((sx - fx) ** 2 + (sy - fy) ** 2) / 2.5 - colour / 150);
					vote += data[sy * w + sx] ? weight : -weight;
				}
			if (Math.abs(vote) > 1e-6) out[at] = vote > 0 ? 1 : 0;
		}
	}
	return out;
}

export function clamp(a: Area, width: number, height: number): Area {
	const x = Math.max(0, Math.min(width - 1, Math.floor(a.x)));
	const y = Math.max(0, Math.min(height - 1, Math.floor(a.y)));
	return { x, y, w: Math.max(1, Math.min(width, Math.ceil(a.x + a.w)) - x), h: Math.max(1, Math.min(height, Math.ceil(a.y + a.h)) - y) };
}
