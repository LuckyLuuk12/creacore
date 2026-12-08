import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';

export type SymbolKind = 'function' | 'class' | 'type' | 'variable' | 'property' | 'heading' | 'section' | 'module';

export interface CodeSymbol {
	name: string;
	kind: SymbolKind;
	/** Position of the name. */
	from: number;
	to: number;
	line: number;
	depth: number;
}

/** Node types that declare something, across the bundled grammars. */
const CONTAINERS: [RegExp, SymbolKind][] = [
	[/^(Function|Method)(Declaration|Definition|Item)$|^FunctionSignature$|^ArrowFunction$/, 'function'],
	[/^(Class|Struct|Union|Interface|Trait|Impl|Enum|Object)(Declaration|Definition|Item|Specifier)$/, 'class'],
	[/^(TypeAlias|Type)(Declaration|Definition|Item)$|^TypeSpec$/, 'type'],
	[/^(Mod|Module|Namespace)(Item|Declaration)$/, 'module'],
	[/^(Variable|Lexical|Const|Static|Let)(Declaration|Item)$|^ConstSpec$|^VarSpec$/, 'variable'],
	[/^(PropertyDeclaration|PropertyDefinition)$/, 'property'],
	[/^(ATX|Setext)Heading\d$/, 'heading'],
	[/^RuleSet$/, 'section']
];

/** Child node types that hold the declared name. */
const NAME = /^(VariableDefinition|PropertyDefinition|TypeDefinition|BoundIdentifier|TypeIdentifier|Identifier|VariableName|PropertyName|DefName|FieldIdentifier|Name)$/;

function nameNode(node: SyntaxNode): SyntaxNode | undefined {
	for (let child = node.firstChild; child; child = child.nextSibling) {
		if (NAME.test(child.name)) return child;
		// `const x = ...` nests the name one level down in some grammars.
		if (/Declarator|Spec$|Pattern$/.test(child.name)) {
			const inner = nameNode(child);
			if (inner) return inner;
		}
	}
	return undefined;
}

const FUNCTION_VALUE = /^(ArrowFunction|FunctionExpression|Lambda(Expression)?|ClosureExpression)$/;

/** Whether a declaration's value (up to two levels down) is a function. */
function hasFunctionValue(node: SyntaxNode): boolean {
	for (let child = node.firstChild; child; child = child.nextSibling) {
		if (FUNCTION_VALUE.test(child.name)) return true;
		for (let inner = child.firstChild; inner; inner = inner.nextSibling) if (FUNCTION_VALUE.test(inner.name)) return true;
	}
	return false;
}

/** Declarations in a document, in order, with nesting depth. */
export function documentSymbols(state: EditorState, timeout = 400): CodeSymbol[] {
	const tree = ensureSyntaxTree(state, state.doc.length, timeout) ?? syntaxTree(state);
	const symbols: CodeSymbol[] = [];
	const depthOf: SyntaxNode[] = [];
	tree.iterate({
		enter: (ref) => {
			const entry = CONTAINERS.find(([re]) => re.test(ref.name));
			if (!entry) return;
			const node = ref.node;
			// ArrowFunction only counts as a symbol through its variable, handled there.
			if (ref.name === 'ArrowFunction') return;
			while (depthOf.length && depthOf[depthOf.length - 1]!.to <= node.from) depthOf.pop();
			let name: string | undefined;
			let from = node.from;
			let to = node.to;
			if (entry[1] === 'heading') {
				name = state.doc.sliceString(node.from, node.to).replace(/^#+\s*|\s*#*$|\n[=-]+$/g, '').trim();
			} else if (entry[1] === 'section') {
				const selector = state.doc.sliceString(node.from, Math.min(node.to, node.from + 200)).split('{')[0]!.trim();
				name = selector.replace(/\s+/g, ' ');
				to = from + selector.length;
			} else {
				const n = nameNode(node);
				if (n) {
					name = state.doc.sliceString(n.from, n.to);
					from = n.from;
					to = n.to;
				}
			}
			if (!name) return;
			let kind = entry[1];
			// `const handler = () => {}` reads as a function.
			if (kind === 'variable' && hasFunctionValue(node)) kind = 'function';
			// Only top-level and class-level variables; locals inside functions are noise.
			if (kind === 'variable' && depthOf.some((d) => CONTAINERS.find(([re]) => re.test(d.name))?.[1] === 'function')) return;
			symbols.push({ name, kind, from, to, line: state.doc.lineAt(from).number, depth: depthOf.length });
			depthOf.push(node);
		}
	});
	return symbols;
}

/** The identifier under (or right before) a position. */
export function wordAt(state: EditorState, pos: number): { text: string; from: number; to: number } | undefined {
	const range = state.wordAt(pos) ?? (pos > 0 ? state.wordAt(pos - 1) : null);
	if (!range) return undefined;
	return { text: state.sliceDoc(range.from, range.to), from: range.from, to: range.to };
}

/** A relative import path in a string literal at `pos`, such as `./utils/paths`. */
export function importPathAt(state: EditorState, pos: number): string | undefined {
	const line = state.doc.lineAt(pos);
	const offset = pos - line.from;
	const re = /(['"`])(\.{1,2}\/[^'"`\s]*|#lib\/[^'"`\s]*|\$lib\/[^'"`\s]*)\1/g;
	for (let m = re.exec(line.text); m; m = re.exec(line.text)) {
		if (offset >= m.index && offset <= m.index + m[0].length) return m[2];
	}
	// Markdown links: [text](./other.md)
	const md = /\]\((\.{0,2}\/?[^)\s#]+)(#[^)]*)?\)/g;
	for (let m = md.exec(line.text); m; m = md.exec(line.text)) {
		if (offset >= m.index && offset <= m.index + m[0].length && !/^[a-z]+:/i.test(m[1]!)) return m[1];
	}
	return undefined;
}

/** Moves the cursor to a range and scrolls it into the middle of the view. */
export function reveal(view: EditorView, from: number, to = from): void {
	view.dispatch({ selection: EditorSelection.range(from, to), effects: EditorView.scrollIntoView(from, { y: 'center' }), userEvent: 'select' });
	view.focus();
}

export function revealLine(view: EditorView, line: number, column = 1): void {
	const doc = view.state.doc;
	const l = doc.line(Math.min(Math.max(1, line), doc.lines));
	reveal(view, Math.min(l.to, l.from + Math.max(0, column - 1)));
}
