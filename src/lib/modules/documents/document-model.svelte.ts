import type { PDFDocumentProxy } from 'pdfjs-dist';
import { nativeErrorMessage, officePreview, readBytes, writeBytes } from '#lib/app/native-project.ts';
import { extname } from '#lib/core/paths/paths.ts';
import { newId, type PdfObject } from './pdf/objects';
/** PDF writing (pdf-lib), loaded with the first PDF that needs it instead of at startup. */
const pdfWrite = () => import('./pdf/pdf-write');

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

/** A page's size before turning (PDF points) and how far it is turned (degrees clockwise). */
export interface PageInfo {
	w: number;
	h: number;
	rotation: number;
}

/** One undo step: the document as it was after the change. */
interface Snapshot {
	label: string;
	/** The PDF without the editor's objects. Shared between steps that did not change pages. */
	base: Uint8Array;
	pageIds: string[];
	objects: PdfObject[];
}

const MAX_STEPS = 200;

/**
 * An open PDF, or an Office file shown through a PDF made by LibreOffice.
 * Shared by all views of the document; views keep their own zoom and page.
 *
 * PDFs can be edited: objects (text, images, drawings, shapes, form
 * fields) stay separate until saving draws them into the pages, and page
 * changes (turn, insert, delete, move) rewrite the PDF at once. Every
 * change is an undo step. Form fields already in the PDF are filled in
 * place by PDF.js and written on save.
 */
export class DocumentModel {
	pdf = $state.raw<PDFDocumentProxy | undefined>(undefined);
	pages = $state(0);
	error = $state<string | undefined>(undefined);
	/** Set while LibreOffice converts an Office file. */
	converting = $state(false);
	title = $state<string | undefined>(undefined);

	/** Page sizes and turns, by index. */
	pageInfo = $state.raw<PageInfo[]>([]);
	/** A stable id per page, by index; objects name their page by id. */
	pageIds = $state.raw<string[]>([]);
	objects = $state.raw<PdfObject[]>([]);
	/** Why the PDF cannot be edited (encrypted, damaged), or undefined. */
	editError = $state<string | undefined>(undefined);
	/** Set while a page change or a save rewrites the PDF. */
	busy = $state(false);
	/** Values typed into the PDF's own form fields that are not saved yet. */
	formsChanged = $state(false);
	/** Bumped when the PDF itself changes (pages), so views render again. */
	revision = $state(0);

	#base: Uint8Array | undefined;
	#history: Snapshot[] = [];
	index = $state(0);
	savedIndex = $state(0);
	#before: PdfObject[] | undefined;
	#listeners = new Set<() => void>();
	#loading: Promise<void> | undefined;

	constructor(public path: string) {}

	get extension(): string {
		return extname(this.path);
	}

	/** True for Office files, which are viewed as converted PDFs. */
	get converted(): boolean {
		return OFFICE_EXTENSIONS.includes(this.extension);
	}

	/** Whether the document can be changed and saved. */
	get editable(): boolean {
		return !this.converted && !!this.pdf && !this.editError;
	}

	get dirty(): boolean {
		return this.index !== this.savedIndex || this.formsChanged;
	}

	get canUndo(): boolean {
		return this.index > 0 && !this.busy;
	}

	get canRedo(): boolean {
		return this.index < this.#history.length - 1 && !this.busy;
	}

	get undoLabel(): string | undefined {
		return this.index > 0 ? this.#history[this.index]!.label : undefined;
	}

	get redoLabel(): string | undefined {
		return this.#history[this.index + 1]?.label;
	}

