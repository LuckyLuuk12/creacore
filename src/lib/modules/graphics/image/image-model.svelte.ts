import { nativeErrorMessage, readImage } from '#lib/app/native-project.ts';
import { fnv1a, packHistory, unpackHistory } from '#lib/app/undo-history.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { extname } from '#lib/core/paths/paths.ts';
import { anchorOffset, applyEffect, clampRect, extractPalette, parseHex, type EffectId, type Palette, type Rect } from './raster';

/** Extensions the image editor opens. */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif', 'tif', 'tiff', 'tga', 'qoi', 'pbm', 'pgm', 'ppm', 'pnm'];

/** Extensions that can be written back after editing (see commands/images.rs). */
const WRITABLE = new Set(['png', 'jpg', 'jpeg', 'jfif', 'webp', 'bmp', 'ico', 'tif', 'tiff', 'tga', 'qoi', 'pbm', 'pgm', 'ppm', 'pnm']);

/** Formats that store transparency; others start with an opaque (white) canvas. */
const ALPHA = new Set(['png', 'webp', 'gif', 'ico', 'tga', 'qoi', 'tif', 'tiff', 'avif', 'svg']);

const MIME: Record<string, string> = {
	svg: 'image/svg+xml',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	jfif: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	bmp: 'image/bmp',
	ico: 'image/x-icon',
	avif: 'image/avif'
};

/** Undo steps are dropped, oldest first, above this many bytes of patches. */
const MEMORY_BUDGET = 384 * 1024 * 1024;
/** Stored histories keep at most this many bytes of encoded patches. */
const STORED_BUDGET = 64 * 1024 * 1024;

export interface Size {
	w: number;
	h: number;
}

/**
 * One undo step: the pixels of `rect` before and after. Steps that change
 * the size (resize, rotate, crop) keep the whole image on both sides.
 */
export interface HistoryEntry {
	label: string;
	from: Size;
	to: Size;
	rect: Rect;
	before?: ImageData;
	after?: ImageData;
	/** Transparent canvas before and after (only when it changed). */
	transparent?: [boolean, boolean];
	bytes: number;
	/** PNG encodings, made once when the history is stored. */
	encoded?: { before?: Uint8Array; after?: Uint8Array };
}

/** A history detached from its model (closed tab), adopted by the next model of the file. */
export interface HistorySnapshot {
	fileHash: string;
	entries: HistoryEntry[];
	index: number;
	savedIndex: number;
	transparentAtSave: boolean;
}

interface StoredHeader {
	v: 1;
	fileHash: string;
	index: number;
	savedIndex: number;
	transparentAtSave: boolean;
	entries: { label: string; from: Size; to: Size; rect: Rect; transparent?: [boolean, boolean]; before: number; after: number }[];
}

/** Pasted or moved pixels floating above the image until committed. */
export interface Floating {
	canvas: HTMLCanvasElement;
	x: number;
	y: number;
	label: string;
	/** The whole image before lifting or pasting, to record the step on commit. */
	base: ImageData;
	baseSize: Size;
}

function canvasOf(w: number, h: number): HTMLCanvasElement {
	const c = document.createElement('canvas');
	c.width = Math.max(1, w);
	c.height = Math.max(1, h);
	return c;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
	return canvas.getContext('2d', { willReadFrequently: true })!;
}

async function encodePatch(data: ImageData): Promise<Uint8Array> {
	const c = canvasOf(data.width, data.height);
	context(c).putImageData(data, 0, 0);
	const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'));
	if (!blob) throw new Error('Could not encode an undo step');
	return new Uint8Array(await blob.arrayBuffer());
}

async function decodePatch(bytes: Uint8Array): Promise<ImageData> {
	const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }));
	const c = canvasOf(bitmap.width, bitmap.height);
	const ctx = context(c);
	ctx.drawImage(bitmap, 0, 0);
	bitmap.close();
	return ctx.getImageData(0, 0, c.width, c.height);
}

