import { isAlias, isMap, isScalar, isSeq, LineCounter, parseAllDocuments, parseDocument, Scalar, stringify, type Document, type Node as YamlNode } from 'yaml';
import { adopt, breakOf, Digits, pathOf, Problem, splice, type Action, type DataNode, type Format, type Plain } from './node';

/** YAML. A changed value is put in place; other changes write the file anew, with its comments. */

function build(doc: Document.Parsed, node: YamlNode | null | undefined, depth = 0): DataNode {
	const [from, to] = node?.range ?? [0, 0, 0];
	if (depth > 200) throw new Problem('The data goes too deep', from);
	if (isMap(node)) {
		const out: DataNode = { kind: 'object', children: [], from, to };
		for (const pair of node.items) {
			const key = pair.key as YamlNode | null;
			const child = build(doc, pair.value as YamlNode | null, depth + 1);
			child.key = isScalar(key) ? String(key.value) : String(key);
			[child.keyFrom, child.keyTo] = [key?.range?.[0], key?.range?.[1]];
			if (!pair.value) child.from = child.to = child.keyTo ?? from;
			if (!isScalar(key) || typeof key.value !== 'string') child.type = 'odd-key';
			adopt(out, child);
		}
		return out;
	}
	if (isSeq(node)) {
		const out: DataNode = { kind: 'array', children: [], from, to };
		node.items.forEach((item, i) => {
			const child = build(doc, item as YamlNode, depth + 1);
			child.key = i;
			adopt(out, child);
		});
		return out;
	}
	if (isAlias(node)) return { kind: 'alias', value: `*${node.source}`, from, to, locked: true };
	if (isScalar(node)) {
		const v = node.value;
		if (typeof v === 'number' || typeof v === 'bigint') return { kind: 'number', value: node.source ?? String(v), from, to };
		if (typeof v === 'boolean') return { kind: 'boolean', value: v, from, to };
		if (v === null || v === undefined) return { kind: 'null', value: null, from, to };
		if (v instanceof Date) return { kind: 'date', value: node.source ?? v.toISOString(), from, to };
		return { kind: 'string', value: String(v), from, to };
	}
	return { kind: 'null', value: null, from, to };
}

const OPTIONS = { keepSourceTokens: true, intAsBigInt: true } as const;
function documents(text: string): Document.Parsed[] {
	const docs = parseAllDocuments(text, { ...OPTIONS, lineCounter: new LineCounter() });
	const list = Array.isArray(docs) ? (docs as Document.Parsed[]) : [];
	for (const doc of list) {
		const error = doc.errors[0];
		if (error) throw new Problem(error.message.split('\n')[0]!.replace(/ at line .*/, ''), error.pos[0]);
	}
	return list;
}

const plain = (value: Plain | Digits): unknown => (value instanceof Digits ? (/^-?\d+$/.test(value.text) ? BigInt(value.text) : Number(value.text)) : value);

export const yaml: Format = {
	parse(text) {
		const docs = documents(text);
		if (docs.length < 2) return docs[0]?.contents ? build(docs[0], docs[0].contents) : { kind: 'object', children: [], from: 0, to: 0 };
		const root: DataNode = { kind: 'array', children: [], from: 0, to: text.length, type: 'documents' };
		docs.forEach((doc, i) => {
			const child = build(doc, doc.contents);
			child.key = i;
			adopt(root, child);
		});
		return root;
	},
	apply(text, action) {
		if (action.do === 'set') {
			const { node, value } = action;
			const inPlace = node.to > node.from && (value === null || typeof value !== 'object' || value instanceof Digits);
			const block = /^[|>]/.test(text.slice(node.from, node.from + 1));
			if (inPlace && !block && !(typeof value === 'string' && value.includes('\n')) && node.kind !== 'object' && node.kind !== 'array') {
				const quoted = text[node.from];
				const as = typeof value === 'string' && (quoted === '"' || quoted === "'") ? new Scalar(value) : undefined;
				if (as) as.type = quoted === '"' ? 'QUOTE_DOUBLE' : 'QUOTE_SINGLE';
				const written = value instanceof Digits ? value.text : stringify(as ?? value, { lineWidth: 0 }).trimEnd();
				const next = splice(text, node.from, node.to, written);
				// Inside [ ] or { } some text needs quotes that it does not need elsewhere.
				if (!written.includes('\n') && same(next, node, value)) return next;
			}
		}
		if (action.do === 'rename' && action.node.keyFrom !== undefined && action.node.type !== 'odd-key') return splice(text, action.node.keyFrom, action.node.keyTo!, stringify(action.key, { lineWidth: 0 }).trimEnd());

		const several = documents(text).length > 1;
		if (several) throw new Error('This file has several documents. Only values can be changed here; use the source for the rest.');
		const unit = /\n( +)\S/.exec(text)?.[1]?.length ?? 2;
		const doc = parseDocument(text, OPTIONS);
		const at = (node: DataNode) => {
			// Names that are no text (numbers, true) are found by their place.
			let here: unknown = doc.contents;
			const path: unknown[] = [];
			const steps: DataNode[] = [];
			for (let n: DataNode | undefined = node; n?.parent; n = n.parent) steps.unshift(n);
			for (const step of steps) {
				const i = step.parent!.children!.indexOf(step);
				if (isMap(here)) {
					path.push(here.items[i]!.key);
					here = here.items[i]!.value;
				} else if (isSeq(here)) {
					path.push(i);
					here = here.items[i];
				}
			}
			return path;
		};
		switch (action.do) {
			case 'set':
				doc.setIn(at(action.node), doc.createNode(plain(action.value)));
				break;
			case 'remove':
				doc.deleteIn(at(action.node));
				break;
			case 'add':
				if (!doc.contents) doc.contents = doc.createNode(action.key === undefined ? [] : {}) as never;
				if (action.key === undefined) doc.addIn(at(action.parent), doc.createNode(plain(action.value)));
				else doc.setIn([...at(action.parent), action.key], doc.createNode(plain(action.value)));
				break;
			case 'duplicate': {
				const parent = doc.getIn(at(action.node.parent!), true) ?? doc.contents;
				const i = action.node.parent!.children!.indexOf(action.node);
				if (isSeq(parent)) parent.items.splice(i + 1, 0, (parent.items[i] as YamlNode).clone() as never);
				else if (isMap(parent)) {
					const taken = new Set(action.node.parent!.children!.map((c) => c.key));
					let name = `${action.node.key} copy`;
					for (let n = 2; taken.has(name); n++) name = `${action.node.key} copy ${n}`;
					parent.items.splice(i + 1, 0, doc.createPair(name, (parent.items[i]!.value as YamlNode | null)?.clone() ?? null) as never);
				}
				break;
			}
		}
		const seqIndent = !/\n( *)[^\s#-][^\n]*:\s*\n\1- /.test(`\n${text}`);
		return doc.toString({ lineWidth: 0, indent: Math.min(8, Math.max(2, unit)), indentSeq: seqIndent }).replace(/\n/g, breakOf(text));
	}
};

/** Whether the value stands where it was put. */
function same(text: string, node: DataNode, value: Plain | Digits): boolean {
	try {
		const found = pathOf(node).reduce<DataNode | undefined>((n, key) => n?.children?.find((c) => c.key === key), yaml.parse(text));
		return value instanceof Digits ? found?.value === value.text : found?.value === value;
	} catch {
		return false;
	}
}
