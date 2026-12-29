import { snippet } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { expect, it } from 'vitest';
import { toCodeMirrorSnippet } from '../text-files/code/intelligence.svelte';
import { bodyFrom, cleanJson, fits, parseSnippets, toStored, withOwnNames } from './snippets';

it('reads VS Code files', () => {
	const text = '{\n// my "own"\n"Log": { "prefix": ["log", "lg"], "body": ["console.log($1); // x", "$0"], "scope": "typescript,js", },\n/* gone */ "Bad": {"body": 3}, "Plain": {"body": "a, }"},\n}';
	const list = parseSnippets(JSON.parse(cleanJson(text)));
	expect(list.map((s) => [s.name, s.prefix])).toEqual([['Log', 'log'], ['Log', 'lg'], ['Plain', 'Plain']]);
	expect(list[0]!.body).toBe('console.log($1); // x\n$0');
	expect(list[2]!.body).toBe('a, }');
	expect(parseSnippets(toStored([list[0]!]))).toEqual([list[0]]);
});

it('knows where a snippet belongs', () => {
	const s = { name: 'a', prefix: 'a', body: '', scope: 'typescript, .js' };
	expect(['C:\\x\\a.ts', '/a.js', '/a.py', '/Makefile'].map((p) => fits(s, p))).toEqual([true, true, false, false]);
	expect(fits({ ...s, scope: '' }, '/Makefile')).toBe(true);
});

it('makes a body from selected code', () => {
	expect(bodyFrom('if (a) {\n\t\tb(`${c}`);\n\t}')).toBe('if (a) {\n\tb(`\\${c\\}`);\n\\}');
	expect(toCodeMirrorSnippet(bodyFrom('a ${b} $1 }'))).not.toMatch(/(^|[^\\])\$\{/);
});

it('turns VS Code syntax into what the editor uses', () => {
	const shown = (body: string, variables = {}) => {
		const state = EditorState.create({ doc: '' });
		let text = '';
		snippet(toCodeMirrorSnippet(body, variables))({ state, dispatch: (tr: { newDoc: unknown }) => (text = String(tr.newDoc)) } as never, null, 0, 0);
		return text;
	};
	expect(shown('for (let ${1:i} = 0; $1 < ${2:list}; $1++) {\n\t$0\n}')).toBe('for (let i = 0; i < list; i++) {\n  \n}');
	expect(shown('${1|one,two|} ${2:a(${3:b})} ${1/(.*)/${1:/upcase}/} x')).toMatch(/^one a\(b\) /);
	expect(shown('\\${c\\} #{x} \\\\ {a} ${NAME:${1:none}} $TM_FILENAME', { TM_FILENAME: 'f.ts' })).toBe('${c} #{x} \\ {a} none f.ts');
	const code = 'const a = `${b}`;\n\\{ }';
	expect(shown(bodyFrom(code))).toBe(code);
});

it('keeps every prefix of a snippet', () => {
	const list = withOwnNames(parseSnippets({ Log: { prefix: ['log', 'cl'], body: 'x' } }));
	expect(list.map((s) => s.name)).toEqual(['Log', 'Log (cl)']);
	expect(Object.keys(toStored(list))).toHaveLength(2);
});

it('fills in a tab stop after a backslash', () => {
	expect(toCodeMirrorSnippet('${1:a}\\\\${1}')).toBe('${1:a}\\${1:a}');
});