/**
 * An open image: its pixels in a canvas shared by all views, and the undo
 * history of the edits made to them. Tools draw into the canvas and record
 * a step with `record`; size changes go through `replace`. The history is
 * kept per file by the app's `UndoHistoryStore`.
 */
export class ImageModel {
	/** The document's pixels. Views draw it; tools change it and then call `record`. */
	canvas: HTMLCanvasElement | undefined;
	width = $state(0);
	height = $state(0);
	bytes = $state(0);
	error = $state<string | undefined>(undefined);
	loaded = $state(false);
	/** Transparent pixels stay transparent; when off the image sits on white and saves flattened. */
	transparent = $state(true);
	/** Bumped on every change of the pixels or the size, so views redraw. */
	revision = $state(0);
	selection = $state.raw<Rect | undefined>(undefined);
	floating = $state.raw<Floating | undefined>(undefined);
	/** The crop frame while the Crop tool is active (view state, not history). */
	cropRect = $state.raw<Rect | undefined>(undefined);
	/** Width / height the crop frame keeps, or undefined for free. */
	cropAspect = $state<number | undefined>(undefined);

	#entries: HistoryEntry[] = [];
	index = $state(0);
	savedIndex = $state(0);
	#transparentAtSave = true;
	fileHash = '';
	#loading: Promise<void> | undefined;
	#listeners = new Set<() => void>();
	#colors: { revision: number; size: number; result: Palette } | undefined;

	/** A new image that has no file yet; Save asks where to put it. */
	untitled = false;

	constructor(public path: string) {}

	/** Starts as an empty transparent image instead of reading `path`. */
	blank(width: number, height: number): void {
		this.canvas = canvasOf(width, height);
		this.width = width;
		this.height = height;
		this.transparent = true;
		this.#transparentAtSave = true;
		this.loaded = true;
		this.#loading = Promise.resolve();
		this.#changed();
	}

	get extension(): string {
		return extname(this.path);
	}

	get vector(): boolean {
		return this.extension === 'svg';
	}

	/** Whether edits can be saved back into the file's format. */
	get writable(): boolean {
		return WRITABLE.has(this.extension);
	}

	/** Vector images are shown, not edited. */
	get editable(): boolean {
		return !this.vector && this.loaded;
	}

	get dirty(): boolean {
		return this.index !== this.savedIndex || !!this.floating;
	}

	get canUndo(): boolean {
		return this.index > 0 || !!this.floating;
	}

	get canRedo(): boolean {
		return this.index < this.#entries.length;
	}

	/** Labels of the steps, oldest first, for the history list. */
	get steps(): string[] {
		void this.index;
		return this.#entries.map((e) => e.label);
	}

	/** Kept for the Properties panel. */
	get outputWidth(): number {
		return this.width;
	}

	get outputHeight(): number {
		return this.height;
	}

	onChange(listener: () => void): Disposable {
		this.#listeners.add(listener);
		return { dispose: () => this.#listeners.delete(listener) };
	}

	#changed(pixels = true): void {
		if (pixels) this.revision++;
		for (const l of this.#listeners) l();
	}

	get ctx(): CanvasRenderingContext2D {
		return context(this.canvas!);
	}

	load(): Promise<void> {
		this.#loading ??= this.#load();
		return this.#loading;
	}

	/** Reads the file again, dropping unsaved edits and the history. */
	reload(): Promise<void> {
		this.#loading = undefined;
		this.#entries = [];
		this.index = this.savedIndex = 0;
		this.selection = undefined;
		this.floating = undefined;
		return this.load();
	}

	async #load(): Promise<void> {
		this.error = undefined;
		try {
			const data = await readImage(this.path);
			this.bytes = data.byteLength;
			this.fileHash = `${fnv1a(new Uint8Array(data))}-${data.byteLength}`;
			const blob = new Blob([data], { type: MIME[this.extension] ?? 'image/png' });
			const url = URL.createObjectURL(blob);
			try {
				const image = new Image();
				image.src = url;
				await image.decode();
				// SVGs without a size report 0; give them a sensible one.
				const w = image.naturalWidth || 512;
				const h = image.naturalHeight || 512;
				const canvas = canvasOf(w, h);
				context(canvas).drawImage(image, 0, 0, w, h);
				this.canvas = canvas;
				this.width = w;
				this.height = h;
			} finally {
				URL.revokeObjectURL(url);
			}
			this.transparent = ALPHA.has(this.extension);
			this.#transparentAtSave = this.transparent;
			this.loaded = true;
			this.#changed();
		} catch (error) {
			this.error = error instanceof Error ? error.message : nativeErrorMessage(error);
		}
	}

