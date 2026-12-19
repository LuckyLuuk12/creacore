// Types only: pdf-lib itself loads with the first PDF that needs it.
import type { PDFFont, StandardFonts } from 'pdf-lib';

/**
 * Things added to a PDF page in the editor. They stay separate, movable
 * objects until the PDF is saved, when they are drawn into the pages (see
 * `pdf-write.ts`). Coordinates are PDF points in the page's unrotated
 * space, measured from its top left corner (y down), so objects turn with
 * their page.
 */

export type FontFamily = 'helvetica' | 'times' | 'courier';
export type TextAlign = 'left' | 'center' | 'right';

/** A box centred on (cx, cy), `w` × `h` before turning by `angle` degrees (clockwise, as seen). */
export interface Box {
	cx: number;
	cy: number;
	w: number;
	h: number;
	angle: number;
}

interface Base {
	id: string;
	/** Id of the page (stable while pages move; see `DocumentModel.pageIds`). */
	page: string;
	opacity: number;
}

export interface TextObject extends Base, Box {
	kind: 'text';
	text: string;
	font: FontFamily;
	bold: boolean;
	italic: boolean;
	size: number;
	color: string;
	align: TextAlign;
	/** Background colour, or empty for none (an edited text box covers the old text with it). */
	background: string;
}

export interface ImageObject extends Base, Box {
	kind: 'image';
	/** PNG or JPEG bytes, base64. */
	data: string;
	mime: 'image/png' | 'image/jpeg';
}

export interface ShapeObject extends Base, Box {
	kind: 'rect' | 'ellipse';
	stroke: string;
	strokeWidth: number;
	/** Fill colour, or empty for none. */
	fill: string;
}

export interface PathObject extends Base {
	kind: 'ink' | 'line' | 'arrow';
	/** Points along the path; two for lines and arrows. */
	points: [number, number][];
	stroke: string;
	strokeWidth: number;
}

/** A form field that becomes a real, fillable PDF field when the file is saved. */
export interface FieldObject extends Base, Box {
	kind: 'textfield' | 'checkbox';
	name: string;
	multiline: boolean;
	size: number;
}

export type PdfObject = TextObject | ImageObject | ShapeObject | PathObject | FieldObject;
export type BoxObject = Exclude<PdfObject, PathObject>;

export const isBox = (o: PdfObject): o is BoxObject => o.kind !== 'ink' && o.kind !== 'line' && o.kind !== 'arrow';

let counter = 0;
export const newId = () => `o${Date.now().toString(36)}${(counter++).toString(36)}`;

// Text

export const LINE_HEIGHT = 1.2;
/** Space between a text box's edge and its text, in points. */
export const TEXT_PADDING = 2;

export const CSS_FONTS: Record<FontFamily, string> = {
	helvetica: 'Helvetica, Arial, "Liberation Sans", sans-serif',
	times: '"Times New Roman", Times, "Liberation Serif", serif',
	courier: '"Courier New", Courier, "Liberation Mono", monospace'
};

export function standardFont(family: FontFamily, bold: boolean, italic: boolean): StandardFonts {
	// The values of pdf-lib's StandardFonts.
	const names: Record<FontFamily, [string, string, string, string]> = {
		helvetica: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
		times: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
		courier: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']
	};
	return names[family][(bold ? 1 : 0) + (italic ? 2 : 0)] as StandardFonts;
}

/** Measures text with the PDF's own font metrics, so the editor wraps lines as the saved file will. */
export interface Measurer {
	width(text: string, family: FontFamily, bold: boolean, italic: boolean, size: number): number;
	/** Text with characters the standard fonts cannot write replaced by "?". */
	encodable(text: string): string;
}

let measurer: Promise<Measurer> | undefined;

export function loadMeasurer(): Promise<Measurer> {
	measurer ??= (async () => {
		const { PDFDocument } = await import('pdf-lib');
		const doc = await PDFDocument.create();
		const fonts = new Map<StandardFonts, PDFFont>();
		for (const family of ['helvetica', 'times', 'courier'] as const)
			for (const bold of [false, true]) for (const italic of [false, true]) fonts.set(standardFont(family, bold, italic), await doc.embedFont(standardFont(family, bold, italic)));
		const helvetica = fonts.get(standardFont('helvetica', false, false))!;
		const supported = new Set(helvetica.getCharacterSet());
		const encodable = (text: string) => [...text].map((c) => (c === '\n' || supported.has(c.codePointAt(0)!) ? c : '?')).join('');
		return {
			width: (text, family, bold, italic, size) => fonts.get(standardFont(family, bold, italic))!.widthOfTextAtSize(encodable(text), size),
			encodable
		};
	})();
	return measurer;
}

