/**
 * Context expressions ("when clauses") decide whether a command or keybinding
 * is available, e.g. `editorFocus && !paletteOpen` or
 * `activeEditorType == 'scratch.text'`.
 *
 * They are strings rather than functions so that they can be stored in
 * settings (user keybindings) and, later, declared by sandboxed plugins.
 *
 * Grammar:
 *   expr       := or
 *   or         := and ('||' and)*
 *   and        := unary ('&&' unary)*
 *   unary      := '!' unary | primary
 *   primary    := '(' expr ')' | key (('==' | '!=') literal)?
 *   literal    := 'string' | "string" | number | true | false | bareword
 *   key        := [A-Za-z_][A-Za-z0-9_.:-]*
 */

export interface ContextReader {
	get(key: string): unknown;
}

export type WhenEvaluator = (context: ContextReader) => boolean;

export class WhenSyntaxError extends Error {
	constructor(message: string, readonly expression: string) {
		super(`${message} in when-expression "${expression}"`);
		this.name = 'WhenSyntaxError';
	}
}

type Token =
	| { type: 'and' | 'or' | 'not' | 'lparen' | 'rparen' | 'eq' | 'neq' | 'eof' }
	| { type: 'ident'; value: string }
	| { type: 'literal'; value: string | number | boolean };

const IDENT = /[A-Za-z_][A-Za-z0-9_.:-]*/y;
const NUMBER = /-?\d+(\.\d+)?/y;

function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	while (i < source.length) {
		const ch = source[i]!;
		if (ch === ' ' || ch === '\t' || ch === '\n') {
			i++;
			continue;
		}
		const two = source.slice(i, i + 2);
		if (two === '&&') tokens.push({ type: 'and' }), (i += 2);
		else if (two === '||') tokens.push({ type: 'or' }), (i += 2);
		else if (two === '==') tokens.push({ type: 'eq' }), (i += 2);
		else if (two === '!=') tokens.push({ type: 'neq' }), (i += 2);
		else if (ch === '!') tokens.push({ type: 'not' }), i++;
		else if (ch === '(') tokens.push({ type: 'lparen' }), i++;
		else if (ch === ')') tokens.push({ type: 'rparen' }), i++;
		else if (ch === "'" || ch === '"') {
			const end = source.indexOf(ch, i + 1);
			if (end < 0) throw new WhenSyntaxError('Unterminated string', source);
			tokens.push({ type: 'literal', value: source.slice(i + 1, end) });
			i = end + 1;
		} else {
			NUMBER.lastIndex = i;
			const num = NUMBER.exec(source);
			if (num) {
				tokens.push({ type: 'literal', value: Number(num[0]) });
				i += num[0].length;
				continue;
			}
			IDENT.lastIndex = i;
			const ident = IDENT.exec(source);
			if (!ident) throw new WhenSyntaxError(`Unexpected character "${ch}"`, source);
			const word = ident[0];
			if (word === 'true' || word === 'false') tokens.push({ type: 'literal', value: word === 'true' });
			else tokens.push({ type: 'ident', value: word });
			i += word.length;
		}
	}
	tokens.push({ type: 'eof' });
	return tokens;
}

function parse(source: string): WhenEvaluator {
	const tokens = tokenize(source);
	let pos = 0;
	const peek = () => tokens[pos]!;
	const next = () => tokens[pos++]!;

	const parseOr = (): WhenEvaluator => {
		let left = parseAnd();
		while (peek().type === 'or') {
			next();
			const l = left;
			const r = parseAnd();
			left = (ctx) => l(ctx) || r(ctx);
		}
		return left;
	};

	const parseAnd = (): WhenEvaluator => {
		let left = parseUnary();
		while (peek().type === 'and') {
			next();
			const l = left;
			const r = parseUnary();
			left = (ctx) => l(ctx) && r(ctx);
		}
		return left;
	};

	const parseUnary = (): WhenEvaluator => {
		if (peek().type === 'not') {
			next();
			const inner = parseUnary();
			return (ctx) => !inner(ctx);
		}
		return parsePrimary();
	};

	const parsePrimary = (): WhenEvaluator => {
		const token = next();
		if (token.type === 'lparen') {
			const inner = parseOr();
			if (next().type !== 'rparen') throw new WhenSyntaxError('Expected ")"', source);
			return inner;
		}
		if (token.type === 'literal') {
			const value = Boolean(token.value);
			return () => value;
		}
		if (token.type !== 'ident') throw new WhenSyntaxError('Expected a context key', source);
		const key = token.value;
		const op = peek().type;
		if (op === 'eq' || op === 'neq') {
			next();
			const rhs = next();
			let expected: string | number | boolean;
			if (rhs.type === 'literal') expected = rhs.value;
			else if (rhs.type === 'ident') expected = rhs.value;
			else throw new WhenSyntaxError('Expected a value after comparison', source);
			const negate = op === 'neq';
			return (ctx) => (ctx.get(key) === expected) !== negate;
		}
		return (ctx) => Boolean(ctx.get(key));
	};

	const evaluator = parseOr();
	if (peek().type !== 'eof') throw new WhenSyntaxError('Unexpected trailing input', source);
	return evaluator;
}

const cache = new Map<string, WhenEvaluator>();

/** Compiles (and caches) a when-expression. Throws WhenSyntaxError. */
export function compileWhen(expression: string): WhenEvaluator {
	let evaluator = cache.get(expression);
	if (!evaluator) {
		evaluator = parse(expression);
		cache.set(expression, evaluator);
	}
	return evaluator;
}

/** Evaluates an optional expression; an absent expression is always true. */
export function evaluateWhen(expression: string | undefined, context: ContextReader): boolean {
	if (!expression) return true;
	return compileWhen(expression)(context);
}
