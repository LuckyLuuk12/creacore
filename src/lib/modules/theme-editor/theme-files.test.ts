import { describe, expect, it } from 'vitest';
import { parseTheme, serializeTheme } from './theme-files';

describe('theme files', () => {
	it('round-trips through YAML with short token names', () => {
		const text = serializeTheme({ id: 'user.x', label: 'Midnight', kind: 'dark', tokens: { '--cc-accent': '#ff7a59', '--cc-bg-app': 'rgba(0, 0, 0, 0.5)' } });
		expect(text).toContain('accent: "#ff7a59"');
		expect(parseTheme(text)).toEqual({ name: 'Midnight', kind: 'dark', tokens: { '--cc-accent': '#ff7a59', '--cc-bg-app': 'rgba(0, 0, 0, 0.5)' } });
	});

	it('accepts JSON and full token names', () => {
		expect(parseTheme('{"name":"J","kind":"light","tokens":{"--cc-fg":"#000"}}')).toEqual({ name: 'J', kind: 'light', tokens: { '--cc-fg': '#000' } });
	});

	it('rejects invalid files with a readable message', () => {
		expect(() => parseTheme('tokens: {}')).toThrow(/no "name"/);
		expect(() => parseTheme('name: X\nkind: sepia')).toThrow(/"kind"/);
		expect(() => parseTheme('name: X\ntokens:\n  "bad name": red')).toThrow(/not a valid token name/);
		expect(() => parseTheme('name: [unclosed')).toThrow(/not valid YAML/);
	});
});
