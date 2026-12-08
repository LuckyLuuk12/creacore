import type { PDFDocumentProxy } from 'pdfjs-dist';
import { nativeErrorMessage, officePreview, readBytes } from '#lib/app/native-project.ts';
import { extname } from '#lib/core/paths/paths.ts';

/** Opened directly with PDF.js. */
export const PDF_EXTENSIONS = ['pdf'];

/** Converted to PDF with LibreOffice first (Word, Excel, PowerPoint, OpenDocument). */
export const OFFICE_EXTENSIONS = ['doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp'];

let pdfjs: Promise<typeof import('pdfjs-dist')> | undefined;

/** Loads PDF.js once, with its worker as a separate file (allowed by the CSP's worker-src). */
export function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
	pdfjs ??= (async () => {
		const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
		lib.GlobalWorkerOptions.workerSrc = worker.default;
		return lib;
	})();
	return pdfjs;
}

/**
 * An open PDF, or an Office file shown through a PDF made by LibreOffice.
 * Shared by all views of the document; views keep their own zoom and page.
 */
export class DocumentModel {
	pdf = $state.raw<PDFDocumentProxy | undefined>(undefined);
	pages = $state(0);
	error = $state<string | undefined>(undefined);
	/** Set while LibreOffice converts an Office file. */
	converting = $state(false);
	title = $state<string | undefined>(undefined);

	#loading: Promise<void> | undefined;

	constructor(public path: string) {}

	get extension(): string {
		return extname(this.path);
	}

	/** True for Office files, which are viewed as converted PDFs. */
	get converted(): boolean {
		return OFFICE_EXTENSIONS.includes(this.extension);
	}

	load(): Promise<void> {
		this.#loading ??= this.#load();
		return this.#loading;
	}

	/** Reads the file again (after it changed on disk). */
	reload(): Promise<void> {
		void this.pdf?.loadingTask.destroy();
		this.pdf = undefined;
		this.#loading = undefined;
		return this.load();
	}

	async #load(): Promise<void> {
		this.error = undefined;
		try {
			let source = this.path;
			if (this.converted) {
				this.converting = true;
				try {
					source = await officePreview(this.path);
				} finally {
					this.converting = false;
				}
			}
			const [lib, bytes] = await Promise.all([loadPdfJs(), readBytes(source)]);
			const pdf = await lib.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
			this.pdf = pdf;
			this.pages = pdf.numPages;
			const meta = await pdf.getMetadata().catch(() => undefined);
			const info = meta?.info as { Title?: unknown } | undefined;
			this.title = typeof info?.Title === 'string' && info.Title.trim() ? info.Title.trim() : undefined;
		} catch (error) {
			this.error = error instanceof Error ? error.message : nativeErrorMessage(error);
		}
	}

	dispose(): void {
		void this.pdf?.loadingTask.destroy();
		this.pdf = undefined;
	}
}
