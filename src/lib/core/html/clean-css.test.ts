import { expect, it } from 'vitest';
import { cleanCss } from './clean-css';

it('loads nothing from elsewhere', () => {
	expect(cleanCss('p { color: red; background: url(http://a.b/c.png) }')).toBe('p { color: red; background: none }');
	expect(cleanCss('p { background: url("img/a.png") }', (u) => `blob:${u}`)).toBe('p { background: url("blob:img/a.png") }');
	expect(cleanCss('@import "http://a.b/c.css"; p { margin: 0 }')).toBe(' p { margin: 0 }');
	for (const css of ['p{background:\\75rl(http://a.b)}', 'p{background:u\\72 l(http://a.b)}', '@\\69mport "http://a.b";', 'p{background:url(ht\\74p://a.b)}', 'p{background:image-set("http://a.b" 1x)}', 'p{background:ur/**/l(http://a.b)}', 'p{background:url(http://a.b'])
		expect(cleanCss(css), css).not.toMatch(/a\.b/);
	expect(cleanCss('q::before { content: "\\201C" }')).toContain('\\201C');
});
