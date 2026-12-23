/** Data as a tree, whatever file it comes from. */

export type Kind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null' | 'date' | 'alias';
export type Scalar = string | number | boolean | null;

export interface DataNode {
	kind: Kind;
	/** Name in its object, or place in its list. */
	key?: string | number;
	/** For a number, its text: it can have more digits than JavaScript knows. */
	value?: Scalar;
	children?: DataNode[];
	/** Where its value stands in the text. */
	from: number;
	to: number;
	/** Where its name stands. */
	keyFrom?: number;
	keyTo?: number;
	/** More exact than `kind`, for data with its own types. */
	type?: string;
	locked?: boolean;
	parent?: DataNode;
}

/** What a new value is made from. */
export type Plain = Scalar | Plain[] | { [key: string]: Plain };
/** A number as it is typed. */
export class Digits {
	constructor(readonly text: string) {}
}

export type Action =
	| { do: 'set'; node: DataNode; value: Plain | Digits; type?: string }
	| { do: 'rename'; node: DataNode; key: string }
	| { do: 'remove'; node: DataNode }
	| { do: 'add'; parent: DataNode; key?: string; value: Plain; type?: string }
	| { do: 'duplicate'; node: DataNode };

export interface Format {
	parse(text: string): DataNode;
	apply(text: string, action: Action): string;
}

export const isParent = (node: DataNode): boolean => node.kind === 'object' || node.kind === 'array';

export function adopt(parent: DataNode, child: DataNode): void {
	child.parent = parent;
	parent.children!.push(child);
}

export function pathOf(node: DataNode): (string | number)[] {
	const out: (string | number)[] = [];
	for (let n: DataNode | undefined = node; n?.parent; n = n.parent) out.unshift(n.key!);
	return out;
}
/** E.g. `users[2].name`. */
export function pathText(node: DataNode): string {
	return pathOf(node).reduce<string>((text, key) => (typeof key === 'number' ? `${text}[${key}]` : /^[\p{L}_$][\p{L}\p{N}_$-]*$/u.test(key) ? `${text}${text ? '.' : ''}${key}` : `${text}[${JSON.stringify(key)}]`), '');
}
export function find(root: DataNode, path: readonly (string | number)[]): DataNode | undefined {
	return path.reduce<DataNode | undefined>((node, key) => node?.children?.find((c) => c.key === key), root);
}

export function toPlain(node: DataNode): unknown {
	if (node.kind === 'array') return node.children!.map(toPlain);
	if (node.kind === 'object') return Object.fromEntries(node.children!.map((c) => [String(c.key), toPlain(c)]));
	return node.kind === 'number' ? Number(node.value) : (node.value ?? null);
}

/** A name that the object does not have yet. */
export function freeKey(parent: DataNode, wanted = 'name'): string {
	const taken = new Set(parent.children!.map((c) => c.key));
	let key = wanted;
	for (let n = 2; taken.has(key); n++) key = `${wanted}${n}`;
	return key;
}

/** What typed text means for a value that was of a kind: text stays text. */
export function typedValue(kind: Kind, text: string): Scalar | Digits {
	if (kind === 'string' || kind === 'date') return text;
	const t = text.trim();
	if (t === 'true' || t === 'false') return t === 'true';
	if (t === 'null') return null;
	if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return new Digits(t);
	return text;
}

export class Problem extends Error {
	constructor(
		message: string,
		readonly at: number
	) {
		super(message);
	}
}

export const splice = (text: string, from: number, to: number, insert: string): string => text.slice(0, from) + insert + text.slice(to);
export const lineStart = (text: string, at: number): number => text.lastIndexOf('\n', at - 1) + 1;
export const indentAt = (text: string, at: number): string => /^[ \t]*/.exec(text.slice(lineStart(text, at)))![0];
export const breakOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n');

/** Changes in lists between brackets, with commas. `from` of an entry is that of its name. */
export function removeEntry(text: string, node: DataNode): string {
	const siblings = node.parent!.children!;
	const i = siblings.indexOf(node);
	const start = (n: DataNode) => n.keyFrom ?? n.from;
	const next = siblings[i + 1];
	if (next) return splice(text, start(node), start(next), '');
	const before = siblings[i - 1];
	if (before) return splice(text, before.to, node.to, '');
	// The only one: what stands around it goes with the comma after it.
	const parent = node.parent!;
	const inside = text.slice(parent.from + 1, start(node)) + text.slice(node.to, parent.to - 1).replace(',', '');
	return splice(text, parent.from + 1, parent.to - 1, inside.trim() ? inside : '');
}

export function addEntry(text: string, parent: DataNode, entry: (indent: string) => string, after = parent.children!.at(-1), alwaysInline = false): string {
	const nl = breakOf(text);
	if (after) {
		const start = after.keyFrom ?? after.from;
		const alone = !text.slice(lineStart(text, start), start).trim();
		const indent = indentAt(text, start);
		return splice(text, after.to, after.to, alone ? `,${nl}${indent}${entry(indent)}` : `, ${entry(indentAt(text, parent.from))}`);
	}
	if (alwaysInline) return splice(text, parent.from + 1, parent.to - 1, entry(''));
	const outer = indentAt(text, parent.from);
	const unit = /\n(\t| +)\S/.exec(text)?.[1] ?? '  ';
	const comments = text.slice(parent.from + 1, parent.to - 1).trim();
	return splice(text, parent.from + 1, parent.to - 1, `${comments ? `${nl}${outer}${unit}${comments}` : ''}${nl}${outer}${unit}${entry(outer + unit)}${nl}${outer}`);
}
