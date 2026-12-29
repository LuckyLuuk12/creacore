import MarkdownIt from 'markdown-it';
import type { StateBlock, StateCore, StateInline, Token } from 'markdown-it';
import footnote from 'markdown-it-footnote';
import katex from 'katex';
import { parse as parseYaml } from 'yaml';

/**
 * Markdown as Obsidian and GitHub show it: CommonMark with tables,
 * strikethrough, footnotes, task lists and autolinks, plus Obsidian's
 * wikilinks and embeds (`[[note]]`, `![[picture.png|300]]`), callouts
 * (`> [!note]`, foldable with `+` or `-`), `==highlights==`, `%%comments%%`,
 * `#tags`, block ids (`^id`), `$math$` and front matter. Meta Bind fields,
 * Mermaid diagrams, code colouring and pictures are left as placeholders
 * (`data-*` attributes) that the preview fills in after cleaning the HTML.
 *
 * Every block carries `data-line` (its first line in the file), which
 * scroll sync and task checkboxes use.
 */

export interface RenderOptions {
	/** A single line break is a line break, as in Obsidian (GitHub joins the lines). */
	breaks?: boolean;
}

export interface Rendered {
	html: string;
	/** Front matter as written, without the fences; undefined when the note has none. */
	frontmatter?: string;
	/** Parsed front matter (empty when missing or invalid). */
	data: Record<string, unknown>;
	/** Why the front matter could not be read, when it could not. */
	frontmatterError?: string;
	/** The body: the text after the front matter. */
	body: string;
	/** Lines taken by the front matter, so body line numbers map to the file. */
	lineOffset: number;
}

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export function splitFrontmatter(text: string): { frontmatter?: string; body: string; lineOffset: number } {
	const match = FRONTMATTER.exec(text);
	if (!match) return { body: text, lineOffset: 0 };
	const lineOffset = match[0].split('\n').length - (match[0].endsWith('\n') ? 1 : 0);
	return { frontmatter: match[1] ?? '', body: text.slice(match[0].length), lineOffset };
}

export function parseFrontmatter(frontmatter: string | undefined): { data: Record<string, unknown>; error?: string } {
	if (!frontmatter?.trim()) return { data: {} };
	try {
		const data = parseYaml(frontmatter) as unknown;
		return { data: data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {} };
	} catch (error) {
		return { data: {}, error: error instanceof Error ? error.message.split('\n')[0] : String(error) };
	}
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Removes `%%comments%%` outside code fences, keeping the line count so
 * line numbers still match the file.
 */
export function stripComments(body: string): string {
	if (!body.includes('%%')) return body;
	const parts = body.split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$)/m);
	return parts
		.map((part, i) => (i % 2 === 1 ? part : part.replace(/%%[\s\S]*?%%/g, (comment) => '\n'.repeat(comment.split('\n').length - 1))))
		.join('');
}

export function slug(text: string): string {
	return text
		.trim()
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s-]/gu, '')
		.replace(/\s+/g, '-');
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
const AUDIO = /\.(mp3|wav|ogg|m4a|flac|opus|webm|3gp)$/i;
const VIDEO = /\.(mp4|webm|ogv|mov|mkv)$/i;

export const CALLOUT_ALIASES: Record<string, string> = {
	summary: 'abstract',
	tldr: 'abstract',
	hint: 'tip',
	important: 'tip',
	check: 'success',
	done: 'success',
	help: 'question',
	faq: 'question',
	caution: 'warning',
	attention: 'warning',
	fail: 'failure',
	missing: 'failure',
	error: 'danger',
	cite: 'quote'
};

function wikiDisplay(target: string): string {
	const [file, sub] = target.split('#');
	const name = (file ?? '').split('/').pop()!.replace(/\.md$/i, '');
	if (!sub) return name;
	const heading = sub.replace(/^\^/, '');
	return name ? `${name} > ${heading}` : heading;
}

// ---- inline rules -------------------------------------------------------------------

