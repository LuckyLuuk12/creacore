/** The Jupyter notebook format, version 4 (https://nbformat.readthedocs.io). */

import { htmlText } from '#lib/core/html/html-text.ts';

export type CellType = 'code' | 'markdown' | 'raw';
export type MimeData = Record<string, unknown>;
export type Output =
	| { output_type: 'stream'; name: 'stdout' | 'stderr'; text: string | string[] }
	| { output_type: 'display_data' | 'execute_result'; data: MimeData; metadata: Record<string, unknown>; execution_count?: number | null }
	| { output_type: 'error'; ename: string; evalue: string; traceback: string[] };

export interface RawCell {
	cell_type: CellType;
	id?: string;
	metadata: Record<string, unknown>;
	source: string | string[];
	outputs?: Output[];
	execution_count?: number | null;
	attachments?: Record<string, MimeData>;
}

export interface Notebook {
	cells: RawCell[];
	metadata: { kernelspec?: { name?: string; display_name?: string; language?: string }; language_info?: { name?: string; file_extension?: string } } & Record<string, unknown>;
	nbformat: number;
	nbformat_minor: number;
}

export const joined = (text: unknown): string => (Array.isArray(text) ? text.join('') : typeof text === 'string' ? text : '');
/** Text as a list of lines that keep their breaks, as notebooks are stored. */
export const lined = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

export interface Layout {
	indent: string | number;
	end: string;
}

export function readNotebook(text: string): { notebook: Notebook; layout: Layout } {
	if (!text.trim()) return { notebook: emptyNotebook(), layout: { indent: 1, end: '\n' } };
	const notebook = JSON.parse(text) as Notebook;
	if (!notebook || typeof notebook !== 'object') throw new Error('This is not a notebook');
	if (notebook.nbformat !== undefined && notebook.nbformat < 4) throw new Error(`This notebook is of an old version (${notebook.nbformat}) of the format. Jupyter can update it.`);
	if (!Array.isArray(notebook.cells)) throw new Error('This notebook has no cells');
	notebook.metadata ??= {};
	const indent = /^\{\r?\n([ \t]+)"/.exec(text)?.[1];
	return { notebook, layout: { indent: indent ?? (text.includes('\n') ? 1 : 0), end: /\n$/.exec(text)?.[0] ?? '' } };
}

export const writeNotebook = (notebook: Notebook, layout: Layout): string => JSON.stringify(notebook, null, layout.indent) + layout.end;

export function newCell(type: CellType, source = '', withId = true): RawCell {
	const cell: RawCell = { cell_type: type, ...(withId ? { id: Math.random().toString(16).slice(2, 10).padEnd(8, '0') } : {}), metadata: {}, source: lined(source) };
	if (type === 'code') Object.assign(cell, { execution_count: null, outputs: [] });
	return cell;
}

export function emptyNotebook(): Notebook {
	return {
		cells: [newCell('code')],
		metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' }, language_info: { name: 'python', file_extension: '.py' } },
		nbformat: 4,
		nbformat_minor: 5
	};
}

export const languageName = (n: Notebook): string => (n.metadata.language_info?.name ?? n.metadata.kernelspec?.language ?? 'python').toLowerCase();

const EXTENSIONS: Record<string, string> = { python: 'py', ipython: 'py', r: 'r', julia: 'jl', javascript: 'js', typescript: 'ts', bash: 'sh', scala: 'scala', ruby: 'rb', 'c++': 'cpp', rust: 'rs', go: 'go', java: 'java', kotlin: 'kt', sql: 'sql' };
export const extensionOf = (n: Notebook): string => EXTENSIONS[languageName(n)] ?? n.metadata.language_info?.file_extension?.replace(/^\./, '') ?? 'txt';

/** The code as a program, with the text as comments. Cells start with `# %%`, which other editors know. */
export function toScript(n: Notebook): string {
	const comment = ['js', 'ts', 'cpp', 'rs', 'go', 'java', 'kt', 'scala'].includes(extensionOf(n)) ? '//' : extensionOf(n) === 'sql' ? '--' : '#';
	return (
		n.cells
			.map((cell) => {
				const source = joined(cell.source);
				if (cell.cell_type === 'code') return `${comment} %%\n${source.replace(/^(\s*)([!%])/gm, `$1${comment} $2`)}`;
				return `${comment} %% [${cell.cell_type}]\n${source.split('\n').map((l) => `${comment} ${l}`.trimEnd()).join('\n')}`;
			})
			.join('\n\n') + '\n'
	);
}

/** The way of showing an output that says most. */
export function bestOf(data: MimeData): string | undefined {
	const html = joined(data['text/html']);
	const order = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/markdown', 'text/latex', 'text/plain', 'application/json'];
	// Only a script: there is nothing to see without running it.
	const shows = html && htmlText(html, { without: ['script', 'style'], tag: (name) => (name === 'div' ? '' : name) }).trim();
	if (shows) return 'text/html';
	return order.find((mime) => data[mime] !== undefined);
}

export const isInteractive = (data: MimeData): boolean => Object.keys(data).some((k) => /widget-view|plotly|bokeh|vega/.test(k)) || /<script/i.test(joined(data['text/html']));
