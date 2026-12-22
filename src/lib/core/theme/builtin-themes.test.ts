import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILTIN_THEMES, contrast } from './builtin-themes';

const themes = BUILTIN_THEMES.filter((t) => t.tokens);

describe('built-in themes', () => {
	it('can all be read', () => {
		const poor: string[] = [];
		for (const { id, tokens } of themes) {
			const t = (name: string) => tokens![`--cc-${name}`]!;
			const need = (a: string, b: string, least: number) => {
				const c = contrast(t(a), t(b));
				if (c < least) poor.push(`${id}: ${a} on ${b} ${c.toFixed(2)}`);
			};
			for (const bg of ['bg-editor', 'bg-panel', 'bg-elevated']) {
				need('fg', bg, 5);
				need('fg-muted', bg, 4);
			}
			need('fg-subtle', 'bg-panel', 2.6);
			need('fg-on-accent', 'accent', 4.5);
			need('fg-statusbar', 'bg-statusbar', 4.5);
			for (const s of ['keyword', 'string', 'number', 'function', 'type', 'property', 'tag']) need(`syntax-${s}`, 'bg-editor', 3.8);
			need('syntax-comment', 'bg-editor', 3);
		}
		expect(poor).toEqual([]);
	});

	it('set only known tokens and point back at their pair', () => {
		const css = readFileSync('src/lib/styles/tokens.css', 'utf8');
		for (const theme of themes) {
			for (const name of Object.keys(theme.tokens!)) expect(css).toContain(`${name}:`);
			if (!theme.pair) continue;
			const other = BUILTIN_THEMES.find((t) => t.id === theme.pair)!;
			expect(other.pair).toBe(theme.id);
			expect(other.kind).not.toBe(theme.kind);
		}
	});
});
