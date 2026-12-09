import { isMap, isSeq, parseDocument, parse as parseYaml } from 'yaml';
import { splitFrontmatter } from './render';

/**
 * Meta Bind (the Obsidian plugin) syntax: input fields bound to front
 * matter (`INPUT[slider(minValue(1), maxValue(10)):rating]`), views that
 * show values (`VIEW[{rating} * 10][math]`) and buttons (`meta-bind-button`
 * blocks) that change them. This file parses the syntax, reads and writes
 * the bound values and evaluates math views; the preview draws the fields.
 */

export interface Argument {
	name: string;
	values: string[];
}

export interface BindTarget {
	/** `frontmatter` (default), `memory` (this note, until closed) or `globalMemory` (all notes). */
	storage: 'frontmatter' | 'memory' | 'globalMemory';
	/** Another note, from `note#property`. */
	file?: string;
	path: (string | number)[];
	raw: string;
}

export interface InputDeclaration {
	kind: 'input';
	type: string;
	args: Argument[];
	target?: BindTarget;
}

export interface ViewDeclaration {
	kind: 'view';
	/** Literal text and `{property}` references in order. */
	parts: (string | BindTarget)[];
	viewType: string;
	args: Argument[];
}

export interface ButtonReference {
	kind: 'button';
	ids: string[];
}

export type Declaration = InputDeclaration | ViewDeclaration | ButtonReference;

/** Splits on `sep` outside brackets, parentheses, braces and quotes. */
function splitTop(text: string, sep: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let quote = '';
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (quote) {
			if (c === '\\') i++;
			else if (c === quote) quote = '';
			continue;
		}
		if (c === '"' || c === "'") quote = c;
		else if ('([{'.includes(c)) depth++;
		else if (')]}'.includes(c)) depth--;
		else if (depth === 0 && text.startsWith(sep, i)) {
			out.push(text.slice(start, i));
			start = i + sep.length;
		}
	}
	out.push(text.slice(start));
	return out;
}

/** Index of the bracket that closes the one at `open`. */
function closing(text: string, open: number): number {
	const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
	const stack: string[] = [];
	let quote = '';
	for (let i = open; i < text.length; i++) {
		const c = text[i]!;
		if (quote) {
			if (c === '\\') i++;
			else if (c === quote) quote = '';
			continue;
		}
		if (c === '"' || c === "'") quote = c;
		else if (pairs[c]) stack.push(pairs[c]);
		else if (c === stack[stack.length - 1]) {
			stack.pop();
			if (!stack.length) return i;
		}
	}
	return -1;
}

