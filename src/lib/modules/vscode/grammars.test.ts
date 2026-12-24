import { readFileSync } from 'node:fs';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { highlightTree } from '@lezer/highlight';
import { beforeAll, describe, expect, it } from 'vitest';
import { highlight } from '#lib/modules/text-files/code/theme.ts';
import { contributedGrammars, GrammarSet, indentationFolding, languageData, languageDetails, scopeTag, wasmReader } from './grammars';
import type { ExtensionManifest } from './registry';

const files: Record<string, string> = {
	'syntax/page.json': JSON.stringify({
		scopeName: 'source.page',
		patterns: [
			{ begin: '<script>', end: '</script>', beginCaptures: { 0: { name: 'entity.name.tag.page' } }, endCaptures: { 0: { name: 'entity.name.tag.page' } }, contentName: 'meta.embedded.block', patterns: [{ include: 'source.ts' }] },
			{ begin: '/\\*', end: '\\*/', name: 'comment.block.page' },
			{ include: 'source.not-there' }
		]
	}),
	'syntax/extra.json': JSON.stringify({ scopeName: 'extra', injectionSelector: 'L:source.page', patterns: [{ match: 'TODO', name: 'invalid.todo' }] })
};
const manifest = {
	publisher: 'me',
	name: 'page',
	version: '1',
	contributes: {
		languages: [{ id: 'page', aliases: ['Page'], extensions: ['.page'], configuration: './conf.json' }],
		grammars: [{ language: 'page', scopeName: 'source.page', path: './syntax/page.json' }, { scopeName: 'extra', path: 'syntax/extra.json', injectTo: ['source.page'] }, { language: 'broken' }]
	}
} as unknown as ExtensionManifest;
const extensions = [{ id: 'me.page', manifest }];

/** Colored texts with the class for each. */
async function colors(text: string) {
	const set = new GrammarSet(contributedGrammars(extensions), async (_id, path) => files[path.replace(/^\.\//, '')]!);
	const state = EditorState.create({ doc: text, extensions: [await set.language('page', async () => ({ comments: { lineComment: '//' } }))] });
	const out: Record<string, string> = {};
	const rules = highlight.module!.getRules();
	highlightTree(ensureSyntaxTree(state, text.length, 5000)!, highlight, (from, to, cls) => {
		const rule = cls.split(' ').map((c) => rules.split('\n').find((r) => r.startsWith(`.${c} `)) ?? '').join('');
		out[text.slice(from, to)] = /--cc-syntax-([a-z]+)/.exec(rule)?.[1] ?? cls;
	});
	return { out, state };
}

describe('grammars of extensions', () => {
	beforeAll(() => {
		wasmReader.read = async () => {
			const bytes = readFileSync('node_modules/vscode-oniguruma/release/onig.wasm');
			return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
		};
	});

	it('colors a language, what is inside it, and what others add', async () => {
		const { out, state } = await colors('/* one\n\ntwo */ <script>\nconst name: string = "x";\n</script> TODO');
		expect(out['<script>']).toBe('tag');
		expect(out.const).toBe('keyword');
		expect(out['"x"']).toBe('string');
		// Over several lines, an empty one too.
		expect(out['two */']).toBe('comment');
		expect(out.TODO).toBe('invalid');
		expect(state.languageDataAt('commentTokens', 0)).toEqual([{ line: '//' }]);
	});

	it('gives a scope the color of its innermost known part', () => {
		expect(scopeTag(['source.a', 'string.quoted.double', 'punctuation.definition.string.begin'])).toBe('string');
		expect(scopeTag(['source.a', 'string.quoted', 'meta.template.expression.ts'])).toBeNull();
		expect(scopeTag(['text.tex.latex', 'support.function.textbf.latex'])).toBe('functionName');
		expect(scopeTag(['source.a'])).toBeNull();
	});

	it('reads names, comments and brackets of a language', () => {
		expect(languageDetails(extensions, 'page')).toEqual({ label: 'Page', configuration: { extension: 'me.page', path: './conf.json' } });
		const data = languageData({ comments: { lineComment: '%', blockComment: ['<!--', '-->'] }, autoClosingPairs: [['{', '}'], ['$', '$'], ['\\left(', '\\right)'], { open: '`', close: "'" }], indentationRules: { decreaseIndentPattern: '^\\s*\\\\end' } });
		expect(data.commentTokens).toEqual({ line: '%', block: { open: '<!--', close: '-->' } });
		expect(data.closeBrackets).toEqual({ brackets: ['{', '$'] });
		expect((data.indentOnInput as RegExp).test('  \\end')).toBe(true);
	});

	it('folds by indentation and by markers', () => {
		const state = EditorState.create({ doc: 'a\n  b\n\n  c\nd\n#start\nx\n#end' });
		const fold = (line: number, extension = indentationFolding({ start: '^#start', end: '^#end' })) => (extension as unknown as { value: (s: EditorState, from: number) => { from: number; to: number } | null }).value(state, state.doc.line(line).from);
		expect(fold(1)).toEqual({ from: 1, to: state.doc.line(4).to });
		expect(fold(5)).toBeNull();
		expect(fold(6)).toEqual({ from: state.doc.line(6).to, to: state.doc.length });
	});
});
