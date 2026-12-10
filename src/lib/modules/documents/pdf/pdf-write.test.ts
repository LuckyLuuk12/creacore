import { PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { fromShown, toShown, wrapLines, type PdfObject } from './objects';
import { applyEdits, deletePage, insertBlankPage, mayHaveEdits, movePage, readEdits, rotatePage } from './pdf-write';

/** A 1×1 red PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

async function sample(pages = 2): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	for (let i = 0; i < pages; i++) doc.addPage([600, 800]).drawText(`Page ${i + 1}`, { x: 50, y: 700, size: 20 });
	return doc.save();
}

const text: PdfObject = { id: 't', page: 'p1', kind: 'text', cx: 100, cy: 50, w: 120, h: 30, angle: 0, opacity: 1, text: 'Hello', font: 'helvetica', bold: false, italic: false, size: 14, color: '#ff0000', align: 'left', background: '' };
const image: PdfObject = { id: 'i', page: 'p1', kind: 'image', cx: 300, cy: 300, w: 40, h: 40, angle: 90, opacity: 0.5, data: PNG, mime: 'image/png' };
const ink: PdfObject = { id: 'k', page: 'p2', kind: 'ink', points: [[10, 10], [20, 30], [40, 20]], stroke: '#0000ff', strokeWidth: 3, opacity: 1 };
const field: PdfObject = { id: 'f', page: 'p2', kind: 'textfield', cx: 200, cy: 200, w: 150, h: 24, angle: 0, opacity: 1, name: 'Name', multiline: false, size: 12 };

describe('PDF edits', () => {
	it('draws objects, then gives them back with the page as it was', async () => {
		const original = await sample();
		const saved = await applyEdits(original, [[text, image], [ink, field]]);
		expect(mayHaveEdits(saved)).toBe(true);
		expect(mayHaveEdits(original)).toBe(false);

		const back = (await readEdits(saved))!;
		expect(back.objects[0]!.map((o) => o.id)).toEqual(['t', 'i']);
		expect(back.objects[1]!.map((o) => o.id)).toEqual(['k']);
		expect(back.objects[0]![0]).toMatchObject({ text: 'Hello', color: '#ff0000' });

		// The stripped page has its original content again; the new field stays a real field.
		const doc = await PDFDocument.load(back.bytes);
		const contents = doc.getPage(0).node.get(PDFName.of('Contents'));
		const before = (await PDFDocument.load(original)).getPage(0).node.get(PDFName.of('Contents'));
		expect(contents?.toString()).toBe(before?.toString());
		expect(doc.getPage(0).node.get(PDFName.of('CreaCoreEdits'))).toBeUndefined();
		expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(['Name']);
	});

	it('saves again from the stripped file without piling up content', async () => {
		const once = await applyEdits(await sample(1), [[text]]);
		const back = (await readEdits(once))!;
		const twice = await applyEdits(back.bytes, [[{ ...text, text: 'Changed' }]]);
		const again = (await readEdits(twice))!;
		expect(again.objects[0]!.map((o) => (o as unknown as { text: string }).text)).toEqual(['Changed']);
	});

	it('leaves the drawing in place when another program changed the page', async () => {
		const saved = await applyEdits(await sample(1), [[text]]);
		const doc = await PDFDocument.load(saved);
		doc.getPage(0).drawText('added elsewhere', { x: 10, y: 10 });
		const edited = await doc.save();
		expect(await readEdits(edited)).toBeUndefined();
	});

	it('changes pages', async () => {
		let bytes = await sample(3);
		bytes = await rotatePage(bytes, 1, 90);
		bytes = await insertBlankPage(bytes, 1);
		bytes = await movePage(bytes, 0, 3);
		bytes = await deletePage(bytes, 0);
		const doc = await PDFDocument.load(bytes);
		expect(doc.getPageCount()).toBe(3);
		expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([90, 0, 0]);
		await expect(deletePage(await sample(1), 0)).rejects.toThrow(/at least one page/);
	});
});

describe('PDF object helpers', () => {
	it('maps points between a turned page and its unrotated space', () => {
		const size = { w: 600, h: 800 };
		for (const rotation of [0, 90, 180, 270]) {
			const [x, y] = toShown(120, 45, rotation, size);
			expect(fromShown(x, y, rotation, size)).toEqual([120, 45]);
		}
		expect(toShown(0, 0, 90, size)).toEqual([800, 0]);
	});

	it('wraps text like the text box does', () => {
		const measure = (s: string) => s.length;
		expect(wrapLines('aaa bbb ccc', 7, measure)).toEqual(['aaa bbb', 'ccc']);
		expect(wrapLines('abcdefghij', 4, measure)).toEqual(['abcd', 'efgh', 'ij']);
		expect(wrapLines('one\n\ntwo', 10, measure)).toEqual(['one', '', 'two']);
	});
});