const unquote = (v: string) => {
	const t = v.trim();
	return /^(["']).*\1$/s.test(t) ? t.slice(1, -1).replace(/\\(.)/g, '$1') : t;
};

/** `name(a, b), flag` as arguments. */
export function parseArguments(text: string): Argument[] {
	if (!text.trim()) return [];
	return splitTop(text, ',').map((part) => {
		const p = part.trim();
		const open = p.indexOf('(');
		if (open < 0) return { name: p, values: [] };
		const inner = p.slice(open + 1, p.lastIndexOf(')'));
		return { name: p.slice(0, open).trim(), values: inner.trim() ? splitTop(inner, ',').map(unquote) : [] };
	});
}

/** `rating`, `stats.hp`, `list[0]`, `Other Note#rating`, `memory^draft`, `globalMemory^theme`. */
export function parseBindTarget(text: string): BindTarget {
	let raw = text.trim();
	let storage: BindTarget['storage'] = 'frontmatter';
	let file: string | undefined;
	const memory = /^(memory|globalMemory)\^/.exec(raw);
	if (memory) {
		storage = memory[1] as BindTarget['storage'];
		raw = raw.slice(memory[0].length);
	} else {
		const hash = raw.lastIndexOf('#');
		if (hash > 0) {
			file = raw.slice(0, hash).trim();
			raw = raw.slice(hash + 1);
		}
	}
	const path: (string | number)[] = [];
	const re = /([^.[\]]+)|\[(\d+)\]|\["([^"]*)"\]|\['([^']*)'\]/g;
	for (let m = re.exec(raw); m; m = re.exec(raw)) {
		if (m[1] !== undefined) path.push(m[1].trim());
		else if (m[2] !== undefined) path.push(Number(m[2]));
		else path.push(m[3] ?? m[4] ?? '');
	}
	return { storage, file, path, raw: text.trim() };
}

/** Parses an inline field (`INPUT[...]`, `VIEW[...]`, `BUTTON[...]`) or a field on its own line in a `meta-bind` block. */
export function parseDeclaration(text: string): Declaration | { kind: 'error'; message: string } {
	const source = text.trim();
	const head = /^(INPUT|VIEW|BUTTON)\[/.exec(source);
	if (!head) return { kind: 'error', message: `Not a Meta Bind field: ${source}` };
	const open = head[0].length - 1;
	const close = closing(source, open);
	if (close < 0) return { kind: 'error', message: 'Missing closing ]' };
	const inner = source.slice(open + 1, close);

	if (head[1] === 'BUTTON') return { kind: 'button', ids: splitTop(inner, ',').map((s) => s.trim()).filter(Boolean) };

	if (head[1] === 'VIEW') {
		const parts: (string | BindTarget)[] = [];
		let i = 0;
		let literal = '';
		while (i < inner.length) {
			if (inner[i] === '\\' && inner[i + 1] === '{') {
				literal += '{';
				i += 2;
			} else if (inner[i] === '{') {
				const end = closing(inner, i);
				if (end < 0) break;
				if (literal) parts.push(literal);
				literal = '';
				parts.push(parseBindTarget(inner.slice(i + 1, end)));
				i = end + 1;
			} else {
				literal += inner[i++];
			}
		}
		if (literal) parts.push(literal);
		let viewType = 'math';
		let args: Argument[] = [];
		const rest = source.slice(close + 1).trim();
		if (rest.startsWith('[')) {
			const end = closing(rest, 0);
			const spec = rest.slice(1, end < 0 ? undefined : end).trim();
			const paren = spec.indexOf('(');
			viewType = (paren < 0 ? spec : spec.slice(0, paren)).trim() || 'math';
			if (paren >= 0) args = parseArguments(spec.slice(paren + 1, spec.lastIndexOf(')')));
		}
		return { kind: 'view', parts, viewType, args };
	}

	// INPUT[type(args):target]; the type may also be a template name.
	const paren = inner.search(/[(:]/);
	const type = (paren < 0 ? inner : inner.slice(0, paren)).trim();
	let args: Argument[] = [];
	let after = paren < 0 ? '' : inner.slice(paren);
	if (after.startsWith('(')) {
		const end = closing(after, 0);
		if (end < 0) return { kind: 'error', message: 'Missing closing ) in the arguments' };
		args = parseArguments(after.slice(1, end));
		after = after.slice(end + 1);
	}
	const target = after.trim().startsWith(':') ? parseBindTarget(after.trim().slice(1)) : undefined;
	return { kind: 'input', type, args, target: target?.path.length ? target : undefined };
}

export const arg = (args: Argument[], name: string) => args.find((a) => a.name.toLowerCase() === name.toLowerCase());
export const argValue = (args: Argument[], name: string) => arg(args, name)?.values[0];

/** `option(value)` or `option(value, label)` arguments of selects and lists. */
export function options(args: Argument[]): { value: unknown; label: string }[] {
	return args
		.filter((a) => a.name === 'option')
		.map((a) => ({ value: literal(a.values[0] ?? ''), label: a.values[1] ?? a.values[0] ?? '' }));
}

/** An argument value as YAML would read it: numbers, true and false, otherwise text. */
export function literal(value: string): unknown {
	if (value === '') return '';
	try {
		const parsed = parseYaml(value) as unknown;
		return typeof parsed === 'number' || typeof parsed === 'boolean' || parsed === null ? parsed : value;
	} catch {
		return value;
	}
}

// ---- reading and writing values -----------------------------------------------------

export function getPath(data: unknown, path: (string | number)[]): unknown {
	let value = data;
	for (const key of path) {
		if (value === null || typeof value !== 'object') return undefined;
		value = (value as Record<string | number, unknown>)[key];
	}
	return value;
}

export function setPath<T>(data: T, path: (string | number)[], value: unknown): T {
	if (!path.length) return value as T;
	const [key, ...rest] = path as [string | number, ...(string | number)[]];
	const base = (data && typeof data === 'object' ? data : typeof key === 'number' ? [] : {}) as Record<string | number, unknown>;
	const copy = (Array.isArray(base) ? [...base] : { ...base }) as Record<string | number, unknown>;
	copy[key] = setPath(base[key], rest, value);
	return copy as T;
}

/**
 * Sets a front matter property in a note's text, keeping the rest of the
 * front matter (comments, order, quoting) as written. A note without front
 * matter gets one.
 */
export function setFrontmatterValue(text: string, path: (string | number)[], value: unknown): string {
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const { frontmatter, body } = splitFrontmatter(text);
	const doc = parseDocument(frontmatter ?? '');
	if (doc.errors.length) throw new Error(`The front matter is not valid YAML: ${doc.errors[0]!.message.split('\n')[0]}`);
	if (!isMap(doc.contents) && !isSeq(doc.contents) && doc.contents !== null) throw new Error('The front matter is not a list of properties');
	if (value === undefined) doc.deleteIn(path);
	else doc.setIn(path, doc.createNode(value));
	const yaml = doc.toString({ lineWidth: 0, flowCollectionPadding: false }).replace(/\n$/, '').replace(/\n/g, eol);
	const fence = `---${eol}`;
	return `${fence}${yaml === '{}' ? '' : `${yaml}${eol}`}${fence}${body}`;
}

// ---- math views -------------------------------------------------------------------

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
	abs: Math.abs,
	round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
	floor: Math.floor,
	ceil: Math.ceil,
	sqrt: Math.sqrt,
	cbrt: Math.cbrt,
	min: Math.min,
	max: Math.max,
	pow: Math.pow,
	log: (x, b) => (b ? Math.log(x) / Math.log(b) : Math.log(x)),
	log10: Math.log10,
	exp: Math.exp,
	sin: Math.sin,
	cos: Math.cos,
	tan: Math.tan,
	sign: Math.sign,
	mod: (a, b) => a % b
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, true: 1, false: 0 };

/**
 * Evaluates arithmetic (`+ - * / % ^`, parentheses, comparisons, functions
 * such as `round(x, 2)`, `min`, `max`, `sqrt`), with `vars` for names.
 * No JavaScript runs: notes may come from anywhere.
 */
export function evaluate(expression: string, vars: Record<string, unknown> = {}): number {
	const tokens: Tok[] = [];
	const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_][\w]*)|(\*\*|<=|>=|==|!=|&&|\|\||[-+*/%^(),<>!]))/gy;
	let m: RegExpExecArray | null;
	let pos = 0;
	while (pos < expression.length) {
		re.lastIndex = pos;
		m = re.exec(expression);
		if (!m) {
			if (!expression.slice(pos).trim()) break;
			throw new Error(`Unexpected "${expression.slice(pos).trim()[0]}"`);
		}
		pos = re.lastIndex;
		if (m[1] !== undefined) tokens.push({ t: 'num', v: Number(m[1]) });
		else if (m[2] !== undefined) tokens.push({ t: 'id', v: m[2] });
		else if (m[3] !== undefined) tokens.push({ t: 'op', v: m[3] });
	}
	let i = 0;
	const peek = () => tokens[i];
	const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v;
	const expect = (v: string) => {
		if (!isOp(v)) throw new Error(`Expected "${v}"`);
		i++;
	};
	const toNumber = (v: unknown): number => {
		if (typeof v === 'number') return v;
		if (typeof v === 'boolean') return v ? 1 : 0;
		if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
		if (v === null || v === undefined) return 0;
		throw new Error(`"${String(v)}" is not a number`);
	};
	const binary = (next: () => number, ops: string[], apply: (op: string, a: number, b: number) => number) => () => {
		let left = next();
		while (peek()?.t === 'op' && ops.includes(String(peek()!.v))) {
			const op = (tokens[i++] as { v: string }).v;
			left = apply(op, left, next());
		}
		return left;
	};
	const primary = (): number => {
		const tok = tokens[i++];
		if (!tok) throw new Error('Unexpected end');
		if (tok.t === 'num') return tok.v;
		if (tok.t === 'op' && tok.v === '(') {
			const v = or();
			expect(')');
			return v;
		}
		if (tok.t === 'op' && (tok.v === '-' || tok.v === '+' || tok.v === '!')) {
			const v = power();
			return tok.v === '-' ? -v : tok.v === '!' ? Number(!v) : v;
		}
		if (tok.t === 'id') {
			if (isOp('(')) {
				i++;
				const fn = FUNCTIONS[tok.v.toLowerCase()];
				if (!fn) throw new Error(`Unknown function ${tok.v}`);
				const params: number[] = [];
				if (!isOp(')')) {
					params.push(or());
					while (isOp(',')) {
						i++;
						params.push(or());
					}
				}
				expect(')');
				return fn(...params);
			}
			if (tok.v in vars) return toNumber(vars[tok.v]);
			const constant = CONSTANTS[tok.v.toLowerCase()];
			if (constant !== undefined) return constant;
			throw new Error(`Unknown name ${tok.v}`);
		}
		throw new Error(`Unexpected "${tok.v}"`);
	};
	const power = (): number => {
		const base = primary();
		if (isOp('^') || isOp('**')) {
			i++;
			return base ** power();
		}
		return base;
	};
	const product = binary(power, ['*', '/', '%'], (op, a, b) => (op === '*' ? a * b : op === '/' ? a / b : a % b));
	const sum = binary(product, ['+', '-'], (op, a, b) => (op === '+' ? a + b : a - b));
	const compare = binary(sum, ['<', '>', '<=', '>=', '==', '!='], (op, a, b) =>
		Number(op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : op === '>=' ? a >= b : op === '==' ? a === b : a !== b)
	);
	const and = binary(compare, ['&&'], (_, a, b) => Number(!!a && !!b));
	const or = binary(and, ['||'], (_, a, b) => Number(!!a || !!b));
	const result = or();
	if (i < tokens.length) throw new Error(`Unexpected "${(tokens[i] as { v: unknown }).v}"`);
	return result;
}

