import { decodePDFRawStream, degrees, LineCapStyle, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFString, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { bytesOf, isBox, LINE_HEIGHT, pathData, rgbOf, rotatePoint, standardFont, TEXT_PADDING, wrapLines, type BoxObject, type FieldObject, type PdfObject, type TextObject } from './objects';

/**
 * Writing editor objects into a PDF, and reading them back.
 *
 * Saving draws the objects into each page's content, so every PDF reader
 * shows them. The page also keeps (under private keys) its content as it
 * was and the objects as JSON; CreaCore puts the old content back and
 * offers the objects for editing again when the file is reopened. When
 * another program changed the page's content since, the drawn objects
 * stay part of the page and are not offered again.
 *
 * New form fields become ordinary PDF fields and are not kept as objects.
 */

const EDITS = PDFName.of('CreaCoreEdits');
const ORIGINAL = PDFName.of('CreaCoreContents');
const DRAWN = PDFName.of('CreaCoreDrawn');
const CONTENTS = PDFName.of('Contents');

/** Objects as kept in the file: without the editor's page id. */
type Stored = Omit<PdfObject, 'page'>;

export class PdfEditError extends Error {}

async function load(bytes: Uint8Array): Promise<PDFDocument> {
	try {
		return await PDFDocument.load(bytes, { updateMetadata: false });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new PdfEditError(/encrypt/i.test(message) ? 'This PDF is encrypted, so it can only be viewed. Remove the password in another program to edit it.' : `This PDF cannot be edited: ${message}`);
	}
}

/** Whether the bytes may hold CreaCore objects (cheap check before parsing). */
export function mayHaveEdits(bytes: Uint8Array): boolean {
	const needle = 'CreaCoreEdits';
	const first = needle.charCodeAt(0);
	outer: for (let i = bytes.indexOf(first); i >= 0 && i <= bytes.length - needle.length; i = bytes.indexOf(first, i + 1)) {
		for (let j = 1; j < needle.length; j++) if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
		return true;
	}
	return false;
}

/**
 * The PDF without the objects CreaCore drew into it, and those objects per
 * page (by index); undefined when it has none to offer.
 */
export async function readEdits(bytes: Uint8Array): Promise<{ bytes: Uint8Array; objects: Stored[][] } | undefined> {
	if (!mayHaveEdits(bytes)) return undefined;
	const doc = await load(bytes);
	const objects: Stored[][] = [];
	let found = false;
	for (const page of doc.getPages()) {
		const node = page.node;
		const edits = node.get(EDITS);
		const drawn = node.lookupMaybe(DRAWN, PDFString);
		const original = node.get(ORIGINAL);
		let list: Stored[] = [];
		if (edits && drawn && original && node.get(CONTENTS)?.toString() === drawn.decodeText()) {
			try {
				const stream = doc.context.lookup(edits);
				if (stream instanceof PDFRawStream) {
					const parsed = JSON.parse(new TextDecoder().decode(decodePDFRawStream(stream).decode()));
					if (Array.isArray(parsed)) list = parsed;
				}
				node.set(CONTENTS, original);
				found = true;
			} catch {
				list = [];
			}
		}
		node.delete(EDITS);
		node.delete(ORIGINAL);
		node.delete(DRAWN);
		objects.push(list);
	}
	if (!found) return undefined;
	return { bytes: await doc.save(), objects };
}

interface Fonts {
	get(o: TextObject): Promise<PDFFont>;
}

/** Page geometry: crop box corners, y up. */
function frame(page: PDFPage) {
	const box = page.getCropBox();
	return { x0: box.x, y1: box.y + box.height };
}

/** A point of an object's own frame (top left origin, y down, before turning) on the PDF page (y up). */
function place(o: BoxObject, page: PDFPage, lx: number, ly: number): { x: number; y: number } {
	const { x0, y1 } = frame(page);
	const [px, py] = rotatePoint(o.cx - o.w / 2 + lx, o.cy - o.h / 2 + ly, o.angle, o.cx, o.cy);
	return { x: x0 + px, y: y1 - py };
}

const colour = (hex: string) => rgb(...rgbOf(hex));

async function drawObject(doc: PDFDocument, page: PDFPage, o: PdfObject, fonts: Fonts, images: Map<string, PDFImage>): Promise<void> {
	const rotate = degrees(isBox(o) ? -o.angle : 0);
	switch (o.kind) {
		case 'rect':
		case 'ellipse': {
			const fill = o.fill ? colour(o.fill) : undefined;
			const border = o.strokeWidth > 0 ? colour(o.stroke) : undefined;
			const common = { color: fill, borderColor: border, borderWidth: border ? o.strokeWidth : 0, opacity: o.opacity, borderOpacity: o.opacity, rotate };
			if (o.kind === 'rect') page.drawRectangle({ ...place(o, page, 0, o.h), width: o.w, height: o.h, ...common });
			else page.drawEllipse({ ...place(o, page, o.w / 2, o.h / 2), xScale: o.w / 2, yScale: o.h / 2, ...common });
			return;
		}
		case 'image': {
			let image = images.get(o.data);
			if (!image) {
				const bytes = bytesOf(o.data);
				image = o.mime === 'image/jpeg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
				images.set(o.data, image);
			}
			page.drawImage(image, { ...place(o, page, 0, o.h), width: o.w, height: o.h, rotate, opacity: o.opacity });
			return;
		}
		case 'text': {
			if (o.background) page.drawRectangle({ ...place(o, page, 0, o.h), width: o.w, height: o.h, color: colour(o.background), opacity: o.opacity, rotate });
			const font = await fonts.get(o);
			const width = Math.max(1, o.w - 2 * TEXT_PADDING);
			const lineHeight = o.size * LINE_HEIGHT;
			const baseline = o.size * ((LINE_HEIGHT - 1) / 2 + 0.8);
			wrapLines(o.text, width, (s) => font.widthOfTextAtSize(s, o.size)).forEach((line, i) => {
				if (!line) return;
				const lw = font.widthOfTextAtSize(line, o.size);
				const lx = TEXT_PADDING + (o.align === 'center' ? (width - lw) / 2 : o.align === 'right' ? width - lw : 0);
				page.drawText(line, { ...place(o, page, lx, TEXT_PADDING + i * lineHeight + baseline), size: o.size, font, color: colour(o.color), opacity: o.opacity, rotate });
			});
			return;
		}
		case 'ink':
		case 'line':
		case 'arrow': {
			const { x0, y1 } = frame(page);
			page.drawSvgPath(pathData(o), { x: x0, y: y1, borderColor: colour(o.stroke), borderWidth: o.strokeWidth, borderOpacity: o.opacity, borderLineCap: LineCapStyle.Round });
			return;
		}
		case 'textfield':
		case 'checkbox':
			return; // Added as form fields, after the drawing.
	}
}

function uniqueName(doc: PDFDocument, wanted: string): string {
	const form = doc.getForm();
	const base = wanted.trim() || 'Field';
	let name = base;
	for (let n = 2; form.getFieldMaybe(name); n++) name = `${base} ${n}`;
	return name;
}

async function addField(doc: PDFDocument, page: PDFPage, o: FieldObject, fonts: Fonts): Promise<void> {
	const form = doc.getForm();
	const options = { ...place(o, page, 0, o.h), width: o.w, height: o.h, rotate: degrees(-o.angle), borderColor: rgb(0.45, 0.45, 0.45), borderWidth: 1, backgroundColor: rgb(1, 1, 1) };
	if (o.kind === 'checkbox') {
		form.createCheckBox(uniqueName(doc, o.name)).addToPage(page, options);
		return;
	}
	const field = form.createTextField(uniqueName(doc, o.name));
	if (o.multiline) field.enableMultiline();
	field.addToPage(page, { ...options, font: await fonts.get({ font: 'helvetica', bold: false, italic: false } as TextObject) });
	field.setFontSize(o.size);
}

/**
 * The PDF with `objects` (per page index) drawn into its pages; the drawn
 * objects stay editable for CreaCore (see the top of this file).
 */
export async function applyEdits(bytes: Uint8Array, objects: PdfObject[][]): Promise<Uint8Array> {
	const doc = await load(bytes);
	const cache = new Map<string, Promise<PDFFont>>();
	const fonts: Fonts = {
		get: (o) => {
			const name = standardFont(o.font, o.bold, o.italic);
			let font = cache.get(name);
			if (!font) cache.set(name, (font = doc.embedFont(name)));
			return font;
		}
	};
	const images = new Map<string, PDFImage>();
	const pages = doc.getPages();
	for (const [index, list] of objects.entries()) {
		const page = pages[index];
		if (!page || !list.length) continue;
		const drawable = list.filter((o) => o.kind !== 'textfield' && o.kind !== 'checkbox');
		if (drawable.length) {
			const node = page.node;
			// Drawing changes the content array in place, so keep a copy of it.
			const raw = node.get(CONTENTS);
			const looked = raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
			const original = looked instanceof PDFArray ? looked.clone() : (raw ?? doc.context.obj([]));
			for (const o of drawable) await drawObject(doc, page, o, fonts, images);
			const stored: Stored[] = drawable.map(({ page: _page, ...rest }) => rest);
			const json = new TextEncoder().encode(JSON.stringify(stored));
			node.set(EDITS, doc.context.register(doc.context.flateStream(json)));
			node.set(ORIGINAL, original instanceof PDFRef || original instanceof PDFArray || original instanceof PDFDict ? original : doc.context.obj([]));
			node.set(DRAWN, PDFString.of(node.get(CONTENTS)!.toString()));
		}
		for (const o of list) if (o.kind === 'textfield' || o.kind === 'checkbox') await addField(doc, page, o, fonts);
	}
	// Without object streams the page keys stay readable as plain text, for `mayHaveEdits`.
	return doc.save({ useObjectStreams: false });
}

// Pages

export async function rotatePage(bytes: Uint8Array, index: number, delta: number): Promise<Uint8Array> {
	const doc = await load(bytes);
	const page = doc.getPage(index);
	page.setRotation(degrees((((page.getRotation().angle + delta) % 360) + 360) % 360));
	return doc.save();
}

export async function deletePage(bytes: Uint8Array, index: number): Promise<Uint8Array> {
	const doc = await load(bytes);
	if (doc.getPageCount() < 2) throw new PdfEditError('A PDF needs at least one page');
	doc.removePage(index);
	return doc.save();
}

/** Inserts an empty page at `at`, the size of the page next to it (or A4). */
export async function insertBlankPage(bytes: Uint8Array, at: number): Promise<Uint8Array> {
	const doc = await load(bytes);
	const near = doc.getPages()[Math.max(0, Math.min(at, doc.getPageCount()) - 1)];
	const size = near ? near.getSize() : { width: 595.28, height: 841.89 };
	doc.insertPage(at, [size.width, size.height]);
	return doc.save();
}

export async function duplicatePage(bytes: Uint8Array, index: number): Promise<Uint8Array> {
	const doc = await load(bytes);
	const [copy] = await doc.copyPages(doc, [index]);
	doc.insertPage(index + 1, copy!);
	return doc.save();
}

export async function movePage(bytes: Uint8Array, from: number, to: number): Promise<Uint8Array> {
	const doc = await load(bytes);
	// The same page object moves, so its form fields stay attached.
	const page = doc.getPage(from);
	doc.removePage(from);
	doc.insertPage(to, page);
	return doc.save();
}

/** Inserts all pages of another PDF at `at`; returns the new bytes and how many pages came in. */
export async function insertPdf(bytes: Uint8Array, at: number, other: Uint8Array): Promise<{ bytes: Uint8Array; count: number }> {
	const doc = await load(bytes);
	const source = await load(other);
	const pages = await doc.copyPages(source, source.getPageIndices());
	pages.forEach((page, i) => doc.insertPage(at + i, page));
	return { bytes: await doc.save(), count: pages.length };
}

/** Checks that the PDF can be edited (throws `PdfEditError` with the reason). */
export async function checkEditable(bytes: Uint8Array): Promise<void> {
	await load(bytes);
}