	/** Called when `dirty` may have changed. */
	onChange(listener: () => void): { dispose(): void } {
		this.#listeners.add(listener);
		return { dispose: () => this.#listeners.delete(listener) };
	}

	#changed(): void {
		for (const l of this.#listeners) l();
	}

	load(): Promise<void> {
		this.#loading ??= this.#load();
		return this.#loading;
	}

	/** Reads the file again (after it changed on disk), dropping unsaved edits. */
	reload(): Promise<void> {
		void this.pdf?.loadingTask.destroy();
		this.pdf = undefined;
		this.#loading = undefined;
		return this.load();
	}

	/**
	 * Shows a PDF that another program wrote again (LaTeX, an export), keeping
	 * the place. False while it is not complete: it is asked again later.
	 */
	async refresh(): Promise<boolean> {
		if (this.converted || this.dirty || this.busy || !this.pdf) return true;
		const bytes = new Uint8Array(await readBytes(this.path));
		if (!new TextDecoder('latin1').decode(bytes.subarray(-1024)).includes('%%EOF')) return false;
		// Busy: nothing can be edited until the new file is there.
		await this.#busy(() => (this.#loading = this.#load()));
		return true;
	}

	async #load(): Promise<void> {
		this.error = undefined;
		this.editError = undefined;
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
			let bytes: Uint8Array = new Uint8Array(await readBytes(source));
			let stored: PdfObject[][] = [];
			if (!this.converted) {
				// Objects CreaCore drew into the file come back as objects.
				const write = await pdfWrite();
				const edits = await write.readEdits(bytes).catch((error) => {
					this.editError = error instanceof write.PdfEditError ? error.message : undefined;
					return undefined;
				});
				if (edits) {
					bytes = edits.bytes;
					stored = edits.objects as PdfObject[][];
				}
			}
			await this.#open(bytes);
			const ids = Array.from({ length: this.pages }, () => newId());
			const objects = stored.flatMap((list, i) => (ids[i] ? list.map((o) => ({ ...o, id: o.id || newId(), page: ids[i]! }) as PdfObject) : []));
			this.pageIds = ids;
			this.objects = objects;
			this.#history = [{ label: 'Open', base: bytes, pageIds: ids, objects }];
			this.index = this.savedIndex = 0;
			this.formsChanged = false;
			const meta = await this.pdf!.getMetadata().catch(() => undefined);
			const info = meta?.info as { Title?: unknown } | undefined;
			this.title = typeof info?.Title === 'string' && info.Title.trim() ? info.Title.trim() : undefined;
			// Encrypted or damaged PDFs show, but cannot be edited.
			if (!this.converted && !this.editError) void pdfWrite().then((write) => write.checkEditable(bytes)).catch((error) => (this.editError = error instanceof Error ? error.message : String(error)));
			this.#changed();
		} catch (error) {
			this.error = error instanceof Error ? error.message : nativeErrorMessage(error);
		}
	}

	/** Shows `bytes` (the PDF without objects) with PDF.js. */
	async #open(bytes: Uint8Array): Promise<void> {
		const lib = await loadPdfJs();
		// PDF.js takes over the buffer it gets, so it gets a copy.
		const pdf = await lib.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise;
		const info: PageInfo[] = [];
		for (let i = 1; i <= pdf.numPages; i++) {
			const page = await pdf.getPage(i);
			const v = page.getViewport({ scale: 1, rotation: 0 });
			info.push({ w: v.width, h: v.height, rotation: page.rotate });
		}
		const previous = this.pdf;
		(pdf.annotationStorage as unknown as { onSetModified: () => void }).onSetModified = () => {
			this.formsChanged = true;
			this.#changed();
		};
		this.#base = bytes;
		this.pageInfo = info;
		this.pdf = pdf;
		this.pages = pdf.numPages;
		this.revision++;
		if (previous) void previous.loadingTask.destroy();
	}

	// History

	#push(label: string, next: Partial<Omit<Snapshot, 'label'>>): void {
		const current = this.#history[this.index]!;
		const snapshot: Snapshot = { label, base: next.base ?? current.base, pageIds: next.pageIds ?? this.pageIds, objects: next.objects ?? this.objects };
		this.#history.length = this.index + 1;
		if (this.savedIndex > this.index) this.savedIndex = -1;
		this.#history.push(snapshot);
		if (this.#history.length > MAX_STEPS) {
			this.#history.shift();
			this.savedIndex = this.savedIndex > 0 ? this.savedIndex - 1 : -1;
		}
		this.index = this.#history.length - 1;
		this.pageIds = snapshot.pageIds;
		this.objects = snapshot.objects;
		this.#changed();
	}

	async #restore(index: number): Promise<void> {
		const snapshot = this.#history[index]!;
		const pagesChanged = snapshot.base !== this.#base;
		this.index = index;
		this.objects = snapshot.objects;
		this.pageIds = snapshot.pageIds;
		this.#before = undefined;
		this.#changed();
		if (pagesChanged) await this.#busy(() => this.#open(snapshot.base));
	}

	undo(): Promise<void> {
		return this.canUndo ? this.#restore(this.index - 1) : Promise.resolve();
	}

	redo(): Promise<void> {
		return this.canRedo ? this.#restore(this.index + 1) : Promise.resolve();
	}

	async #busy<T>(run: () => Promise<T>): Promise<T> {
		this.busy = true;
		try {
			return await run();
		} finally {
			this.busy = false;
		}
	}

	// Objects

	object(id: string | undefined): PdfObject | undefined {
		return id ? this.objects.find((o) => o.id === id) : undefined;
	}

	add(object: PdfObject, label = 'Add'): void {
		this.#push(label, { objects: [...this.objects, object] });
	}

	remove(id: string): void {
		if (!this.object(id)) return;
		this.#push('Delete', { objects: this.objects.filter((o) => o.id !== id) });
	}

	/** Changes an object as one undo step. */
	update(id: string, patch: Partial<PdfObject>, label = 'Edit'): void {
		const current = this.object(id);
		if (!current) return;
		this.#before = undefined;
		this.#push(label, { objects: this.objects.map((o) => (o.id === id ? ({ ...o, ...patch } as PdfObject) : o)) });
	}

	/** Adds an object that is still being made (a text box being typed); `finishLive` records it, `cancelLive` drops it. */
	addLive(object: PdfObject): void {
		this.#before ??= this.objects;
		this.objects = [...this.objects, object];
	}

	/** Changes an object while it is dragged; `finishLive` records the step. */
	updateLive(id: string, next: PdfObject): void {
		this.#before ??= this.objects;
		this.objects = this.objects.map((o) => (o.id === id ? next : o));
	}

	finishLive(label: string): void {
		const before = this.#before;
		this.#before = undefined;
		if (!before || before === this.objects) return;
		const after = this.objects;
		this.objects = before;
		this.#push(label, { objects: after });
	}

	cancelLive(): void {
		if (this.#before) this.objects = this.#before;
		this.#before = undefined;
	}

	/** Moves an object to the front (drawn last) or the back. */
	arrange(id: string, front: boolean): void {
		const o = this.object(id);
		if (!o) return;
		const rest = this.objects.filter((x) => x !== o);
		this.#push(front ? 'Bring to Front' : 'Send to Back', { objects: front ? [...rest, o] : [o, ...rest] });
	}

	// Pages

	/** The PDF with the values typed into its form fields, so a page change keeps them. */
	async #currentBase(): Promise<Uint8Array> {
		if (this.formsChanged && this.pdf) {
			const bytes = new Uint8Array(await this.pdf.saveDocument());
			this.formsChanged = false;
			return bytes;
		}
		return this.#base!;
	}

	async #changePages(label: string, change: (bytes: Uint8Array) => Promise<Uint8Array>, ids: (old: string[]) => string[], objects?: (list: PdfObject[]) => PdfObject[]): Promise<void> {
		if (!this.editable || this.busy) return;
		await this.#busy(async () => {
			const bytes = await change(await this.#currentBase());
			await this.#open(bytes);
			this.#push(label, { base: bytes, pageIds: ids(this.pageIds), objects: objects ? objects(this.objects) : this.objects });
		});
	}

	async rotatePage(index: number, delta: 90 | -90): Promise<void> {
		const write = await pdfWrite();
		return this.#changePages(delta > 0 ? 'Rotate Page Right' : 'Rotate Page Left', (b) => write.rotatePage(b, index, delta), (ids) => ids);
	}

	async deletePage(index: number): Promise<void> {
		const write = await pdfWrite();
		const id = this.pageIds[index];
		return this.#changePages('Delete Page', (b) => write.deletePage(b, index), (ids) => ids.filter((_, i) => i !== index), (list) => list.filter((o) => o.page !== id));
	}

	async insertBlankPage(at: number): Promise<void> {
		const write = await pdfWrite();
		return this.#changePages('Insert Page', (b) => write.insertBlankPage(b, at), (ids) => [...ids.slice(0, at), newId(), ...ids.slice(at)]);
	}

	async duplicatePage(index: number): Promise<void> {
		const write = await pdfWrite();
		const source = this.pageIds[index];
		const copy = newId();
		return this.#changePages(
			'Duplicate Page',
			(b) => write.duplicatePage(b, index),
			(ids) => [...ids.slice(0, index + 1), copy, ...ids.slice(index + 1)],
			(list) => [...list, ...list.filter((o) => o.page === source).map((o) => ({ ...o, id: newId(), page: copy }))]
		);
	}

	async movePage(from: number, to: number): Promise<void> {
		const write = await pdfWrite();
		if (to < 0 || to >= this.pages || from === to) return Promise.resolve();
		return this.#changePages(
			to > from ? 'Move Page Down' : 'Move Page Up',
			(b) => write.movePage(b, from, to),
			(ids) => {
				const next = ids.filter((_, i) => i !== from);
				next.splice(to, 0, ids[from]!);
				return next;
			}
		);
	}

	/** Inserts the pages of another PDF at `at`. */
	async insertPdf(at: number, other: Uint8Array): Promise<number> {
		const write = await pdfWrite();
		let count = 0;
		await this.#changePages(
			'Insert PDF',
			async (b) => {
				const result = await write.insertPdf(b, at, other);
				count = result.count;
				return result.bytes;
			},
			(ids) => [...ids.slice(0, at), ...Array.from({ length: count }, () => newId()), ...ids.slice(at)]
		);
		return count;
	}

	// Saving

	/** The file to write: the PDF with typed form values, objects drawn in. */
	async encode(): Promise<Uint8Array> {
		const bytes = this.formsChanged && this.pdf ? new Uint8Array(await this.pdf.saveDocument()) : this.#base!;
		const perPage = this.pageIds.map((id) => this.objects.filter((o) => o.page === id));
		return perPage.some((list) => list.length) ? (await pdfWrite()).applyEdits(bytes, perPage) : bytes;
	}

	/** Writes the PDF to `path` (this file, or a copy). */
	async save(path = this.path): Promise<void> {
		if (!this.editable) throw new Error(this.editError ?? 'This document cannot be saved');
		await this.#busy(async () => {
			const fields = this.objects.some((o) => o.kind === 'textfield' || o.kind === 'checkbox');
			const formsChanged = this.formsChanged;
			const step = this.#history[this.index]!;
			const drawn = this.objects;
			const bytes = await this.encode();
			await writeBytes(path, bytes);
			if (path !== this.path) return;
			if (fields || formsChanged) {
				// New fields and typed values are part of the PDF now; the other objects stay objects.
				const stripped = (await (await pdfWrite()).readEdits(bytes))?.bytes ?? bytes;
				const before = this.objects;
				const objects = before.filter((o) => o.kind !== 'textfield' && o.kind !== 'checkbox');
				await this.#open(stripped);
				this.#history = [{ label: 'Save', base: stripped, pageIds: this.pageIds, objects }];
				this.objects = objects;
				this.index = 0;
				this.savedIndex = drawn === before ? 0 : -1;
			} else {
				this.savedIndex = this.#history.indexOf(step);
			}
			this.formsChanged = false;
			this.#changed();
		});
	}

	dispose(): void {
		this.#listeners.clear();
		void this.pdf?.loadingTask.destroy();
		this.pdf = undefined;
	}
}
