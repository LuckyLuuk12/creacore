import type { PDFPageProxy } from 'pdfjs-dist';
import type { Application } from '#lib/app/application.svelte.ts';
import { openText } from '#lib/modules/graphics/image/ai/actions.ts';
import type { TextReader } from '#lib/modules/graphics/image/ai/ocr.ts';
import type { DocumentModel } from './document-model.svelte';

/** The text a page holds itself, by line. Scanned pages have none. */
async function ownText(page: PDFPageProxy): Promise<string> {
	const { items } = await page.getTextContent();
	return items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('').trim();
}

/** All text of a PDF in a new text file. Pages without text (scans) are read from their picture. */
export async function readPdfText(app: Application, model: DocumentModel): Promise<void> {
	const { pdf } = model;
	if (!pdf) return;
	const out: string[] = [];
	let reader: TextReader | undefined;
	try {
		await app.notifications.withProgress({ title: 'Reading the text', cancellable: true }, async (progress, signal) => {
			for (let n = 1; n <= pdf.numPages && !signal.aborted; n++) {
				progress.report({ fraction: (n - 1) / pdf.numPages, message: `Page ${n} of ${pdf.numPages}` });
				const page = await pdf.getPage(n);
				let text = await ownText(page);
				if (text.length < 8) {
					const { textReader } = await import('#lib/modules/graphics/image/ai/ocr.ts');
					reader ??= await textReader(app.settings.get('graphics.ocrLanguage') ?? 'eng');
					const plain = page.getViewport({ scale: 1 });
					// About 300 dots per inch, which Tesseract reads best.
					const viewport = page.getViewport({ scale: Math.min(300 / 72, 4000 / Math.max(plain.width, plain.height)) });
					const canvas = document.createElement('canvas');
					canvas.width = Math.ceil(viewport.width);
					canvas.height = Math.ceil(viewport.height);
					await page.render({ canvas, viewport }).promise;
					text = await reader.read(canvas);
				}
				if (text) out.push(pdf.numPages > 1 ? `Page ${n}\n\n${text}` : text);
			}
		});
		openText(app, out.join('\n\n\n'));
	} catch (error) {
		app.reportError(error, 'Could not read the text');
	} finally {
		await reader?.close();
	}
}
