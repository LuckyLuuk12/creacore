import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { highlightTree } from '@lezer/highlight';
import { StyleModule } from 'style-mod';
import { languageOf } from './languages.ts';
import { highlight } from './theme.ts';

/** A run of text with the highlight classes of the code theme ('' for plain text). */
export interface Token {
	text: string;
	cls: string;
}

/** Larger texts are shown plain: parsing them would stall the view. */
const MAX_LENGTH = 400_000;
let mounted = false;

/**
 * Highlights code outside an editor (diffs, previews) with the grammar of
 * `path` and the code theme. Resolves to one token list per line, or
 * undefined when the file type has no grammar.
 */
export async function highlightLines(code: string, path: string): Promise<Token[][] | undefined> {
	const language = languageOf(path);
	if (!language || code.length > MAX_LENGTH) return undefined;
	const state = EditorState.create({ doc: code, extensions: [await language.load()] });
	const tree = ensureSyntaxTree(state, state.doc.length, 1500);
	if (!tree) return undefined;
	if (!mounted && highlight.module) {
		StyleModule.mount(document, highlight.module);
		mounted = true;
	}

	const lines: Token[][] = [[]];
	let pos = 0;
	const push = (to: number, cls: string) => {
		const parts = code.slice(pos, to).split('\n');
		parts.forEach((text, i) => {
			if (i > 0) lines.push([]);
			if (text) lines[lines.length - 1]!.push({ text, cls });
		});
		pos = to;
	};
	highlightTree(tree, highlight, (from, to, classes) => {
		if (from > pos) push(from, '');
		push(to, classes);
	});
	push(code.length, '');
	return lines;
}
