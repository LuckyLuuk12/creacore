import { extname } from '#lib/core/paths/paths.ts';
import glyphs from './glyphs.json';
import { kindOf, type FileKind } from './kinds.ts';

/**
 * Icon collections that are drawn here instead of taken from a package. An
 * icon is a kind, with the letters of its file type behind it for those that
 * show them: "video-MP4", "code-TS", "folder".
 */
export type DrawnCollection = 'pages' | 'tiles' | 'outlines' | 'minimal';
export const DRAWN: readonly DrawnCollection[] = ['pages', 'tiles', 'outlines', 'minimal'];

const COLORS: Record<FileKind, string> = {
	code: '#3b82f6',
	web: '#ea6a34',
	style: '#a855f7',
	image: '#12a594',
	data: '#ca8a04',
	audio: '#e0559b',
	video: '#8b5cf6',
	archive: '#b7791f',
	table: '#1f9d55',
	terminal: '#5d718c',
	font: '#be4b6b',
	text: '#5b7fb5',
	settings: '#64748b',
	model: '#0e9fbf',
	lock: '#a16207',
	book: '#b45309',
	diagram: '#6366f1',
	mail: '#2f8ddb',
	calendar: '#dc4c4c',
	database: '#0f8a8a',
	game: '#5a9e3c',
	notebook: '#e8742c',
	slides: '#d9532c',
	program: '#4f6bd8',
	file: '#7c8796'
};
/** Types that people know by a color of their own. */
const OWN_COLORS: Record<string, string> = {
	TS: '#3178c6', TSX: '#3178c6', JS: '#c9a900', JSX: '#c9a900', PY: '#3b77a8', RS: '#c0562b', GO: '#0098c4', JAVA: '#d0672b', KT: '#8a5cf5',
	C: '#5570b8', CPP: '#5570b8', H: '#5570b8', CS: '#7f3fae', RB: '#c0302b', PHP: '#6f78b8', SWIF: '#ee5a34', LUA: '#3a4fb8', DART: '#0f8fc4',
	SVEL: '#ee4a1c', VUE: '#35a673', HTML: '#dd5228', CSS: '#7446b0', PDF: '#d23a32', DOCX: '#2f63b8', DOC: '#2f63b8', MD: '#4b6f9c', SQL: '#0f8a8a'
};
const FOLDER = '#5f93d1';
const GRAY = '#828d9b';

export const labelOf = (ext: string) => ext.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

export function drawnId({ name, folder, expanded }: { name: string; folder?: boolean; expanded?: boolean }): string {
	if (folder) return expanded ? 'folder-open' : 'folder';
	const label = labelOf(extname(name));
	return label ? `${kindOf(name)}-${label}` : kindOf(name);
}

/** Letters as strokes, 4 wide and 6 high: the drawing needs no font, inside or outside the webview. */
const LETTERS: Record<string, string> = {
	A: 'M0 6V2a2 2 0 0 1 4 0V6M0 3.8H4',
	B: 'M0 0H2.4a1.4 1.4 0 0 1 0 2.8H0M2.4 2.8a1.6 1.6 0 0 1 0 3.2H0V0',
	C: 'M4 1.4A2 2 0 0 0 0 2V4a2 2 0 0 0 4 .6',
	D: 'M0 0H1.6A2.4 2.4 0 0 1 4 2.4V3.6A2.4 2.4 0 0 1 1.6 6H0Z',
	E: 'M4 0H0V6H4M0 3H3.2',
	F: 'M4 0H0V6M0 3H3.2',
	G: 'M4 1.4A2 2 0 0 0 0 2V4a2 2 0 0 0 4 0V3.2H2.4',
	H: 'M0 0V6M4 0V6M0 3H4',
	I: 'M2 0V6M.8 0H3.2M.8 6H3.2',
	J: 'M4 0V4a2 2 0 0 1-4 0',
	K: 'M0 0V6M4 0 .2 3.4M1.4 2.6 4 6',
	L: 'M0 0V6H4',
	M: 'M0 6V0L2 3 4 0V6',
	N: 'M0 6V0L4 6V0',
	O: 'M0 2a2 2 0 0 1 4 0V4a2 2 0 0 1-4 0Z',
	P: 'M0 6V0H2.3a1.7 1.7 0 0 1 0 3.4H0',
	Q: 'M0 2a2 2 0 0 1 4 0V4a2 2 0 0 1-4 0ZM2.6 4.4 4.2 6.2',
	R: 'M0 6V0H2.3a1.7 1.7 0 0 1 0 3.4H0M2.2 3.4 4 6',
	S: 'M3.9 1.2C3.6.4 2.9 0 2 0 .9 0 .1.6.1 1.5.1 3.5 4 2.5 4 4.5 4 5.4 3.1 6 2 6 1 6 .3 5.6 0 4.8',
	T: 'M0 0H4M2 0V6',
	U: 'M0 0V4a2 2 0 0 0 4 0V0',
	V: 'M0 0 2 6 4 0',
	W: 'M0 0 .9 6 2 2.6 3.1 6 4 0',
	X: 'M0 0 4 6M4 0 0 6',
	Y: 'M0 0 2 3 4 0M2 3V6',
	Z: 'M0 0H4L0 6H4',
	0: 'M0 2a2 2 0 0 1 4 0V4a2 2 0 0 1-4 0Z',
	1: 'M.8 1.2 2.4 0V6M.8 6H4',
	2: 'M.1 1.6A1.9 1.9 0 0 1 3.9 1.7C3.9 3 0 4.4 0 6H4',
	3: 'M.1 0H3.8L1.9 2.4A1.9 1.8 0 1 1 .1 4.8',
	4: 'M3 6V0L0 4.3H4',
	5: 'M3.7 0H.5L.2 2.7A2 1.9 0 1 1 .1 4.9',
	6: 'M3.6.4C1.4.4 0 2 0 4a2 2 0 1 0 .2-.9',
	7: 'M0 0H4L1.5 6',
	8: 'M2 2.8A1.4 1.4 0 1 1 2 0a1.4 1.4 0 0 1 0 2.8A1.6 1.6 0 1 0 2 6a1.6 1.6 0 0 0 0-3.2',
	9: 'M.4 5.6C2.6 5.6 4 4 4 2a2 2 0 1 0-.2.9'
};

