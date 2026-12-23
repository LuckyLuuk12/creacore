import { addEntry, adopt, breakOf, Digits, indentAt, Problem, removeEntry, splice, type Action, type DataNode, type Format, type Plain } from './node';

/** JSON, with the comments, loose commas and bare names that settings files have. Changes leave the rest of the text as it is. */

class Reader {
	at = 0;
	depth = 0;
	constructor(
		readonly text: string,
		public end = text.length
	) {}
	fail(message: string, at = this.at): never {
		throw new Problem(message, at);
	}
	space(): void {
		for (;;) {
			const c = this.text[this.at];
			if (this.at >= this.end) return;
			if (c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\ufeff' || c === '\u00a0') this.at++;
			else if (c === '/' && this.text[this.at + 1] === '/') {
				const end = this.text.indexOf('\n', this.at);
				this.at = end < 0 ? this.end : end;
			} else if (c === '/' && this.text[this.at + 1] === '*') {
				const end = this.text.indexOf('*/', this.at + 2);
				if (end < 0) this.fail('This comment does not end');
				this.at = end + 2;
			} else return;
		}
	}
	string(): string {
		const from = this.at;
		const quote = this.text[this.at++];
		while (this.at < this.end) {
			const c = this.text[this.at];
			if (c === '\\') this.at += 2;
			else if (c === quote) {
				this.at++;
				let raw = this.text.slice(from, this.at);
				if (quote === "'") raw = `"${raw.slice(1, -1).replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"')}"`;
				try {
					return JSON.parse(raw.replace(/\t/g, '\\t')) as string;
				} catch {
					this.fail('This text is not written correctly', from);
				}
			} else if (c === '\n') break;
			else this.at++;
		}
		return this.fail('This text has no closing quote', from);
	}
	value(): DataNode {
		const from = this.at;
		const c = this.text[this.at];
		if (this.at >= this.end) this.fail('A value is missing');
		if (c === '{' || c === '[') {
			if (++this.depth > 500) this.fail('The data goes too deep');
			const node: DataNode = { kind: c === '{' ? 'object' : 'array', children: [], from, to: from };
			const close = c === '{' ? '}' : ']';
			this.at++;
			for (;;) {
				this.space();
				if (this.text[this.at] === close) break;
				let key: string | number = node.children!.length;
				const keyFrom = this.at;
				let keyTo: number | undefined;
				if (c === '{') {
					const q = this.text[this.at];
					if (q === '"' || q === "'") key = this.string();
					else {
						const word = /^[\p{L}\p{N}_$-]+/u.exec(this.text.slice(this.at, this.at + 200))?.[0];
						if (!word) this.fail(this.at >= this.end ? 'A } is missing' : 'A name is expected here');
						key = word;
						this.at += word.length;
					}
					keyTo = this.at;
					this.space();
					if (this.text[this.at] !== ':') this.fail('A : is expected here');
					this.at++;
					this.space();
				}
				const child = this.value();
				child.key = key;
				if (keyTo !== undefined) [child.keyFrom, child.keyTo] = [keyFrom, keyTo];
				adopt(node, child);
				this.space();
				if (this.text[this.at] === ',') this.at++;
				else if (this.text[this.at] !== close) this.fail(this.at >= this.end ? `A ${close} is missing` : `A comma or ${close} is expected here`);
			}
			this.depth--;
			node.to = ++this.at;
			return node;
		}
		if (c === '"' || c === "'") {
			const value = this.string();
			return { kind: 'string', value, from, to: this.at };
		}
		const word = /^[^\s,:[\]{}"'/]+/.exec(this.text.slice(this.at, this.at + 1100))?.[0];
		if (!word) this.fail('A value is expected here');
		this.at += word.length;
		const to = this.at;
		if (word === 'true' || word === 'false') return { kind: 'boolean', value: word === 'true', from, to };
		if (word === 'null') return { kind: 'null', value: null, from, to };
		if (/^[-+]?(\d+\.?\d*([eE][-+]?\d+)?|\.\d+([eE][-+]?\d+)?|0x[\da-f]+|Infinity|NaN)$/i.test(word)) return { kind: 'number', value: word, from, to };
		return this.fail(`"${word}" is not a value`, from);
	}
}

export function parseJson(text: string, from = 0, to = text.length): DataNode {
	const reader = new Reader(text, to);
	reader.at = from;
	reader.space();
	const root = reader.value();
	reader.space();
	if (reader.at < to) reader.fail('There is something after the end of the data');
	return root;
}

/** A value as JSON, for a place with this indentation. */
export function writeValue(value: Plain | Digits, indent: string, unit: string, nl: string): string {
	if (value instanceof Digits) return value.text;
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	const text = JSON.stringify(value, null, unit);
	return text.replace(/\n/g, `${nl}${indent}`);
}

function apply(text: string, action: Action): string {
	const nl = breakOf(text);
	const unit = /\n(\t| +)\S/.exec(text)?.[1] ?? '  ';
	const inline = !text.trim().includes('\n');
	const write = (v: Plain | Digits, indent: string) => writeValue(v, indent, inline ? '' : unit, nl);
	switch (action.do) {
		case 'set':
			return splice(text, action.node.from, action.node.to, write(action.value, indentAt(text, action.node.from)));
		case 'rename':
			return splice(text, action.node.keyFrom!, action.node.keyTo!, JSON.stringify(action.key));
		case 'remove':
			return removeEntry(text, action.node);
		case 'add':
			return addEntry(text, action.parent, (indent) => `${action.key === undefined ? '' : `${JSON.stringify(action.key)}: `}${write(action.value, indent)}`, undefined, inline);
		case 'duplicate': {
			const { node } = action;
			const copy = text.slice(node.from, node.to);
			let key = '';
			if (node.keyFrom !== undefined) {
				const taken = new Set(node.parent!.children!.map((c) => c.key));
				let name = `${node.key} copy`;
				for (let n = 2; taken.has(name); n++) name = `${node.key} copy ${n}`;
				key = `${JSON.stringify(name)}: `;
			}
			return addEntry(text, node.parent!, () => key + copy, node);
		}
	}
}
export const json: Format = { parse: parseJson, apply };

/** One value on each line, as logs and data sets have it. */
export const jsonLines: Format = {
	parse(text) {
		const root: DataNode = { kind: 'array', children: [], from: 0, to: text.length, type: 'lines' };
		let from = 0;
		for (const line of text.split('\n')) {
			const to = from + line.length;
			if (line.trim()) {
				const child = parseJson(text, from, to);
				child.key = root.children!.length;
				adopt(root, child);
			}
			from = to + 1;
		}
		return root;
	},
	apply(text, action) {
		const nl = breakOf(text);
		const compact = (v: Plain | Digits) => (v instanceof Digits ? v.text : JSON.stringify(v));
		if (action.do === 'add' && !action.parent.parent) return `${text}${text && !text.endsWith('\n') ? nl : ''}${compact(action.value)}${nl}`;
		if ((action.do === 'remove' || action.do === 'duplicate') && !action.node.parent?.parent) {
			const { from, to } = action.node;
			const start = text.lastIndexOf('\n', from) + 1;
			const end = text.indexOf('\n', to);
			if (action.do === 'remove') return splice(text, start, end < 0 ? text.length : end + 1, '');
			return splice(text, to, to, nl + text.slice(from, to));
		}
		if (action.do === 'set') return splice(text, action.node.from, action.node.to, compact(action.value));
		if (action.do === 'add') return addEntry(text, action.parent, () => `${action.key === undefined ? '' : `${JSON.stringify(action.key)}: `}${compact(action.value)}`, undefined, true);
		return apply(text, action);
	}
};
