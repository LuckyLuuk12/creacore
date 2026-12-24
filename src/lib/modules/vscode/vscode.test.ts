import { describe, expect, it } from 'vitest';
import { compatibility, keybinding, localize, parseJsonc } from './manifest';
import { normalize, withPage } from './registry';
import { resolveTheme, schemeOf, themeTokens } from './themes';
import { matchGlob } from './glob';
import { languageIdOf } from './languages';
import { plainSnippet } from './host/api';
import { textChange } from './host/text-change';
import { isTrusted } from './host/trust';
import { Range, Uri } from './host/types';
import { toCodeMirrorSnippet } from '#lib/modules/text-files/code/intelligence.svelte.ts';

describe('VS Code extensions', () => {
	it('trusts a folder and what is in it, and nothing beside it', () => {
		const folders = ['C:\\work\\app', '/home/a/app'];
		expect(isTrusted('C:\\work\\app', folders)).toBe(true);
		expect(isTrusted('c:/work/app/src/a.ts', folders)).toBe(true);
		expect(isTrusted('/home/a/app/x', folders)).toBe(true);
		for (const other of ['C:\\work\\app2\\a.ts', 'C:\\work', 'C:\\work\\app\\..\\evil', '/home/a']) expect(isTrusted(other, folders)).toBe(false);
		expect(isTrusted('C:\\a', 'C:\\')).toBe(false);
		expect(isTrusted('C:\\a', [''])).toBe(false);
	});

	it('adds a page without showing an extension twice', () => {
		const ext = (name: string) => ({ namespace: 'Pub', name, version: '1', files: {} });
		const list = withPage([ext('a'), ext('b')], [ext('B'), ext('c'), ext('c')]);
		expect(list.map((e) => e.name)).toEqual(['a', 'b', 'c']);
	});

	it('tells what can run', () => {
		const base = { publisher: 'p', name: 'n', version: '1.0.0' };
		expect(compatibility({ ...base, contributes: { themes: [] } }).support).toBe('full');
		expect(compatibility({ ...base, main: './out/a.js', contributes: { commands: [] } })).toMatchObject({ support: 'none', code: 'node' });
		expect(compatibility({ ...base, main: './a.js', contributes: { themes: [] } }).support).toBe('partial');
		expect(compatibility({ ...base, browser: './web.js', contributes: { commands: [], debuggers: [] } })).toMatchObject({ support: 'partial', unsupported: ['debuggers'] });
		expect(compatibility({ ...base, browser: './web.js' }).support).toBe('full');
	});

	it('reads VS Code JSON, translations and keys', () => {
		expect(parseJsonc('{ // c\n "a": "x // y", /* z */ "b": [1, 2,], }')).toEqual({ a: 'x // y', b: [1, 2] });
		expect(localize({ title: '%cmd.title%', n: 1 }, { 'cmd.title': 'Say Hi' })).toEqual({ title: 'Say Hi', n: 1 });
		expect(keybinding('ctrl+shift+k')).toBe('Mod+Shift+K');
		expect(keybinding('ctrl+k ctrl+t')).toBe('Mod+K Mod+T');
		expect(keybinding('ctrl+k ctrl+nope')).toBeUndefined();
		expect(normalize('./a/../b//c.js')).toBe('b/c.js');
	});

	it('turns a VS Code theme into tokens', async () => {
		const theme = await resolveTheme({ include: './base.json', colors: { 'editor.background': '#111111' }, tokenColors: [{ scope: 'keyword.control', settings: { foreground: '#ff0000' } }] }, async () => ({
			colors: { 'editor.background': '#000000', 'button.background': '#0077ff' },
			tokenColors: [
				{ scope: ['keyword', 'storage.type'], settings: { foreground: '#00ff00' } },
				{ scope: 'string', settings: { foreground: '#ffff00' } },
				{ scope: 'meta.tag string', settings: { foreground: '#123456' } }
			]
		}));
		const tokens = themeTokens(theme);
		expect(tokens['--cc-bg-editor']).toBe('#111111');
		expect(tokens['--cc-accent']).toBe('#0077ff');
		expect(tokens['--cc-syntax-keyword']).toBe('#00ff00');
		expect(tokens['--cc-syntax-control']).toBe('#ff0000');
		expect(tokens['--cc-syntax-string']).toBe('#ffff00');
		expect(schemeOf('vs')).toBe('light');
		expect(schemeOf('hc-black')).toBe('dark');
	});
});

describe('VS Code extension host', () => {
	it('runs Node.js extensions only where Node.js is', () => {
		const base = { publisher: 'p', name: 'n', version: '1.0.0' };
		expect(compatibility({ ...base, main: './a.js', contributes: { commands: [] } }, true)).toMatchObject({ support: 'full', code: 'node' });
		expect(compatibility({ ...base, main: './a.js', browser: './w.js' }, false)).toMatchObject({ code: 'web', support: 'full' });
		expect(compatibility({ ...base, main: './a.js', browser: './w.js' }, true).code).toBe('node');
	});

	it('matches globs as VS Code does', () => {
		expect(matchGlob('**/*.ts', 'C:\\p\\src\\a.ts')).toBe(true);
		expect(matchGlob('*.{js,ts}', '/x/y/b.js')).toBe(true);
		expect(matchGlob('src/**/*.rs', 'C:/p/src/a/b.rs', 'C:/p')).toBe(true);
		expect(matchGlob('src/**/*.rs', 'C:/p/lib/b.rs', 'C:/p')).toBe(false);
		expect(matchGlob('**/package.json', 'node_modules/x/package.json')).toBe(true);
		expect(matchGlob('**/Cargo.toml', 'crates/a/Cargo.toml')).toBe(true);
	});

	it('writes file URIs as language servers expect', () => {
		const uri = Uri.file('C:\\Projects\\a b.ts');
		expect(uri.toString()).toBe('file:///c%3A/Projects/a%20b.ts');
		expect(Uri.parse(uri.toString()).fsPath).toBe('C:\\Projects\\a b.ts');
		expect(Uri.joinPath(Uri.file('/home/me/x'), '..', 'y.ts').path).toBe('/home/me/y.ts');
		expect(new Range(2, 4, 1, 0).start.line).toBe(1);
	});

	it('sends edits as the smallest change', () => {
		expect(textChange('hello world', 'hello brave world')).toEqual({ from: 6, to: 6, insert: 'brave ' });
		expect(textChange('aaa', 'aa')).toEqual({ from: 2, to: 3, insert: '' });
		expect(textChange('same', 'same')).toBeUndefined();
	});

	it('maps language ids and snippets', () => {
		expect(languageIdOf('C:/a/App.tsx')).toBe('typescriptreact');
		expect(languageIdOf('/a/run.sh')).toBe('shellscript');
		expect(languageIdOf('/a/x.foo', [{ id: 'foo', extensions: ['.foo'] }])).toBe('foo');
		expect(plainSnippet('for (${1:i} = 0; $1 < ${2:n}; $0)')).toBe('for (i = 0;  < n; )');
		expect(toCodeMirrorSnippet('fn ${1:name}(${2}) {$0}')).toBe('fn ${1:name}(${2}) \\{${0}\\}');
	});
});
