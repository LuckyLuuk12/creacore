import type { Animation, Channel, DataPoint, Keyframe, Vec3 } from './types';

/**
 * Animation playback: keyframes sampled at a time, with linear, smooth
 * (Catmull-Rom) and step interpolation, and values that may be Molang
 * expressions (`math.sin(q.anim_time * 90) * 10`).
 */

type Scope = { time: number };
type Fn = (scope: Scope) => number;

const cache = new Map<string, Fn>();

/** Evaluates a Molang expression; unknown names are 0, errors give 0. */
export function molang(expression: string | number, time: number): number {
	if (typeof expression === 'number') return expression;
	let fn = cache.get(expression);
	if (!fn) {
		try {
			fn = compile(expression);
		} catch {
			fn = () => 0;
		}
		if (cache.size > 2000) cache.clear();
		cache.set(expression, fn);
	}
	const value = fn({ time });
	return Number.isFinite(value) ? value : 0;
}

type Token = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(src: string): Token[] {
	const out: Token[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i]!;
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?f?/i.exec(src.slice(i));
		if (num) {
			out.push({ t: 'num', v: parseFloat(num[0]) });
			i += num[0].length;
			continue;
		}
		const id = /^[a-z_][a-z0-9_.]*/i.exec(src.slice(i));
		if (id) {
			out.push({ t: 'id', v: id[0].toLowerCase() });
			i += id[0].length;
			continue;
		}
		const op = /^(<=|>=|==|!=|&&|\|\||\?\?|[-+*/()<>!?:,])/.exec(src.slice(i));
		if (!op) throw new Error(`Unexpected "${c}"`);
		out.push({ t: 'op', v: op[0] });
		i += op[0].length;
	}
	return out;
}

const DEG = Math.PI / 180;
const FUNCTIONS: Record<string, (...a: number[]) => number> = {
	'math.sin': (a) => Math.sin(a * DEG),
	'math.cos': (a) => Math.cos(a * DEG),
	'math.asin': (a) => Math.asin(a) / DEG,
	'math.acos': (a) => Math.acos(a) / DEG,
	'math.atan': (a) => Math.atan(a) / DEG,
	'math.atan2': (y, x) => Math.atan2(y, x) / DEG,
	'math.abs': Math.abs,
	'math.sqrt': Math.sqrt,
	'math.pow': Math.pow,
	'math.exp': Math.exp,
	'math.ln': Math.log,
	'math.floor': Math.floor,
	'math.ceil': Math.ceil,
	'math.round': Math.round,
	'math.trunc': Math.trunc,
	'math.sign': Math.sign,
	'math.min': Math.min,
	'math.max': Math.max,
	'math.mod': (a, b) => a % b,
	'math.clamp': (v, lo, hi) => Math.min(Math.max(v, lo), hi),
	'math.lerp': (a, b, t) => a + (b - a) * t,
	'math.lerprotate': (a, b, t) => a + ((((b - a) % 360) + 540) % 360 - 180) * t,
	'math.hermite_blend': (t) => 3 * t * t - 2 * t * t * t,
	'math.random': (lo, hi) => (lo + hi) / 2,
	'math.random_integer': (lo, hi) => Math.round((lo + hi) / 2),
	'math.die_roll': (n, lo, hi) => (n * (lo + hi)) / 2
};
const TIME_NAMES = ['q.anim_time', 'query.anim_time', 'q.life_time', 'query.life_time', 'q.time_stamp', 'query.time_stamp'];