function wikilinks(state: StateInline, silent: boolean): boolean {
	const src = state.src.slice(state.pos);
	const match = /^(!?)\[\[([^\]\n]+?)\]\]/.exec(src);
	if (!match) return false;
	if (!silent) {
		const [target = '', alias] = match[2]!.split('|').map((s) => s.trim());
		const token = state.push(match[1] ? 'obsidian_embed' : 'wikilink', '', 0);
		token.meta = { target, alias };
	}
	state.pos += match[0].length;
	return true;
}

function highlightMark(state: StateInline, silent: boolean): boolean {
	const start = state.pos;
	if (state.src.charCodeAt(start) !== 0x3d || state.src.charCodeAt(start + 1) !== 0x3d) return false;
	const match = /^==(?=\S)([\s\S]*?\S)==/.exec(state.src.slice(start));
	if (!match) return false;
	if (!silent) {
		const max = state.posMax;
		state.pos = start + 2;
		state.posMax = start + 2 + match[1]!.length;
		state.push('mark_open', 'mark', 1);
		state.md.inline.tokenize(state);
		state.push('mark_close', 'mark', -1);
		state.posMax = max;
	}
	state.pos = start + match[0].length;
	return true;
}

function tags(state: StateInline, silent: boolean): boolean {
	if (state.src.charCodeAt(state.pos) !== 0x23) return false;
	if (state.pos > 0 && !/\s/.test(state.src[state.pos - 1]!)) return false;
	const match = /^#([\p{L}\p{N}_\-/]+)/u.exec(state.src.slice(state.pos));
	if (!match || /^\d+$/.test(match[1]!)) return false;
	if (!silent) state.push('tag', '', 0).meta = { tag: match[1] };
	state.pos += match[0].length;
	return true;
}

function inlineMath(state: StateInline, silent: boolean): boolean {
	if (state.src.charCodeAt(state.pos) !== 0x24) return false;
	const src = state.src.slice(state.pos);
	const match = /^\$\$([^$]+?)\$\$/.exec(src) ?? /^\$(?=\S)([^$\n]*?\S)\$(?!\d)/.exec(src);
	if (!match) return false;
	if (!silent) {
		const token = state.push('math_inline', '', 0);
		token.content = match[1]!;
		token.meta = { display: match[0].startsWith('$$') };
	}
	state.pos += match[0].length;
	return true;
}

// ---- block rules --------------------------------------------------------------------

function blockMath(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
	const start = state.bMarks[startLine]! + state.tShift[startLine]!;
	const first = state.src.slice(start, state.eMarks[startLine]);
	if (!first.startsWith('$$')) return false;
	// "$$ x $$" on one line.
	const single = /^\$\$(.+)\$\$\s*$/.exec(first);
	let line = startLine;
	let content: string;
	if (single) {
		content = single[1]!;
	} else {
		const lines = [first.slice(2)];
		let closed = false;
		while (++line < endLine) {
			const text = state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]);
			if (text.trimEnd().endsWith('$$')) {
				lines.push(text.trimEnd().slice(0, -2));
				closed = true;
				break;
			}
			lines.push(text);
		}
		if (!closed) return false;
		content = lines.join('\n');
	}
	if (silent) return true;
	const token = state.push('math_block', 'div', 0);
	token.content = content;
	token.map = [startLine, line + 1];
	state.line = line + 1;
	return true;
}

// ---- core rules (after parsing) -----------------------------------------------------

function closingIndex(tokens: Token[], open: number): number {
	const type = tokens[open]!.type.replace('_open', '_close');
	let depth = 0;
	for (let i = open; i < tokens.length; i++) {
		if (tokens[i]!.type === tokens[open]!.type) depth++;
		else if (tokens[i]!.type === type && --depth === 0) return i;
	}
	return tokens.length - 1;
}