	imageData(rect: Rect = { x: 0, y: 0, w: this.width, h: this.height }): ImageData {
		return this.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
	}

	// History

	#push(entry: HistoryEntry): void {
		this.#entries.length = this.index;
		if (this.savedIndex > this.index) this.savedIndex = -1;
		this.#entries.push(entry);
		this.index = this.#entries.length;
		let total = this.#entries.reduce((n, e) => n + e.bytes, 0);
		while (total > MEMORY_BUDGET && this.#entries.length > 1) {
			total -= this.#entries.shift()!.bytes;
			this.index--;
			this.savedIndex = this.savedIndex > 0 ? this.savedIndex - 1 : -1;
		}
	}

	/**
	 * Records a change of the pixels in `rect`, which a tool already drew;
	 * `before` is that area as it was.
	 */
	record(label: string, rect: Rect, before: ImageData): void {
		const after = this.imageData(rect);
		const size = { w: this.width, h: this.height };
		this.#push({ label, from: size, to: size, rect, before, after, bytes: (before.data.byteLength + after.data.byteLength) });
		this.#changed();
	}

	/** Replaces the whole image (size changes, rotation, crop) as one step. */
	replace(label: string, next: HTMLCanvasElement): void {
		const before = this.imageData();
		const from = { w: this.width, h: this.height };
		this.canvas = next;
		this.width = next.width;
		this.height = next.height;
		const after = this.imageData();
		this.selection = undefined;
		this.#push({ label, from, to: { w: next.width, h: next.height }, rect: { x: 0, y: 0, w: next.width, h: next.height }, before, after, bytes: before.data.byteLength + after.data.byteLength });
		this.#changed();
	}

	#apply(entry: HistoryEntry, direction: 'undo' | 'redo'): void {
		const size = direction === 'undo' ? entry.from : entry.to;
		const data = direction === 'undo' ? entry.before : entry.after;
		if (size.w !== this.width || size.h !== this.height) {
			this.canvas = canvasOf(size.w, size.h);
			this.width = size.w;
			this.height = size.h;
		}
		if (data) {
			const sized = entry.from.w !== entry.to.w || entry.from.h !== entry.to.h;
			this.ctx.putImageData(data, sized ? 0 : entry.rect.x, sized ? 0 : entry.rect.y);
		}
		if (entry.transparent) this.transparent = entry.transparent[direction === 'undo' ? 0 : 1];
	}

	undo(): void {
		if (this.floating) return this.cancelFloating();
		if (this.index === 0) return;
		this.index--;
		this.#apply(this.#entries[this.index]!, 'undo');
		this.selection = undefined;
		this.#changed();
	}

	redo(): void {
		if (this.floating) this.commitFloating();
		if (this.index >= this.#entries.length) return;
		this.#apply(this.#entries[this.index]!, 'redo');
		this.index++;
		this.selection = undefined;
		this.#changed();
	}

	/** Moves to a step of the history (0 is the image as opened). */
	goTo(index: number): void {
		while (this.index > index && this.index > 0) this.undo();
		while (this.index < index && this.canRedo) this.redo();
	}

	markSaved(): void {
		this.savedIndex = this.index;
		this.#transparentAtSave = this.transparent;
		this.#changed(false);
	}

	// Edits

	setTransparent(on: boolean): void {
		if (on === this.transparent) return;
		const size = { w: this.width, h: this.height };
		this.#push({ label: on ? 'Transparent Canvas On' : 'Transparent Canvas Off', from: size, to: size, rect: { x: 0, y: 0, w: 0, h: 0 }, transparent: [this.transparent, on], bytes: 64 });
		this.transparent = on;
		this.#changed();
	}

	/**
	 * Resizes the image: `scale` stretches the pixels (smooth or nearest
	 * neighbour); otherwise only the canvas changes and the image keeps its
	 * pixels at `anchor`.
	 */
	resize(width: number, height: number, options: { scale: boolean; smooth: boolean; anchor: string }): void {
		const w = Math.max(1, Math.min(16384, Math.round(width)));
		const h = Math.max(1, Math.min(16384, Math.round(height)));
		const next = canvasOf(w, h);
		const ctx = context(next);
		if (options.scale) {
			ctx.imageSmoothingEnabled = options.smooth;
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(this.canvas!, 0, 0, w, h);
		} else {
			const { x, y } = anchorOffset({ w: this.width, h: this.height }, { w, h }, options.anchor);
			if (!this.transparent) {
				ctx.fillStyle = '#ffffff';
				ctx.fillRect(0, 0, w, h);
			}
			ctx.drawImage(this.canvas!, x, y);
		}
		this.replace(options.scale ? 'Resize Image' : 'Resize Canvas', next);
	}

	rotate(quarterTurns: number): void {
		const turns = ((quarterTurns % 4) + 4) % 4;
		if (!turns) return;
		const swap = turns % 2 === 1;
		const next = canvasOf(swap ? this.height : this.width, swap ? this.width : this.height);
		const ctx = context(next);
		ctx.translate(next.width / 2, next.height / 2);
		ctx.rotate((turns * Math.PI) / 2);
		ctx.drawImage(this.canvas!, -this.width / 2, -this.height / 2);
		this.replace(turns === 1 ? 'Rotate Right' : turns === 3 ? 'Rotate Left' : 'Rotate 180°', next);
	}

	flip(axis: 'horizontal' | 'vertical'): void {
		const next = canvasOf(this.width, this.height);
		const ctx = context(next);
		ctx.translate(axis === 'horizontal' ? this.width : 0, axis === 'vertical' ? this.height : 0);
		ctx.scale(axis === 'horizontal' ? -1 : 1, axis === 'vertical' ? -1 : 1);
		ctx.drawImage(this.canvas!, 0, 0);
		this.replace(axis === 'horizontal' ? 'Flip Horizontally' : 'Flip Vertically', next);
	}

	crop(rect: Rect): void {
		const r = clampRect(rect, this.width, this.height);
		if (!r) return;
		const next = canvasOf(r.w, r.h);
		context(next).drawImage(this.canvas!, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
		this.replace('Crop', next);
	}

	/** Applies an effect to the selection, or the whole image. */
	effect(id: EffectId, label: string, primary: string, secondary: string): void {
		const rect = (this.selection && clampRect(this.selection, this.width, this.height)) ?? { x: 0, y: 0, w: this.width, h: this.height };
		const before = this.imageData(rect);
		const data = this.imageData(rect);
		applyEffect(data, id, parseHex(primary), parseHex(secondary));
		this.ctx.putImageData(data, rect.x, rect.y);
		this.record(label, rect, before);
	}

	/** Clears the selection (or nothing) to transparent, or white without a transparent canvas. */
	clearSelection(label = 'Delete'): void {
		const rect = this.selection && clampRect(this.selection, this.width, this.height);
		if (!rect) return;
		const before = this.imageData(rect);
		this.#clear(rect);
		this.record(label, rect, before);
	}

	#clear(rect: Rect): void {
		const ctx = this.ctx;
		if (this.transparent) ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
		else {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
		}
	}

	/** Copy of the selected pixels (or the whole image). */
	copySelection(): HTMLCanvasElement {
		const rect = (this.selection && clampRect(this.selection, this.width, this.height)) ?? { x: 0, y: 0, w: this.width, h: this.height };
		const out = canvasOf(rect.w, rect.h);
		context(out).drawImage(this.canvas!, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
		return out;
	}

	// Floating selection

	/** Lifts the selected pixels so they can be moved. */
	liftSelection(): void {
		const rect = this.selection && clampRect(this.selection, this.width, this.height);
		if (!rect || this.floating) return;
		const base = this.imageData();
		const canvas = this.copySelection();
		this.#clear(rect);
		this.floating = { canvas, x: rect.x, y: rect.y, label: 'Move Selection', base, baseSize: { w: this.width, h: this.height } };
		this.selection = { ...rect };
		this.#changed();
	}

	/** Pastes an image as a floating selection at (x, y); grows the canvas when the image is larger. */
	paste(image: CanvasImageSource & { width: number; height: number }, x: number, y: number): void {
		if (this.floating) this.commitFloating();
		if (image.width > this.width || image.height > this.height) {
			this.resize(Math.max(this.width, image.width), Math.max(this.height, image.height), { scale: false, smooth: false, anchor: 'top-left' });
			x = Math.min(x, 0);
			y = Math.min(y, 0);
		}
		x = Math.max(0, Math.min(x, this.width - image.width));
		y = Math.max(0, Math.min(y, this.height - image.height));
		const canvas = canvasOf(image.width, image.height);
		context(canvas).drawImage(image, 0, 0);
		this.floating = { canvas, x, y, label: 'Paste', base: this.imageData(), baseSize: { w: this.width, h: this.height } };
		this.selection = { x, y, w: image.width, h: image.height };
		this.#changed();
	}

	moveFloating(x: number, y: number): void {
		const f = this.floating;
		if (!f) return;
		this.floating = { ...f, x: Math.round(x), y: Math.round(y) };
		this.selection = { x: Math.round(x), y: Math.round(y), w: f.canvas.width, h: f.canvas.height };
		this.#changed();
	}

	/** Draws the floating pixels into the image as one step. */
	commitFloating(): void {
		const f = this.floating;
		if (!f) return;
		this.floating = undefined;
		this.ctx.drawImage(f.canvas, f.x, f.y);
		// The step covers everything that changed: where the pixels came from and where they went.
		const before = f.base;
		const size = { w: this.width, h: this.height };
		const after = this.imageData();
		this.#push({ label: f.label, from: f.baseSize, to: size, rect: { x: 0, y: 0, w: size.w, h: size.h }, before, after, bytes: before.data.byteLength + after.data.byteLength });
		this.#changed();
	}

	/** Drops the floating pixels; for lifted pixels that deletes them from the image. */
	deleteFloating(): void {
		const f = this.floating;
		if (!f) return;
		this.floating = undefined;
		this.selection = undefined;
		const before = f.base;
		const after = this.imageData();
		this.#push({ label: 'Delete', from: f.baseSize, to: { w: this.width, h: this.height }, rect: { x: 0, y: 0, w: this.width, h: this.height }, before, after, bytes: before.data.byteLength + after.data.byteLength });
		this.#changed();
	}

	cancelFloating(): void {
		const f = this.floating;
		if (!f) return;
		this.floating = undefined;
		this.ctx.putImageData(f.base, 0, 0);
		this.selection = undefined;
		this.#changed();
	}

	// Output

	/** The image as PNG bytes, flattened onto white without a transparent canvas. */
	async encodePng(): Promise<Uint8Array> {
		if (this.floating) this.commitFloating();
		const out = canvasOf(this.width, this.height);
		const ctx = context(out);
		if (!this.transparent) {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, out.width, out.height);
		}
		ctx.drawImage(this.canvas!, 0, 0);
		const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
		if (!blob) throw new Error('Could not encode the image');
		return new Uint8Array(await blob.arrayBuffer());
	}

	/** Colours used in the image by frequency (cached per revision). */
	/** The image's colour palette (see `extractPalette`), cached per revision and size. */
	palette(size: number): Palette {
		if (!this.canvas) return { colors: [], distinct: 0, merged: false, sampled: false };
		if (this.#colors?.revision !== this.revision || this.#colors.size !== size)
			this.#colors = { revision: this.revision, size, result: extractPalette(this.imageData(), size) };
		return this.#colors.result;
	}

	// Keeping the history between tabs and sessions

	/** Detaches the history for the next model of this file (the tab closes). */
	snapshot(): HistorySnapshot | undefined {
		if (!this.#entries.length || this.savedIndex < 0) return undefined;
		// Closing discards unsaved edits; they can be redone after reopening.
		return { fileHash: this.fileHash, entries: this.#entries, index: this.savedIndex, savedIndex: this.savedIndex, transparentAtSave: this.#transparentAtSave };
	}

	/** Adopts a history of this file, when the file is still as it was saved. */
	adopt(snapshot: HistorySnapshot, current = snapshot.index): boolean {
		if (!this.loaded || snapshot.fileHash !== this.fileHash || snapshot.savedIndex < 0) return false;
		const saved = snapshot.entries[snapshot.savedIndex - 1];
		const size = saved ? saved.to : snapshot.entries[0]?.from;
		if (size && (size.w !== this.width || size.h !== this.height)) return false;
		this.#entries = snapshot.entries;
		this.index = this.savedIndex = snapshot.savedIndex;
		this.transparent = this.#transparentAtSave = snapshot.transparentAtSave;
		this.goTo(Math.max(0, Math.min(current, this.#entries.length)));
		this.#changed();
		return true;
	}

	/** The history as a binary blob, with the current step (also unsaved edits). */
	async serialize(): Promise<Uint8Array | undefined> {
		if (!this.#entries.length || this.savedIndex < 0) return undefined;
		const chunks: Uint8Array[] = [];
		const add = (bytes: Uint8Array | undefined) => (bytes ? chunks.push(bytes) - 1 : -1);
		// Keep the newest steps that fit the budget, but never cut off the saved step.
		let budget = STORED_BUDGET;
		let first = this.#entries.length;
		while (first > 0) {
			const e = this.#entries[first - 1]!;
			e.encoded ??= { before: e.before && (await encodePatch(e.before)), after: e.after && (await encodePatch(e.after)) };
			const size = (e.encoded.before?.byteLength ?? 0) + (e.encoded.after?.byteLength ?? 0);
			if (size > budget && first <= this.savedIndex) break;
			budget -= size;
			first--;
		}
		const entries = this.#entries.slice(first).map((e) => ({
			label: e.label,
			from: e.from,
			to: e.to,
			rect: e.rect,
			transparent: e.transparent,
			before: add(e.encoded?.before),
			after: add(e.encoded?.after)
		}));
		const header: StoredHeader = {
			v: 1,
			fileHash: this.fileHash,
			index: this.index - first,
			savedIndex: this.savedIndex - first,
			transparentAtSave: this.#transparentAtSave,
			entries
		};
		return packHistory(header, chunks);
	}

	/** Restores a stored history (after a restart), including unsaved edits. */
	async restore(bytes: Uint8Array): Promise<boolean> {
		const unpacked = unpackHistory<StoredHeader>(bytes);
		if (!unpacked || unpacked.header.v !== 1 || unpacked.header.fileHash !== this.fileHash) return false;
		const { header, chunks } = unpacked;
		const entries: HistoryEntry[] = [];
		for (const e of header.entries) {
			const before = e.before >= 0 ? await decodePatch(chunks[e.before]!) : undefined;
			const after = e.after >= 0 ? await decodePatch(chunks[e.after]!) : undefined;
			entries.push({
				label: e.label,
				from: e.from,
				to: e.to,
				rect: e.rect,
				transparent: e.transparent,
				before,
				after,
				bytes: (before?.data.byteLength ?? 0) + (after?.data.byteLength ?? 0),
				encoded: { before: e.before >= 0 ? chunks[e.before]!.slice() : undefined, after: e.after >= 0 ? chunks[e.after]!.slice() : undefined }
			});
		}
		return this.adopt({ fileHash: header.fileHash, entries, index: header.savedIndex, savedIndex: header.savedIndex, transparentAtSave: header.transparentAtSave }, header.index);
	}

	dispose(): void {
		this.#listeners.clear();
	}
}
