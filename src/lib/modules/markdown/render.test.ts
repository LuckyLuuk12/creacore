import { describe, expect, it } from 'vitest';
import { renderMarkdown, sectionOf, splitFrontmatter, stripComments, toggleTask } from './render';

const html = (text: string) => renderMarkdown(text).html;

describe('markdown rendering', () => {
	it('reads front matter and keeps line numbers of the body', () => {
		const note = '---\ntitle: Hi\ntags: [a, b]\n---\n# Heading\n\ntext';
		const r = renderMarkdown(note);
		expect(r.data).toEqual({ title: 'Hi', tags: ['a', 'b'] });
		expect(r.lineOffset).toBe(4);
		expect(r.html).toContain('<h1 data-line="4" id="heading" data-heading="Heading">');
		expect(splitFrontmatter('no front matter').frontmatter).toBeUndefined();
		expect(renderMarkdown('---\n: bad: [\n---\nx').frontmatterError).toBeTruthy();
	});

	it('renders wikilinks, embeds, tags and highlights', () => {
		expect(html('[[Other note|see this]]')).toContain('<a class="internal-link" data-href="Other note" href="#">see this</a>');
		expect(html('[[folder/Note#Part]]')).toContain('>Note &gt; Part</a>');
		expect(html('![[pic.png|300]]')).toContain('<img class="embed-image" data-src="pic.png" data-embed-name="pic.png" alt="pic.png" width="300">');
		expect(html('![[Other note#Part]]')).toContain('data-embed="Other note#Part" data-embed-kind="note"');
		expect(html('a #tag/sub and #123 and a#b')).toContain('<a class="tag" data-tag="tag/sub" href="#">#tag/sub</a>');
		expect(html('a #tag/sub and #123 and a#b')).not.toContain('data-tag="123"');
		expect(html('==marked **bold**==')).toContain('<mark>marked <strong>bold</strong></mark>');
	});

	it('turns blockquotes with a type into callouts, foldable with + and -', () => {
		const out = html('> [!warning]- Careful *now*\n> body text');
		expect(out).toContain('<details class="callout" data-callout="warning" data-line="0">');
		expect(out).toContain('<summary class="callout-title">');
		expect(out).toContain('Careful <em>now</em>');
		expect(out).toContain('<p data-line="0">body text</p>');
		expect(html('> [!tip]\n> x')).toContain('<div class="callout" data-callout="tip"');
		expect(html('> [!faq]+ Q')).toContain('data-callout="question" open');
		expect(html('> plain quote')).toContain('<blockquote');
	});

	it('makes task checkboxes that know their line in the file', () => {
		const out = renderMarkdown('---\na: 1\n---\n- [ ] open\n- [x] done\n- [/] half').html;
		expect(out).toContain('<ul class="contains-task-list" data-line="3">');
		expect(out).toContain('<input type="checkbox" class="task-checkbox" data-task-line="3"> open');
		expect(out).toContain('data-task-line="4" checked> done');
		expect(out).toContain('data-task="/"');
		expect(toggleTask('x\n- [ ] a\n  * [x] b', 1, true)).toBe('x\n- [x] a\n  * [x] b');
		expect(toggleTask('- [x] a', 0, false)).toBe('- [ ] a');
	});

	it('renders math, code, mermaid, footnotes and Meta Bind placeholders', () => {
		expect(html('$x^2$')).toContain('katex');
		expect(html('$$\na+b\n$$')).toContain('class="math-block"');
		expect(html('costs $5 and $6')).not.toContain('katex');
		expect(html('```ts\nlet a = 1;\n```')).toContain('<pre class="code-block" data-line="0" data-lang="ts"><code>let a = 1;\n</code></pre>');
		expect(html('```mermaid\ngraph TD\n```')).toContain('class="mermaid-block"');
		expect(html('a[^1]\n\n[^1]: note')).toContain('footnote');
		expect(html('`INPUT[toggle:done]`')).toContain('<span class="mb-field" data-mb="INPUT[toggle:done]"></span>');
		expect(html('```meta-bind-button\nlabel: Go\n```')).toContain('data-mb-lang="meta-bind-button"');
		expect(html('`plain code`')).toContain('<code>plain code</code>');
	});

	it('handles comments, block ids, images and line breaks', () => {
		expect(stripComments('a %%hidden%% b\n%%\nmulti\n%%\nc')).toBe('a  b\n\n\n\nc');
		expect(stripComments('```bat\nfor %%i in (*) do echo %%i\n```')).toContain('%%i in');
		expect(html('Paragraph ^abc')).toContain('<p data-line="0" id="^abc">Paragraph</p>');
		expect(html('![logo|200](img/logo.png)')).toContain('<img data-src="img/logo.png" alt="logo" width="200">');
		expect(html('![image 2](a.png)')).toContain('alt="image 2">');
		expect(html('one\ntwo')).toContain('one<br>');
		expect(renderMarkdown('one\ntwo', { breaks: false }).html).not.toContain('<br>');
	});

	it('finds the section of an embed', () => {
		const note = '---\na: 1\n---\n# One\nfirst\n## Sub\nsub\n# Two\nsecond ^id2';
		expect(sectionOf(note, 'One')).toBe('# One\nfirst\n## Sub\nsub');
		expect(sectionOf(note, '^id2')).toBe('second ^id2');
		expect(sectionOf(note, undefined)).toContain('# Two');
	});
});

it('finds a block whatever its name holds', () => {
	expect(sectionOf('one ^a(b\ntwo ^a.c  ', '^a(b')).toBe('one ^a(b');
	expect(sectionOf('one ^abc', '^a.c')).toBe('');
	expect(sectionOf('x^abc', '^abc')).toBe('');
});