/** The lines `text` takes in a box `width` points wide: at spaces, or inside words longer than a line. */
export function wrapLines(text: string, width: number, measure: (s: string) => number): string[] {
	const lines: string[] = [];
	for (const paragraph of text.split('\n')) {
		let line = '';
		for (const word of paragraph.split(/(?<= )/)) {
			if (measure((line + word).trimEnd()) <= width) {
				line += word;
				continue;
			}
			if (line) lines.push(line.trimEnd());
			line = '';
			let rest = word;
			while (rest && measure(rest.trimEnd()) > width) {
				let cut = rest.length - 1;
				while (cut > 1 && measure(rest.slice(0, cut)) > width) cut--;
				lines.push(rest.slice(0, cut));
				rest = rest.slice(cut);
			}
			line = rest;
		}
		lines.push(line.trimEnd());
	}
	return lines;
}

// Geometry

/** Turns (x, y) clockwise (as seen, y down) by `angle` degrees around (ox, oy). */
export function rotatePoint(x: number, y: number, angle: number, ox = 0, oy = 0): [number, number] {
	const r = (angle * Math.PI) / 180;
	const dx = x - ox;
	const dy = y - oy;
	return [ox + dx * Math.cos(r) - dy * Math.sin(r), oy + dx * Math.sin(r) + dy * Math.cos(r)];
}

/** A point on a page as shown (turned by `rotation`, `shown` its size there) in the page's unrotated space (`size`). */
export function fromShown(x: number, y: number, rotation: number, size: { w: number; h: number }): [number, number] {
	switch (((rotation % 360) + 360) % 360) {
		case 90:
			return [y, size.h - x];
		case 180:
			return [size.w - x, size.h - y];
		case 270:
			return [size.w - y, x];
		default:
			return [x, y];
	}
}

/** The reverse of `fromShown`. */
export function toShown(u: number, v: number, rotation: number, size: { w: number; h: number }): [number, number] {
	switch (((rotation % 360) + 360) % 360) {
		case 90:
			return [size.h - v, u];
		case 180:
			return [size.w - u, size.h - v];
		case 270:
			return [v, size.w - u];
		default:
			return [u, v];
	}
}

/** Bounds of a path's points, padded by half its stroke. */
export function pathBounds(o: PathObject): { x: number; y: number; w: number; h: number } {
	const xs = o.points.map((p) => p[0]);
	const ys = o.points.map((p) => p[1]);
	const pad = o.strokeWidth / 2 + (o.kind === 'arrow' ? o.strokeWidth * 3 + 4 : 0);
	const x = Math.min(...xs) - pad;
	const y = Math.min(...ys) - pad;
	return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
}

/** SVG path data for a path object (y down, page coordinates). Arrows get a head at their end. */
export function pathData(o: PathObject): string {
	const pts = o.points;
	if (!pts.length) return '';
	let d = `M ${pts[0]![0]} ${pts[0]![1]}`;
	if (o.kind === 'ink' && pts.length > 2) {
		// Smooth through the midpoints.
		for (let i = 1; i < pts.length - 1; i++) {
			const [x, y] = pts[i]!;
			const [nx, ny] = pts[i + 1]!;
			d += ` Q ${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
		}
		const last = pts.at(-1)!;
		d += ` L ${last[0]} ${last[1]}`;
	} else {
		for (const [x, y] of pts.slice(1)) d += ` L ${x} ${y}`;
		if (pts.length === 1) d += ` L ${pts[0]![0] + 0.01} ${pts[0]![1]}`;
	}
	if (o.kind === 'arrow' && pts.length >= 2) {
		const [ax, ay] = pts.at(-2)!;
		const [bx, by] = pts.at(-1)!;
		const angle = Math.atan2(by - ay, bx - ax);
		const head = Math.max(8, o.strokeWidth * 4);
		for (const side of [-1, 1]) d += ` M ${bx} ${by} L ${bx - head * Math.cos(angle + (side * Math.PI) / 7)} ${by - head * Math.sin(angle + (side * Math.PI) / 7)}`;
	}
	return d;
}

/** Moves an object by (dx, dy). */
export function moved<T extends PdfObject>(o: T, dx: number, dy: number): T {
	if (isBox(o)) return { ...o, cx: o.cx + dx, cy: o.cy + dy };
	return { ...o, points: (o as PathObject).points.map(([x, y]) => [x + dx, y + dy] as [number, number]) } as T;
}

/** Parses "#rrggbb" into 0..1 channels. */
export function rgbOf(hex: string): [number, number, number] {
	const m = /^#?([0-9a-f]{6})/i.exec(hex);
	const n = m ? parseInt(m[1]!, 16) : 0;
	return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function base64Of(bytes: Uint8Array): string {
	let raw = '';
	for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(raw);
}

export function bytesOf(base64: string): Uint8Array {
	const raw = atob(base64);
	const out = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}