function compile(source: string): Fn {
	// Statements: the `return` one counts, else the last.
	const parts = source.split(';').map((s) => s.trim()).filter(Boolean);
	const chosen = parts.find((p) => /^return\b/i.test(p))?.replace(/^return\s*/i, '') ?? parts[parts.length - 1] ?? '0';
	const tokens = tokenize(chosen);
	let i = 0;
	const peek = () => tokens[i];
	const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v;
	const expect = (v: string) => {
		if (!isOp(v)) throw new Error(`Expected ${v}`);
		i++;
	};
	const binary = (next: () => Fn, ops: Record<string, (a: number, b: number) => number>) => (): Fn => {
		let left = next();
		while (peek()?.t === 'op' && ops[peek()!.v]) {
			const op = ops[tokens[i++]!.v]!;
			const l = left;
			const r = next();
			left = (s) => op(l(s), r(s));
		}
		return left;
	};
	const primary = (): Fn => {
		const tok = tokens[i++];
		if (!tok) throw new Error('Unexpected end');
		if (tok.t === 'num') return () => tok.v;
		if (tok.t === 'op' && tok.v === '(') {
			const e = ternary();
			expect(')');
			return e;
		}
		if (tok.t === 'op' && tok.v === '-') {
			const e = unary();
			return (s) => -e(s);
		}
		if (tok.t === 'op' && tok.v === '!') {
			const e = unary();
			return (s) => (e(s) ? 0 : 1);
		}
		if (tok.t === 'id') {
			if (tok.v === 'math.pi') return () => Math.PI;
			if (isOp('(')) {
				i++;
				const args: Fn[] = [];
				while (!isOp(')')) {
					args.push(ternary());
					if (isOp(',')) i++;
					else break;
				}
				expect(')');
				const fn = FUNCTIONS[tok.v];
				return fn ? (s) => fn(...args.map((a) => a(s))) : () => 0;
			}
			if (TIME_NAMES.includes(tok.v)) return (s) => s.time;
			if (tok.v === 'true') return () => 1;
			return () => 0;
		}
		throw new Error('Unexpected token');
	};
	const unary = (): Fn => primary();
	const mul = binary(unary, { '*': (a, b) => a * b, '/': (a, b) => (b === 0 ? 0 : a / b) });
	const add = binary(mul, { '+': (a, b) => a + b, '-': (a, b) => a - b });
	const rel = binary(add, { '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b) });
	const eq = binary(rel, { '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b) });
	const and = binary(eq, { '&&': (a, b) => +(!!a && !!b) });
	const or = binary(and, { '||': (a, b) => +(!!a || !!b), '??': (a) => a });
	const ternary = (): Fn => {
		const cond = or();
		if (!isOp('?')) return cond;
		i++;
		const yes = ternary();
		if (!isOp(':')) return (s) => (cond(s) ? yes(s) : 0);
		i++;
		const no = ternary();
		return (s) => (cond(s) ? yes(s) : no(s));
	};
	const fn = ternary();
	if (i < tokens.length) throw new Error('Unexpected input');
	return fn;
}

const value = (p: DataPoint, time: number): Vec3 => [molang(p.x, time), molang(p.y, time), molang(p.z, time)];

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
	const t2 = t * t;
	const t3 = t2 * t;
	return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** A channel's value at `time`, or undefined when the channel has no keyframes. */
export function sampleChannel(frames: Keyframe[], channel: Channel, time: number): Vec3 | undefined {
	const list = frames.filter((f) => f.channel === channel);
	if (!list.length) return undefined;
	const first = list[0]!;
	const last = list[list.length - 1]!;
	if (time <= first.time) return value(first.points[0]!, time);
	if (time >= last.time) return value(last.points[last.points.length - 1]!, time);
	let i = 0;
	while (i < list.length - 2 && list[i + 1]!.time <= time) i++;
	const a = list[i]!;
	const b = list[i + 1]!;
	const start = value(a.points[a.points.length - 1]!, time);
	if (a.interpolation === 'step') return start;
	const end = value(b.points[0]!, time);
	const alpha = b.time === a.time ? 1 : (time - a.time) / (b.time - a.time);
	if (a.interpolation === 'catmullrom' || b.interpolation === 'catmullrom') {
		const before = i > 0 ? value(list[i - 1]!.points.at(-1)!, time) : start;
		const after = i + 2 < list.length ? value(list[i + 2]!.points[0]!, time) : end;
		return [0, 1, 2].map((k) => catmull(before[k]!, start[k]!, end[k]!, after[k]!, alpha)) as Vec3;
	}
	return [0, 1, 2].map((k) => start[k]! + (end[k]! - start[k]!) * alpha) as Vec3;
}

/** Where `time` lands in an animation of this length and loop mode. */
export function animationTime(animation: Animation, time: number): number {
	const length = animation.length || Math.max(0, ...Object.values(animation.bones).flatMap((f) => f.map((k) => k.time)));
	if (animation.loop === 'loop' && length > 0) return time % length;
	return Math.min(time, length);
}

export function animationLength(animation: Animation): number {
	return animation.length || Math.max(0, ...Object.values(animation.bones).flatMap((f) => f.map((k) => k.time)));
}
