import { addEntry, adopt, breakOf, Digits, pathOf, Problem, removeEntry, splice, type Action, type DataNode, type Format, type Plain } from './node';

/** TOML (https://toml.io), read with the place of everything, so that changes leave the rest as it is. */

/** The lines under a `[header]`. */
interface Section {
	node: DataNode;
	/** From the header to where the next one starts. */
	from: number;
	to: number;
	/** After its last value, where a new one goes. */
	end: number;
}

interface Extra {
	/** Written between { } or [ ]. */
	inline?: boolean;
	/** Made by the first part of `a.b.c`. */
	implied?: boolean;
	/** `[[name]]` */
	tables?: boolean;
}
const extra = new WeakMap<DataNode, Extra>();
const sections = new WeakMap<DataNode, Section[]>();
const flag = (node: DataNode): Extra => extra.get(node) ?? extra.set(node, {}).get(node)!;

const BARE = /[A-Za-z0-9_-]/;
const DATE = /^\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)?)?|^\d\d:\d\d(?::\d\d(?:\.\d+)?)?/;
const NUMBER = /^[+-]?(?:0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|inf|nan|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)/;

class Reader {
	at = 0;
	constructor(readonly text: string) {}
	fail(message: string, at = this.at): never {
		throw new Problem(message, at);
	}
	space(lines = false): void {
		for (;;) {
			const c = this.text[this.at];
			if (c === ' ' || c === '\t' || (lines && (c === '\n' || c === '\r'))) this.at++;
			else if (lines && c === '#') {
				const end = this.text.indexOf('\n', this.at);
				this.at = end < 0 ? this.text.length : end;
			} else return;
		}
	}
	/** After a value or header: only a comment until the end of the line. */
	rest(): void {
		this.space();
		if (this.text[this.at] === '#') {
			const end = this.text.indexOf('\n', this.at);
			this.at = end < 0 ? this.text.length : end;
		}
		if (this.text[this.at] === '\r') this.at++;
		if (this.at < this.text.length && this.text[this.at] !== '\n') this.fail('Only one value can stand on a line');
		this.at++;
	}
	string(): string {
		const quote = this.text[this.at]!;
		const from = this.at;
		const long = this.text.startsWith(quote.repeat(3), this.at);
		this.at += long ? 3 : 1;
		if (long && this.text[this.at] === '\r') this.at++;
		if (long && this.text[this.at] === '\n') this.at++;
		let out = '';
		for (;;) {
			const c = this.text[this.at];
			if (c === undefined || (c === '\n' && !long)) this.fail('This text has no closing quote', from);
			if (c === quote && (!long || this.text.startsWith(quote.repeat(3), this.at))) {
				this.at += long ? 3 : 1;
				// Up to two quotes can stand before the closing three.
				while (long && this.text[this.at] === quote) {
					out += quote;
					this.at++;
				}
				return out;
			}
			if (c !== '\\' || quote === "'") {
				out += c;
				this.at++;
				continue;
			}
			const e = this.text[this.at + 1] ?? '';
			this.at += 2;
			const simple = ({ b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' } as Record<string, string>)[e];
			const length = { x: 2, u: 4, U: 8 }[e];
			if (simple !== undefined) out += simple;
			else if (length) {
				const code = parseInt(this.text.slice(this.at, this.at + length), 16);
				if (!(code <= 0x10ffff)) this.fail('This is no character');
				out += String.fromCodePoint(code);
				this.at += length;
			} else if (long && /\s/.test(e)) {
				this.at--;
				while (/\s/.test(this.text[this.at] ?? '')) this.at++;
			} else this.fail(`\\${e} is not known`, this.at - 2);
		}
	}
	key(): { parts: string[]; from: number; to: number; last: number } {
		const parts: string[] = [];
		const from = this.at;
		for (;;) {
			this.space();
			const last = this.at;
			const c = this.text[this.at];
			if (c === '"' || c === "'") parts.push(this.string());
			else {
				while (BARE.test(this.text[this.at] ?? '')) this.at++;
				if (this.at === last) this.fail('A name is expected here');
				parts.push(this.text.slice(last, this.at));
			}
			const to = this.at;
			this.space();
			if (this.text[this.at] !== '.') return { parts, from, to, last };
			this.at++;
		}
	}
	value(depth = 0): DataNode {
		if (depth > 200) this.fail('The data goes too deep');
		const from = this.at;
		const c = this.text[this.at];
		if (c === '"' || c === "'") {
			const value = this.string();
			return { kind: 'string', value, from, to: this.at };
		}
		if (c === '[' || c === '{') {
			const node: DataNode = { kind: c === '[' ? 'array' : 'object', children: [], from, to: from };
			flag(node).inline = true;
			this.at++;
			for (;;) {
				this.space(true);
				if (this.text[this.at] === (c === '[' ? ']' : '}')) break;
				if (c === '[') {
					const child = this.value(depth + 1);
					child.key = node.children!.length;
					adopt(node, child);
				} else this.pair(node, depth + 1);
				this.space(true);
				if (this.text[this.at] === ',') this.at++;
				else if (this.text[this.at] !== (c === '[' ? ']' : '}')) this.fail(`A comma or ${c === '[' ? ']' : '}'} is expected here`);
			}
			node.to = ++this.at;
			return node;
		}
		const rest = this.text.slice(this.at, this.at + 200);
		const date = DATE.exec(rest)?.[0];
		const word = date ?? /^(true|false)\b/.exec(rest)?.[0] ?? NUMBER.exec(rest)?.[0];
		if (!word) this.fail('A value is expected here');
		this.at += word.length;
		if (date) return { kind: 'date', value: date, from, to: this.at };
		if (word === 'true' || word === 'false') return { kind: 'boolean', value: word === 'true', from, to: this.at };
		return { kind: 'number', value: word.replace(/_/g, ''), from, to: this.at };
	}
	pair(into: DataNode, depth = 0): DataNode {
		const key = this.key();
		if (this.text[this.at] !== '=') this.fail('A = is expected here');
		this.at++;
		this.space();
		const value = this.value(depth);
		let node = into;
		for (const part of key.parts.slice(0, -1)) node = step(this, node, part, key.from);
		if (node.children!.some((c) => c.key === key.parts.at(-1))) this.fail(`"${key.parts.join('.')}" is there twice`, key.from);
		value.key = key.parts.at(-1)!;
		[value.keyFrom, value.keyTo] = [key.last, key.to];
		adopt(node, value);
		return value;
	}
}

function step(reader: Reader, node: DataNode, part: string, at: number): DataNode {
	const found = node.children!.find((c) => c.key === part);
	if (found) {
		const inside = flag(found).tables ? found.children!.at(-1)! : found;
		if (inside.kind !== 'object') reader.fail(`"${part}" is a value already`, at);
		return inside;
	}
	const made: DataNode = { kind: 'object', key: part, children: [], from: at, to: at };
	flag(made).implied = true;
	adopt(node, made);
	return made;
}

function parse(text: string): DataNode {
	const reader = new Reader(text);
	const root: DataNode = { kind: 'object', children: [], from: 0, to: text.length };
	let section: Section = { node: root, from: 0, to: text.length, end: 0 };
	const all = [section];
	for (;;) {
		reader.space(true);
		if (reader.at >= text.length) break;
		const from = reader.at;
		if (text[from] !== '[') {
			reader.pair(section.node);
			section.end = reader.at;
			reader.rest();
			continue;
		}
		const many = text[from + 1] === '[';
		reader.at += many ? 2 : 1;
		const key = reader.key();
		if (!text.startsWith(many ? ']]' : ']', reader.at)) reader.fail('A ] is expected here');
		reader.at += many ? 2 : 1;
		const end = reader.at;
		reader.rest();
		let node = root;
		for (const part of key.parts.slice(0, -1)) node = step(reader, node, part, from);
		const name = key.parts.at(-1)!;
		let here = node.children!.find((c) => c.key === name);
		if (many) {
			if (!here) {
				here = { kind: 'array', key: name, children: [], from, to: from };
				flag(here).tables = true;
				adopt(node, here);
			} else if (!flag(here).tables) reader.fail(`"${name}" is a value already`, from);
			const item: DataNode = { kind: 'object', key: here.children!.length, children: [], from, to: from };
			adopt(here, item);
			here = item;
		} else if (!here) {
			here = { kind: 'object', key: name, children: [], from, to: from };
			adopt(node, here);
		} else if (here.kind !== 'object' || !flag(here).implied) reader.fail(`"${name}" is there twice`, from);
		else {
			flag(here).implied = false;
			here.from = here.to = from;
		}
		if (!many) [here.keyFrom, here.keyTo] = [key.last, key.to];
		// A comment right above a header belongs to it.
		let start = from;
		for (;;) {
			const line = text.lastIndexOf('\n', start - 2) + 1;
			if (line >= start || !/^[ \t]*#/.test(text.slice(line, start))) break;
			start = line;
		}
		section.to = start;
		section = { node: here, from: start, to: text.length, end };
		all.push(section);
	}
	sections.set(root, all);
	return root;
}

const bare = (key: string): string => (/^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key));
function write(value: Plain | Digits): string {
	if (value instanceof Digits) return value.text;
	if (value === null) throw new Error('TOML has no empty value');
	if (Array.isArray(value)) return `[${value.map(write).join(', ')}]`;
	if (typeof value === 'object') return Object.keys(value).length ? `{ ${Object.entries(value).map(([k, v]) => `${bare(k)} = ${write(v)}`).join(', ')} }` : '{}';
	return typeof value === 'string' ? JSON.stringify(value).replace(/\x7f/g, '\\u007f') : String(value);
}

function apply(text: string, action: Action): string {
	const nl = breakOf(text);
	const node = action.do === 'add' ? action.parent : action.node;
	let root = node;
	while (root.parent) root = root.parent;
	const all = sections.get(root) ?? [];
	const inside = (n: DataNode): Section[] => all.filter((s) => { for (let p: DataNode | undefined = s.node; p; p = p.parent) if (p === n) return s.node !== root; return false; });
	const inline = (n: DataNode | undefined) => !!n && !!flag(n).inline;
	switch (action.do) {
		case 'set':
			if (isTable(node)) throw new Error('A table is changed through its values');
			return splice(text, node.from, node.to, node.kind === 'date' && typeof action.value === 'string' && DATE.exec(action.value)?.[0] === action.value ? action.value : write(action.value));
		case 'rename': {
			if (node.keyFrom === undefined || inside(node).length > 1 || (flag(node).implied && node.children!.length)) throw new Error('This name stands in several places. Change it in the source.');
			return splice(text, node.keyFrom, node.keyTo!, bare(action.key));
		}
		case 'remove': {
			if (inline(node.parent)) return removeEntry(text, node);
			if (!isTable(node)) return dropLines(text, [[node.keyFrom!, node.to]]);
			const parts: [number, number][] = inside(node).map((s) => [s.from, s.to]);
			// Values written as `a.b = 1` under another header.
			const loose = (n: DataNode) => {
				for (const c of n.children ?? []) {
					if (isTable(c)) loose(c);
					else if (!parts.some(([a, b]) => c.from >= a && c.from < b)) lines.push([c.keyFrom!, c.to]);
				}
			};
			const lines: [number, number][] = [];
			loose(node);
			return dropLines(text, lines, parts);
		}
		case 'add': {
			const { parent, value } = action;
			if (inline(parent)) return addEntry(text, parent, () => (action.key === undefined ? write(value) : `${bare(action.key)} = ${write(value)}`), undefined, true);
			if (parent.kind === 'array') return `${text.trimEnd()}${nl}${nl}[[${pathOf(parent).filter((p) => typeof p === 'string').map((p) => bare(p)).join('.')}]]${nl}${typeof value === 'object' && value && !Array.isArray(value) ? Object.entries(value).map(([k, v]) => `${bare(k)} = ${write(v)}${nl}`).join('') : ''}`;
			const line = `${bare(action.key!)} = ${write(value)}`;
			const section = all.find((s) => s.node === parent);
			if (!section) return `${text.trimEnd()}${nl}${nl}[${pathOf(parent).map((p) => bare(String(p))).join('.')}]${nl}${line}${nl}`;
			if (!section.end) return splice(text, 0, 0, `${line}${nl}${section.to < text.length ? nl : ''}`);
			const end = text.indexOf('\n', section.end);
			return end < 0 ? `${text}${nl}${line}${nl}` : splice(text, end + 1, end + 1, `${line}${nl}`);
		}
		case 'duplicate': {
			if (inline(node.parent)) return addEntry(text, node.parent!, () => (node.keyFrom === undefined ? '' : `${bare(`${node.key}_copy`)} = `) + text.slice(node.from, node.to), node);
			if (isTable(node)) {
				if (node.parent?.kind !== 'array') throw new Error('A table can only be copied in the source');
				const parts = inside(node);
				const copy = parts.map((s) => text.slice(s.from, s.to)).join('').trimEnd();
				const at = parts.at(-1)!.to;
				return `${text.slice(0, at).trimEnd()}${nl}${nl}${copy}${nl}${text.slice(at).trim() ? nl + text.slice(at) : ''}`;
			}
			const end = text.indexOf('\n', node.to);
			const line = `${bare(`${node.key}_copy`)} = ${text.slice(node.from, node.to)}`;
			return end < 0 ? `${text}${nl}${line}` : splice(text, end + 1, end + 1, `${line}${nl}`);
		}
	}
}

const isTable = (node: DataNode): boolean => (node.kind === 'object' || node.kind === 'array') && !flag(node).inline;

/** Removes whole lines, from the last to the first. */
function dropLines(text: string, places: [number, number][], blocks: [number, number][] = []): string {
	const lines = places.map(([from, to]): [number, number] => {
		const end = text.indexOf('\n', to);
		return [text.lastIndexOf('\n', from) + 1, end < 0 ? text.length : end + 1];
	});
	return [...lines, ...blocks].sort((a, b) => b[0] - a[0]).reduce((t, [from, to]) => splice(t, from, to, ''), text);
}

export const toml: Format = { parse, apply };