/** Text in the middle of a box, as large as fits. */
function letters(text: string, box: { x: number; y: number; w: number; h: number }): string {
	const wide = text.length * 4 + (text.length - 1) * 2;
	const scale = Math.min(box.w / wide, box.h / 6);
	const [x, y] = [box.x + (box.w - wide * scale) / 2, box.y + (box.h - 6 * scale) / 2];
	const shapes = [...text].map((c, i) => `<path transform="translate(${i * 6})" d="${LETTERS[c]}"/>`).join('');
	return `<g transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})" fill="none" stroke="#fff" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round">${shapes}</g>`;
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const outline = (id: string) => (glyphs as Record<string, string>)[id] ?? '';
const glyph = (kind: string, color: string, x: number, y: number, size: number, width = 2) =>
	`<g transform="translate(${x} ${y}) scale(${round(size / 24)})" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${outline(kind)}</g>`;

function folder(collection: DrawnCollection, open: boolean): string {
	const color = collection === 'minimal' ? GRAY : FOLDER;
	if (collection === 'outlines' || collection === 'minimal') return glyph(open ? '@folder-open' : '@folder', color, 0, 0, 24);
	const back = `<path fill="${color}" d="M2 6a2 2 0 0 1 2-2h4.6a2 2 0 0 1 1.5.7L11.3 6H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/>`;
	const front = open ? 'M5.6 10.4A1.6 1.6 0 0 1 7.1 9.4H22a1.3 1.3 0 0 1 1.2 1.8l-3 7.8a1.6 1.6 0 0 1-1.5 1H3.2z' : 'M2 9.4h20V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z';
	return `${back}<path fill="#fff" fill-opacity=".3" d="${front}"/>`;
}

const isKind = (kind: string): kind is FileKind => Object.hasOwn(COLORS, kind);

/** One icon as SVG. An id that is not known gives a plain file. */
export function drawnSvg(collection: DrawnCollection, id: string): string {
	const [first = '', rest = ''] = id.split('-');
	const kind = isKind(first) ? first : 'file';
	const label = labelOf(rest);
	const color = collection === 'minimal' ? GRAY : (OWN_COLORS[label] ?? COLORS[kind]);
	let body: string;
	if (first === 'folder') body = folder(collection, rest === 'open');
	else if (collection === 'pages') {
		const page = '<path fill="#fff" stroke="#9aa5b4" stroke-width=".8" stroke-linejoin="round" d="M5.5 1.4H14.6L20 6.8V21.1a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 21.1V2.9a1.5 1.5 0 0 1 1.5-1.5z"/><path fill="#d5dbe3" d="M14.6 1.4V5.3a1.5 1.5 0 0 0 1.5 1.5H20z"/>';
		const band = label ? `<rect x="2" y="13.6" width="20" height="7" rx="1.4" fill="${color}"/>${letters(label, { x: 4, y: 15.1, w: 16, h: 4 })}` : '';
		body = page + (kind === 'file' ? '' : glyph(kind, color, label ? 7.4 : 6.5, label ? 4.8 : 9, label ? 7.6 : 11, 2.6)) + band;
	} else if (collection === 'tiles') {
		// Code is told apart by its language: letters say more than one sign for all.
		const asText = label && ['code', 'web', 'style', 'file'].includes(kind);
		body = `<rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="${color}"/>${asText ? letters(label, { x: 4.6, y: 7.6, w: 14.8, h: 8.8 }) : kind === 'file' ? glyph('@file', '#fff', 5.5, 5.5, 13) : glyph(kind, '#fff', 5.2, 5.2, 13.6, 2.2)}`;
	} else body = kind === 'file' ? glyph('@file', color, 0, 0, 24) : glyph(kind, color, 0.5, 0.5, 23);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${body}</svg>`;
}

const urls = new Map<string, string>();

export function drawnUrl(collection: DrawnCollection, id: string): string {
	const key = `${collection}:${id}`;
	let url = urls.get(key);
	if (!url) urls.set(key, (url = `data:image/svg+xml,${encodeURIComponent(drawnSvg(collection, id))}`));
	return url;
}