/** Shows a value in a text view: lists joined with commas, numbers trimmed. */
export function display(value: unknown): string {
	if (value === undefined || value === null) return '';
	if (Array.isArray(value)) return value.map(display).join(', ');
	if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e6) / 1e6);
	if (typeof value === 'object') return JSON.stringify(value);
	return String(value);
}

// ---- buttons ------------------------------------------------------------------------

export interface ButtonAction {
	type: string;
	bindTarget?: string;
	evaluate?: boolean;
	value?: unknown;
	link?: string;
	command?: string;
}

export interface ButtonConfig {
	label: string;
	style: 'default' | 'primary' | 'destructive' | 'plain';
	id?: string;
	hidden?: boolean;
	tooltip?: string;
	cssStyle?: string;
	actions: ButtonAction[];
}

export function parseButton(yaml: string): ButtonConfig {
	const data = (parseYaml(yaml) ?? {}) as Record<string, unknown>;
	const raw = (Array.isArray(data.actions) ? data.actions : data.action ? [data.action] : []) as ButtonAction[];
	const style = typeof data.style === 'string' && ['default', 'primary', 'destructive', 'plain'].includes(data.style) ? (data.style as ButtonConfig['style']) : 'default';
	return {
		label: typeof data.label === 'string' ? data.label : 'Button',
		style,
		id: typeof data.id === 'string' ? data.id : undefined,
		hidden: data.hidden === true,
		tooltip: typeof data.tooltip === 'string' ? data.tooltip : undefined,
		cssStyle: typeof data.cssStyle === 'string' ? data.cssStyle : undefined,
		actions: raw.filter((a) => a && typeof a === 'object' && typeof a.type === 'string')
	};
}

/** Buttons declared in a note with an `id`, which `BUTTON[id]` fields show. */
export function buttonsIn(text: string): Map<string, ButtonConfig> {
	const out = new Map<string, ButtonConfig>();
	const re = /^```meta-bind-button[ \t]*\r?\n([\s\S]*?)^```/gm;
	for (let m = re.exec(text); m; m = re.exec(text)) {
		try {
			const button = parseButton(m[1]!);
			if (button.id) out.set(button.id, button);
		} catch {
			// A broken button shows its error where it is declared.
		}
	}
	return out;
}
