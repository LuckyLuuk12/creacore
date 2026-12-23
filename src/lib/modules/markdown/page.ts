import DOMPurify from 'dompurify';
import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
import { nativeErrorMessage, readImage } from '#lib/app/native-project.ts';
import { dirname, extname, join } from '#lib/core/paths/paths.ts';
import { highlightLines } from '#lib/modules/text-files/code/highlight.ts';
import { highlight } from '#lib/modules/text-files/code/theme.ts';
import { drawMermaid } from './mermaid';
import { escapeHtml, renderMarkdown } from './render';

/**
 * Pages to keep or print: one HTML file that needs nothing else. Pictures
 * are inside it, formulas are MathML, and it has no scripts.
 */

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' };

const FORBIDDEN = ['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link', 'frame', 'frameset'];

/** HTML of others, without what runs or loads styles from elsewhere. */
export function cleanHtml(html: string): string {
	const body = DOMPurify.sanitize(html, { ADD_TAGS: ['style'], FORCE_BODY: true, FORBID_TAGS: FORBIDDEN, RETURN_DOM_FRAGMENT: true })!;
	for (const s of body.querySelectorAll('style')) s.textContent = (s.textContent ?? '').replace(/@import[^;]*(;|$)/gi, '');
	return asText(body);
}
function asText(fragment: DocumentFragment): string {
	const box = document.createElement('div');
	box.append(fragment);
	return box.innerHTML;
}

/** Code with its colours. */
export async function codeHtml(code: string, extension: string): Promise<string> {
	const lines = await highlightLines(code, `code.${extension}`).catch(() => undefined);
	const inner = lines ? lines.map((l) => l.map((t) => (t.cls ? `<span class="${t.cls}">${escapeHtml(t.text)}</span>` : escapeHtml(t.text))).join('')).join('\n') : escapeHtml(code);
	return `<pre class="code"><code>${inner}</code></pre>`;
}

export async function dataUrl(bytes: ArrayBuffer, mime: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(new Blob([bytes], { type: mime }));
	});
}

/** Markdown as HTML that stands by itself. `path` is the file it is in, for its pictures. */
export async function markdownHtml(text: string, path: string | undefined, breaks = false): Promise<string> {
	// Addresses are set by hand below, so that nothing loads while this is made.
	const html = renderMarkdown(text, { breaks }).html.replace(/<annotation[\s\S]*?<\/annotation>/g, '');
	const body = DOMPurify.sanitize(html, { FORBID_TAGS: ['style', ...FORBIDDEN], ALLOW_DATA_ATTR: true, RETURN_DOM_FRAGMENT: true })!;
	for (const el of body.querySelectorAll('.katex-html')) el.remove();
	const jobs: Promise<unknown>[] = [];
	for (const img of body.querySelectorAll('img')) {
		const src = img.getAttribute('src') ?? img.dataset.src ?? '';
		if (src && /^(https?:|data:image\/)/i.test(src)) img.setAttribute('src', src);
		else if (!src || !path) img.replaceWith(`[${img.alt || src}]`);
		if (!path || !src || /^(https?:|data:|blob:)/i.test(src)) continue;
		jobs.push(
			(async () => {
				let name = src;
				try {
					name = decodeURI(src);
				} catch {
					// Written as it is on the disk.
				}
				const mime = MIME[extname(name)];
				if (mime) img.setAttribute('src', await dataUrl(await readImage(join(dirname(path), name)), mime));
			})().catch(() => img.replaceWith(`[${img.alt || src}]`))
		);
	}
	for (const pre of body.querySelectorAll<HTMLElement>('pre.code-block')) {
		jobs.push(codeHtml((pre.textContent ?? '').replace(/\n$/, ''), pre.dataset.lang ?? 'txt').then((html) => (pre.outerHTML = html)));
	}
	for (const block of body.querySelectorAll<HTMLElement>('.mermaid-block'))
		jobs.push(drawMermaid(block.textContent ?? '', 'default').then((svg) => (block.innerHTML = svg), (e) => (block.textContent = nativeErrorMessage(e))));
	await Promise.all(jobs);
	for (const el of body.querySelectorAll('[data-line], [data-src], [data-href]')) for (const a of ['data-line', 'data-src', 'data-href']) el.removeAttribute(a);
	return asText(body);
}

