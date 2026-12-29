import { expect, it } from 'vitest';
import { htmlText } from './html-text';

it('reads the text of HTML', () => {
	expect(htmlText('<p class="x">a <b>b</b></p>')).toBe('a b');
	expect(htmlText('a < b, 1 <2 and x')).toBe('a < b, 1 <2 and x');
	expect(htmlText('a<!-- <b> > -->b')).toBe('ab');
	expect(htmlText('a<BR/>b', { tag: (n) => (n === 'br' ? '\n' : '') })).toBe('a\nb');
	expect(htmlText('a<script>if (a<b) x()</script foo>b<style>p{}</STYLE >c', { without: ['script', 'style'] })).toBe('a b c');
	expect(htmlText('<head/>a<head>b', { without: ['head'] })).toBe('ab');
});

it('stays quick with broken HTML', () => {
	const start = performance.now();
	for (const piece of ['<', '<a', '<!--', '<script>', '</script', '<a>']) htmlText(piece.repeat(50_000), { without: ['script'] });
	expect(performance.now() - start).toBeLessThan(2000);
});