/** `> [!type]+ Title` blockquotes become callouts; `+` and `-` make them foldable (open or closed). */
function callouts(state: StateCore): void {
	const tokens = state.tokens;
	for (let i = 0; i < tokens.length; i++) {
		const open = tokens[i]!;
		if (open.type !== 'blockquote_open') continue;
		const inline = tokens[i + 2];
		if (tokens[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') continue;
		const match = /^\[!([^\]\s]+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/.exec(inline.content);
		if (!match) continue;
		const raw = match[1]!.toLowerCase();
		const type = CALLOUT_ALIASES[raw] ?? raw;
		const fold = match[2];
		const title = match[3]!.trim() || raw.charAt(0).toUpperCase() + raw.slice(1);
		const close = closingIndex(tokens, i);
		const wrapper = fold ? 'details' : 'div';
		const titleTag = fold ? 'summary' : 'div';

		const head = new state.Token('html_block', '', 0);
		head.content = `<${wrapper} class="callout" data-callout="${escapeHtml(type)}"${fold === '+' ? ' open' : ''}${open.map ? ` data-line="${open.map[0]}"` : ''}><${titleTag} class="callout-title"><span class="callout-icon" aria-hidden="true"></span><span class="callout-title-inner">`;
		const titleToken = new state.Token('inline', '', 0);
		titleToken.content = title;
		titleToken.children = [];
		const mid = new state.Token('html_block', '', 0);
		mid.content = `</span></${titleTag}><div class="callout-content">`;
		const tail = new state.Token('html_block', '', 0);
		tail.content = `</div></${wrapper}>`;

		inline.content = inline.content.slice(match[0].length);
		const rest = inline.content.trim() ? [tokens[i + 1]!, inline, tokens[i + 3]!] : [];
		const inner = tokens.slice(i + 4, close);
		tokens.splice(i, close - i + 1, head, titleToken, mid, ...rest, ...inner, tail);
	}
}

/** `- [ ] item` and Obsidian's other states (`[x]`, `[/]`, `[-]`, `[>]`...) become checkboxes. */
function taskLists(lineOffset: number) {
	return (state: StateCore) => {
		const tokens = state.tokens;
		for (let i = 2; i < tokens.length; i++) {
			const inline = tokens[i]!;
			if (inline.type !== 'inline' || tokens[i - 1]?.type !== 'paragraph_open' || tokens[i - 2]?.type !== 'list_item_open') continue;
			const match = /^\[(.)\][ \t]/.exec(inline.content);
			const first = inline.children?.[0];
			if (!match || first?.type !== 'text' || !first.content.startsWith(match[0].trimEnd())) continue;
			const item = tokens[i - 2]!;
			const status = match[1]!;
			const line = (item.map?.[0] ?? 0) + lineOffset;
			item.attrJoin('class', 'task-list-item');
			if (status !== ' ') item.attrJoin('class', 'is-checked');
			item.attrSet('data-task', status);
			first.content = first.content.slice(match[0].trimEnd().length).replace(/^[ \t]/, '');
			const box = new state.Token('html_inline', '', 0);
			box.content = `<input type="checkbox" class="task-checkbox" data-task-line="${line}"${status !== ' ' ? ' checked' : ''}> `;
			inline.children!.unshift(box);
			for (let j = i - 3; j >= 0; j--) {
				const t = tokens[j]!;
				if ((t.type === 'bullet_list_open' || t.type === 'ordered_list_open') && t.level === item.level - 1) {
					if (!String(t.attrGet('class') ?? '').includes('contains-task-list')) t.attrJoin('class', 'contains-task-list');
					break;
				}
			}
		}
	};
}

/** `^block-id` at the end of a paragraph or list item becomes its id; headings get ids and their text. */
function anchors(lineOffset: number) {
	return (state: StateCore) => {
		const used = new Map<string, number>();
		const tokens = state.tokens;
		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i]!;
			if (token.nesting === 1 && token.map && token.block) token.attrSet('data-line', String(token.map[0] + lineOffset));
			const inline = tokens[i + 1];
			if (token.type === 'heading_open' && inline?.type === 'inline') {
				const text = inline.content.trim();
				const base = slug(text) || 'section';
				const n = used.get(base) ?? 0;
				used.set(base, n + 1);
				token.attrSet('id', n ? `${base}-${n}` : base);
				token.attrSet('data-heading', text);
			}
			if (token.type === 'paragraph_open' && inline?.type === 'inline') {
				const last = inline.children?.[inline.children.length - 1];
				const match = last?.type === 'text' ? /(?:^|\s)\^([\w-]+)\s*$/.exec(last.content) : null;
				if (match && last) {
					last.content = last.content.slice(0, match.index);
					// In a list item the id belongs to the item.
					const owner = tokens[i - 1]?.type === 'list_item_open' ? tokens[i - 1]! : token;
					owner.attrSet('id', `^${match[1]}`);
				}
			}
		}
	};
}

// ---- rendering ----------------------------------------------------------------------

function math(content: string, display: boolean): string {
	return katex.renderToString(content, { displayMode: display, throwOnError: false, output: 'htmlAndMathml' });
}

const META_BIND_FENCES = new Set(['meta-bind', 'meta-bind-button', 'meta-bind-view', 'meta-bind-embed', 'meta-bind-js-view']);

function createRenderer(options: RenderOptions, lineOffset: number): InstanceType<typeof MarkdownIt> {
	const md = new MarkdownIt({ html: true, linkify: true, breaks: options.breaks ?? true });
	md.use(footnote);
	md.inline.ruler.before('link', 'wikilink', wikilinks);
	md.inline.ruler.before('emphasis', 'mark', highlightMark);
	md.inline.ruler.before('emphasis', 'tag', tags);
	md.inline.ruler.after('escape', 'math_inline', inlineMath);
	md.block.ruler.before('fence', 'math_block', blockMath, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
	md.core.ruler.after('block', 'callout', callouts);
	md.core.ruler.push('task_list', taskLists(lineOffset));
	md.core.ruler.push('anchors', anchors(lineOffset));

	const rules = md.renderer.rules;
	rules.wikilink = (tokens, i) => {
		const { target, alias } = tokens[i]!.meta as { target: string; alias?: string };
		return `<a class="internal-link" data-href="${escapeHtml(target)}" href="#">${escapeHtml(alias || wikiDisplay(target))}</a>`;
	};
	rules.obsidian_embed = (tokens, i) => {
		const { target, alias } = tokens[i]!.meta as { target: string; alias?: string };
		const file = target.split('#')[0] ?? '';
		if (IMAGE.test(file)) {
			// "|300" sets the width, "|300x200" both sides; other text is the description.
			const size = /^(\d+)(?:x(\d+))?$/.exec(alias ?? '');
			const dims = size ? ` width="${size[1]}"${size[2] ? ` height="${size[2]}"` : ''}` : '';
			const alt = !size && alias ? alias : file;
			return `<img class="embed-image" data-src="${escapeHtml(file)}" data-embed-name="${escapeHtml(file)}" alt="${escapeHtml(alt)}"${dims}>`;
		}
		const kind = VIDEO.test(file) && !/\.webm$/i.test(file) ? 'video' : AUDIO.test(file) ? 'audio' : /\.pdf$/i.test(file) ? 'pdf' : 'note';
		return `<div class="embed" data-embed="${escapeHtml(target)}" data-embed-kind="${kind}"><a class="internal-link" data-href="${escapeHtml(target)}" href="#">${escapeHtml(alias || wikiDisplay(target))}</a></div>`;
	};
	rules.tag = (tokens, i) => {
		const tag = (tokens[i]!.meta as { tag: string }).tag;
		return `<a class="tag" data-tag="${escapeHtml(tag)}" href="#">#${escapeHtml(tag)}</a>`;
	};
	rules.math_inline = (tokens, i) => math(tokens[i]!.content, (tokens[i]!.meta as { display: boolean }).display);
	rules.math_block = (tokens, i) => {
		const t = tokens[i]!;
		return `<div class="math-block"${t.map ? ` data-line="${t.map[0] + lineOffset}"` : ''}>${math(t.content, true)}</div>\n`;
	};
	rules.image = (tokens, i) => {
		const t = tokens[i]!;
		const src = t.attrGet('src') ?? '';
		const alt = t.children?.length ? md.renderer.renderInlineAsText(t.children, md.options, {}) : t.content;
		// Obsidian's "![desc|300](path)" sets the width.
		const size = /^(?:(.*)\|)?(\d+)(?:x(\d+))?$/.exec(alt);
		const dims = size ? ` width="${size[2]}"${size[3] ? ` height="${size[3]}"` : ''}` : '';
		const title = t.attrGet('title');
		return `<img data-src="${escapeHtml(String(src))}" alt="${escapeHtml(size ? (size[1] ?? '') : alt)}"${dims}${title ? ` title="${escapeHtml(String(title))}"` : ''}>`;
	};
	rules.code_inline = (tokens, i) => {
		const content = tokens[i]!.content;
		if (/^(INPUT|VIEW|BUTTON)\[/.test(content)) return `<span class="mb-field" data-mb="${escapeHtml(content)}"></span>`;
		return `<code>${escapeHtml(content)}</code>`;
	};
	rules.fence = (tokens, i) => {
		const t = tokens[i]!;
		const lang = t.info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
		const line = t.map ? ` data-line="${t.map[0] + lineOffset}"` : '';
		// The source is text, not an attribute: the sanitizer drops attributes holding "-->".
		if (lang === 'mermaid') return `<div class="mermaid-block"${line}><pre class="mermaid-source">${escapeHtml(t.content)}</pre></div>\n`;
		if (lang === 'math' || lang === 'latex' || lang === 'tex') return `<div class="math-block"${line}>${math(t.content, true)}</div>\n`;
		if (META_BIND_FENCES.has(lang)) return `<div class="mb-block"${line} data-mb-lang="${lang}" data-mb="${escapeHtml(t.content)}"></div>\n`;
		return `<pre class="code-block"${line}${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code>${escapeHtml(t.content)}</code></pre>\n`;
	};
	return md;
}

/** Renders a note: front matter is read, not shown (the preview shows it as properties). */
export function renderMarkdown(text: string, options: RenderOptions = {}): Rendered {
	const { frontmatter, body, lineOffset } = splitFrontmatter(text);
	const { data, error } = parseFrontmatter(frontmatter);
	const html = createRenderer(options, lineOffset).render(stripComments(body));
	return { html, frontmatter, data, frontmatterError: error, body, lineOffset };
}

/** Markdown of one line or a few, without blocks, for titles and Meta Bind text views. */
export function renderInline(text: string): string {
	return createRenderer({}, 0).renderInline(text);
}

/**
 * Part of a note for an embed: a heading's section (`#Heading`), a block
 * (`#^id`) or the whole body.
 */
export function sectionOf(text: string, sub: string | undefined): string {
	const { body } = splitFrontmatter(text);
	if (!sub) return body;
	const lines = body.split('\n');
	if (sub.startsWith('^')) {
		const mark = sub.trimEnd();
		return lines.map((l) => ({ l, text: l.trimEnd() })).find(({ text }) => text.endsWith(mark) && /\s/.test(text.charAt(text.length - mark.length - 1)))?.l ?? '';
	}
	const target = sub.trim().toLowerCase();
	const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, '').trim().toLowerCase() === target);
	if (start < 0) return '';
	const level = /^#+/.exec(lines[start]!)![0].length;
	let end = start + 1;
	while (end < lines.length && !(/^#{1,6}\s/.test(lines[end]!) && /^#+/.exec(lines[end]!)![0].length <= level)) end++;
	return lines.slice(start, end).join('\n');
}

/** Sets a task's status character on a line ("[ ]" to "[x]" and back). */
export function toggleTask(text: string, line: number, done: boolean): string {
	const lines = text.split('\n');
	const current = lines[line];
	if (current === undefined) return text;
	lines[line] = current.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/, (_, a: string, _s: string, b: string) => `${a}${done ? 'x' : ' '}${b}`);
	return lines.join('\n');
}
