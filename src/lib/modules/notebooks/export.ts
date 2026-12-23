import { cleanHtml, codeHtml, markdownHtml, type Page } from '#lib/modules/markdown/page.ts';
import { escapeHtml } from '#lib/modules/markdown/render.ts';
import { ansiRuns } from '#lib/modules/text-files/ansi.ts';
import { bestOf, extensionOf, isInteractive, joined, type MimeData, type Notebook, type Output, type RawCell } from './notebook';

const CSS = `.cell{margin:14px 0}.count{color:#6f757e;font-size:12px}.outputs{margin:6px 0 0;padding-left:12px;border-left:2px solid #e1e4e8;overflow-x:auto}
.outputs pre{margin:2px 0}.failure{color:#b91c1c}.note{color:#6f757e;font-size:12px}.outputs table{font-size:13px}.outputs th,.outputs td{border:none;border-bottom:1px solid #e1e4e8;text-align:right}`;

/** Text as a terminal shows it. */
const terminal = (text: string) => `<pre>${ansiRuns(text).map((r) => (r.style ? `<span style="${escapeHtml(r.style)}">${escapeHtml(r.text)}</span>` : escapeHtml(r.text))).join('')}</pre>`;
const picture = (data: MimeData, mime: string) => `data:${mime};base64,${joined(data[mime]).replace(/[^A-Za-z0-9+/=]/g, '')}`;
export const latex = (text: string): string => (/^\s*(\$|\\\[|\\begin)/.test(text) ? text.replace(/^\s*\\\[/, '$$$$').replace(/\\\]\s*$/, '$$$$') : `$$${text}$$`);

/** Pictures that are kept inside the cell. */
export function withAttachments(source: string, attachments: RawCell['attachments']): string {
	if (!attachments) return source;
	return source.replace(/\]\(attachment:([^)\s]+)\)/g, (whole, name: string) => {
		let plain = name;
		try {
			plain = decodeURIComponent(name);
		} catch {
			// The name is written as it is.
		}
		const data = attachments[plain] ?? attachments[name];
		const mime = data && bestOf(data);
		return mime ? `](data:${mime};base64,${joined(data[mime]).replace(/\s/g, '')})` : whole;
	});
}

async function outputHtml(output: Output, path: string | undefined): Promise<string> {
	if (output.output_type === 'stream') return terminal(joined(output.text));
	if (output.output_type === 'error') return `<div class="failure"><strong>${escapeHtml(output.ename)}</strong>${output.evalue ? `: ${escapeHtml(output.evalue)}` : ''}</div>${output.traceback?.length ? terminal(output.traceback.join('\n')) : ''}`;
	const { data } = output;
	const mime = data && bestOf(data);
	const note = data && isInteractive(data) ? '<p class="note">Interactive parts of this output are not shown.</p>' : '';
	if (!mime) return note;
	const text = joined(data[mime]);
	if (mime === 'text/html' || mime === 'image/svg+xml') return `${note}<div>${cleanHtml(text)}</div>`;
	if (mime.startsWith('image/')) return `${note}<img src="${picture(data, mime)}" alt="${escapeHtml(joined(data['text/plain']))}">`;
	if (mime === 'text/markdown' || mime === 'text/latex') return note + (await markdownHtml(mime === 'text/latex' ? latex(text) : text, path));
	return note + terminal(mime === 'application/json' ? JSON.stringify(data[mime], null, 2) : text);
}

/** A notebook as a page to read: its text, code and results. */
export async function notebookPage(notebook: Notebook, title: string, path: string | undefined, withCode = true): Promise<Page> {
	const extension = extensionOf(notebook);
	const cells: string[] = [];
	for (const cell of notebook.cells) {
		const source = joined(cell.source);
		if (cell.cell_type === 'markdown') cells.push(`<section class="cell">${await markdownHtml(withAttachments(source, cell.attachments), path)}</section>`);
		else if (cell.cell_type === 'raw') cells.push(`<section class="cell"><pre>${escapeHtml(source)}</pre></section>`);
		else {
			const outputs = (await Promise.all((cell.outputs ?? []).map((o) => outputHtml(o, path)))).join('\n');
			const code = withCode && source.trim() ? await codeHtml(source, extension) : '';
			if (code || outputs) cells.push(`<section class="cell">${code}${outputs ? `<div class="outputs">${outputs}</div>` : ''}</section>`);
		}
	}
	return { title, body: cells.join('\n'), css: CSS };
}