const CSS = `:root,:host{--cc-syntax-keyword:#7c3aed;--cc-syntax-control:#7c3aed;--cc-syntax-string:#2e7d32;--cc-syntax-number:#c2410c;--cc-syntax-comment:#6f757e;--cc-syntax-function:#1d4ed8;--cc-syntax-type:#a16207;--cc-syntax-variable:#1f2328;--cc-syntax-property:#0e7490;--cc-syntax-operator:#0e7490;--cc-syntax-tag:#b91c1c;--cc-syntax-attribute:#a16207;--cc-syntax-heading:#1d4ed8;--cc-syntax-link:#0e7490;--cc-syntax-invalid:#dc2626}
.page{max-width:900px;margin:0 auto;padding:32px 24px;background:#fff;color:#1f2328;font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:break-word;user-select:text;-webkit-user-select:text;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page *{box-sizing:border-box}
.page h1,.page h2{padding-bottom:.25em;border-bottom:1px solid #d8dbe0}.page h1,.page h2,.page h3,.page h4{margin:1.3em 0 .5em;line-height:1.3;break-after:avoid}
.page a{color:#1d4ed8}.page img,.page svg{max-width:100%;height:auto}
.page pre{margin:.6em 0;font:13px/1.5 ui-monospace,"Cascadia Code",Consolas,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}.page code{font-family:ui-monospace,"Cascadia Code",Consolas,Menlo,monospace;font-size:.92em}.page pre code{font-size:inherit}
.page pre.code{padding:10px 12px;border:1px solid #e1e4e8;border-radius:6px;background:#f6f8fa}
.page table{border-collapse:collapse;font-variant-numeric:tabular-nums}.page th,.page td{padding:4px 10px;border:1px solid #d8dbe0}
.page tr,.page img,.page svg{break-inside:avoid}
.page blockquote{margin:.8em 0;padding:0 1em;border-left:3px solid #d0d4da;color:#59606a}
.page .callout{margin:.8em 0;padding:8px 14px;border-left:3px solid #1d4ed8;border-radius:4px;background:#eef3ff}.page .callout-title{font-weight:600}
.page mark{background:#fff2a8}.page .math-block{overflow-x:auto;text-align:center}
@page{margin:15mm}@media print{.page{max-width:none;padding:0}}`;

const styles = (more: string) => `${CSS}\n${highlight.module?.getRules() ?? ''}\n${more}`;

export interface Page {
	title: string;
	/** Clean HTML. */
	body: string;
	css?: string;
}

export const wholePage = ({ title, body, css = '' }: Page): string => `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;background:#fff}
${styles(css)}
</style>
</head>
<body>
<main class="page">
${body}
</main>
</body>
</html>
`;

/** Phones print through the browser only. */
export const canPrint = !(isTauri() && isMobile);

/** Opens the print window of the system, which can also save as PDF. */
export async function printPage({ title, body, css = '' }: Page): Promise<void> {
	const host = document.createElement('div');
	host.className = 'cc-print';
	const root = host.attachShadow({ mode: 'open' });
	const own = document.createElement('style');
	own.textContent = styles(css);
	const page = document.createElement('main');
	page.className = 'page';
	page.innerHTML = body;
	root.append(own, page);
	const around = document.createElement('style');
	// Only this page is printed, over as many sheets as it needs.
	around.textContent = `@media screen{.cc-print{position:fixed;left:-20000px;width:900px;height:0;overflow:hidden}}
@media print{html,body{height:auto!important;overflow:visible!important;background:#fff!important;padding:0!important}body>:not(.cc-print){display:none!important}}`;
	document.head.append(around);
	document.body.append(host);
	const before = document.title;
	// The name that the PDF gets.
	document.title = title;
	const clean = () => {
		window.removeEventListener('afterprint', clean);
		window.removeEventListener('pointerdown', clean);
		document.title = before;
		host.remove();
		around.remove();
	};
	await Promise.all([...page.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined)));
	try {
		window.addEventListener('afterprint', clean);
		// On a Mac printing goes through the system, and may not say when it is done.
		setTimeout(() => window.addEventListener('pointerdown', clean, { once: true }), 1000);
		await (window.print() as unknown as Promise<void> | undefined);
	} catch (error) {
		clean();
		throw error;
	}
}
