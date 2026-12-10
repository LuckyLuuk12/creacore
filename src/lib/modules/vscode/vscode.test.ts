import { describe, expect, it } from 'vitest';
import { compatibility, keybinding, localize, parseJsonc } from './manifest';
import { normalize } from './registry';
import { resolveTheme, schemeOf, themeTokens } from './themes';

describe('VS Code extensions', () => {
	it('tells what can run', () => {
		const base = { publisher: 'p', name: 'n', version: '1.0.0' };
		expect(compatibility({ ...base, contributes: { themes: [] } }).support).toBe('full');
		expect(compatibility({ ...base, main: './out/a.js', contributes: { commands: [] } })).toMatchObject({ support: 'none', code: 'node' });
		expect(compatibility({ ...base, main: './a.js', contributes: { themes: [] } }).support).toBe('partial');
		expect(compatibility({ ...base, browser: './web.js', contributes: { commands: [], grammars: [] } })).toMatchObject({ support: 'partial', unsupported: ['grammars'] });
		expect(compatibility({ ...base, browser: './web.js' }).support).toBe('full');
	});

	it('reads VS Code JSON, translations and keys', () => {
		expect(parseJsonc('{ // c\n "a": "x // y", /* z */ "b": [1, 2,], }')).toEqual({ a: 'x // y', b: [1, 2] });
		expect(localize({ title: '%cmd.title%', n: 1 }, { 'cmd.title': 'Say Hi' })).toEqual({ title: 'Say Hi', n: 1 });
		expect(keybinding('ctrl+shift+k')).toBe('Mod+Shift+K');
		expect(keybinding('ctrl+k ctrl+t')).toBeUndefined();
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
