import { t } from '#lib/i18n/index.ts';
import { nativeErrorMessage, readBytes, readImage } from '#lib/app/native-project.ts';
import { RAW_EXTENSIONS } from '#lib/core/media/raw.ts';
import { fnv1a, packHistory, unpackHistory } from '#lib/app/undo-history.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { extname } from '#lib/core/paths/paths.ts';
import { embedLayers, extractLayers } from './layered-png';
import { adjust, type Adjustments } from './adjust';
import { clampSelection, erase, keepOutside, type Selection } from './selection';
import { anchorOffset, applyEffect, clampRect, extractPalette, parseHex, type EffectId, type Palette, type Rect } from './raster';

/** Extensions the image editor opens. */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif', 'tif', 'tiff', 'tga', 'qoi', 'pbm', 'pgm', 'ppm', 'pnm', 'psd', 'psb', 'heic', 'heif', 'hif', 'jxl', ...RAW_EXTENSIONS];

/** Extensions that can be written back after editing (see commands/images.rs). */
const WRITABLE = new Set(['png', 'jpg', 'jpeg', 'jfif', 'webp', 'bmp', 'ico', 'tif', 'tiff', 'tga', 'qoi', 'pbm', 'pgm', 'ppm', 'pnm']);

/** Formats that store transparency; others start with an opaque (white) canvas. */
const ALPHA = new Set(['png', 'webp', 'gif', 'ico', 'tga', 'qoi', 'tif', 'tiff', 'avif', 'svg', 'psd', 'psb']);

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
	avif: 'image/avif',
	heic: 'image/heic',
	heif: 'image/heif',
	hif: 'image/heif',
	jxl: 'image/jxl'
};

/** Undo steps are dropped, oldest first, above this many bytes of patches. */
const MEMORY_BUDGET = 384 * 1024 * 1024;
/** Stored histories keep at most this many bytes of encoded patches. */
const STORED_BUDGET = 64 * 1024 * 1024;

export interface Size {
	w: number;
	h: number;
}

/** One layer of the image. Layers are listed bottom first. */
export interface Layer {
	id: number;
	name: string;
	visible: boolean;
	/** 0 to 1. */
	opacity: number;
	canvas: HTMLCanvasElement;
}

/** A layer as an undo step keeps it; `data` only for layers whose pixels the step changes. */
interface LayerState {
	id: number;
	name: string;
	visible: boolean;
	opacity: number;
	data?: ImageData;
}

/** The layer stack at one moment, for steps that add, remove, reorder or resize layers. */
interface StackState {
	size: Size;
	active: number;
	layers: LayerState[];
}

/**
 * One undo step: the pixels of `rect` in one layer before and after, or
 * (`stack`) the whole layer stack before and after.
 */
export interface HistoryEntry {
	label: string;
	from: Size;
	to: Size;
	rect: Rect;
	/** Layer the pixels belong to (the first layer when absent). */
	layer?: number;
	before?: ImageData;
	after?: ImageData;
	stack?: [StackState, StackState];
	/** Transparent canvas before and after (only when it changed). */
	transparent?: [boolean, boolean];
	bytes: number;
	/** PNG encodings, made once when the history is stored. */
	encoded?: { before?: Uint8Array; after?: Uint8Array; stack?: [(Uint8Array | undefined)[], (Uint8Array | undefined)[]] };
}

/** A history detached from its model (closed tab), adopted by the next model of the file. */
export interface HistorySnapshot {
	fileHash: string;
	entries: HistoryEntry[];
	index: number;
	savedIndex: number;
	transparentAtSave: boolean;
	/** Layer ids (bottom first) as the file was saved. */
	layersAtSave: number[];
}

interface StoredStack {
	size: Size;
	active: number;
	layers: { id: number; name: string; visible: boolean; opacity: number; data: number }[];
}

interface StoredHeader {
	v: 1 | 2;
	fileHash: string;
	index: number;
	savedIndex: number;
	transparentAtSave: boolean;
	layersAtSave?: number[];
	entries: { label: string; from: Size; to: Size; rect: Rect; layer?: number; transparent?: [boolean, boolean]; before: number; after: number; stack?: [StoredStack, StoredStack] }[];
}

/** Pasted or moved pixels floating above the active layer until committed. */
export interface Floating {
	canvas: HTMLCanvasElement;
	x: number;
	y: number;
	label: string;
	/** The whole layer before lifting or pasting, to record the step on commit. */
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

function canvasFrom(data: ImageData): HTMLCanvasElement {
	const c = canvasOf(data.width, data.height);
	context(c).putImageData(data, 0, 0);
	return c;
}

async function pngOf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
	if (!blob) throw new Error('Could not encode the image');
	return new Uint8Array(await blob.arrayBuffer());
}

function encodePatch(data: ImageData): Promise<Uint8Array> {
	return pngOf(canvasFrom(data));
}

async function decodePatch(bytes: Uint8Array): Promise<ImageData> {
	const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }));
	const c = canvasOf(bitmap.width, bitmap.height);
	const ctx = context(c);
	ctx.drawImage(bitmap, 0, 0);
	bitmap.close();
	return ctx.getImageData(0, 0, c.width, c.height);
}

const stateBytes = (s: StackState) => s.layers.reduce((n, l) => n + (l.data?.data.byteLength ?? 0), 0) + 64;

/**
 * An open image: its layers (canvases shared by all views) and the undo
 * history of the edits made to them. Tools draw into the active layer
 * (`canvas`) and record a step with `record`; layer and size changes are
 * steps of their own. The history is kept per file by the app's
 * `UndoHistoryStore`.
 */
export class ImageModel {
	/** The layers, bottom first. Replaced (not changed in place) when one changes. */
	layers = $state.raw<Layer[]>([]);
	/** The layer tools paint on. */
	activeId = $state(1);
	width = $state(0);
	height = $state(0);
	bytes = $state(0);
	error = $state<string | undefined>(undefined);
	/** What a Photoshop file has that is shown differently here. */
	simplified: string[] = [];
	loaded = $state(false);
	/** Transparent pixels stay transparent; when off the image sits on white and saves flattened. */
	transparent = $state(true);
	/** Bumped on every change of the pixels, the layers or the size, so views redraw. */
	revision = $state(0);
	selection = $state.raw<Selection | undefined>(undefined);
	floating = $state.raw<Floating | undefined>(undefined);
	/** The crop frame while the Crop tool is active (view state, not history). */
	cropRect = $state.raw<Rect | undefined>(undefined);
	/** Width / height the crop frame keeps, or undefined for free. */
	cropAspect = $state<number | undefined>(undefined);
	/** The Remove Background view is open over the canvas (view state). */
	removingBackground = $state(false);
	/** The Adjust panel is open: the layer shows its preview, `before` is how the area was. */
	adjusting = $state.raw<{ layer: number; rect: Selection; before: ImageData } | undefined>(undefined);

	#entries: HistoryEntry[] = [];
	index = $state(0);
	savedIndex = $state(0);
	#transparentAtSave = true;
	#layersAtSave: number[] = [1];
	#nextId = 2;
	fileHash = '';
	#loading: Promise<void> | undefined;
	#listeners = new Set<() => void>();
	#colors: { revision: number; size: number; result: Palette } | undefined;
	#merged: { revision: number; canvas: HTMLCanvasElement } | undefined;
	/** Layer and opacity before an opacity slider started moving. */
	#opacityFrom: { id: number; opacity: number } | undefined;

	/** A new image that has no file yet; Save asks where to put it. */
	untitled = false;

	constructor(public path: string) {}

	/** Starts as an empty transparent image instead of reading `path`. */
	blank(width: number, height: number): void {
		this.layers = [{ id: 1, name: 'Layer 1', visible: true, opacity: 1, canvas: canvasOf(width, height) }];
		this.activeId = 1;
		this.#nextId = 2;
		this.#layersAtSave = [1];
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

	/** Whether the file's format keeps layers (layered PNG); others save merged. */
	get keepsLayers(): boolean {
		return this.extension === 'png';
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

	// Layers

	/** The layer tools paint on. */
	get activeLayer(): Layer | undefined {
		return this.layers.find((l) => l.id === this.activeId) ?? this.layers.at(-1);
	}

	/** The pixels of the active layer. Views draw `layers`; tools change this and then call `record`. */
	get canvas(): HTMLCanvasElement | undefined {
		return this.activeLayer?.canvas;
	}

	get ctx(): CanvasRenderingContext2D {
		return context(this.canvas!);
	}

	/** Whether clearing and erasing on the active layer leaves transparency (else white, on the bottom layer of a white canvas). */
	get clearsToTransparent(): boolean {
		return this.transparent || this.activeLayer !== this.layers[0];
	}

	/** Whether the image is more than its pixels: several layers, or one that is hidden or see-through. */
	get layered(): boolean {
		return this.layers.length > 1 || this.layers.some((l) => !l.visible || l.opacity < 1);
	}

	#layer(id: number | undefined): Layer | undefined {
		return id === undefined ? this.layers[0] : this.layers.find((l) => l.id === id);
	}

	#freeName(): string {
		const names = new Set(this.layers.map((l) => l.name));
		let n = 1;
		const name = () => t(`Layer ${n}`);
		while (names.has(name())) n++;
		return name();
	}

	/** The stack as it is, with the pixels of the layers in `withData`. */
	#state(withData: Iterable<number> | 'all' = []): StackState {
		const ids = withData === 'all' ? undefined : new Set(withData);
		return {
			size: { w: this.width, h: this.height },
			active: this.activeId,
			layers: this.layers.map((l) => ({
				id: l.id,
				name: l.name,
				visible: l.visible,
				opacity: l.opacity,
				data: !ids || ids.has(l.id) ? context(l.canvas).getImageData(0, 0, l.canvas.width, l.canvas.height) : undefined
			}))
		};
	}

	#applyState(state: StackState): void {
		const existing = new Map(this.layers.map((l) => [l.id, l.canvas]));
		this.width = state.size.w;
		this.height = state.size.h;
		this.layers = state.layers.map((s) => ({
			id: s.id,
			name: s.name,
			visible: s.visible,
			opacity: s.opacity,
			canvas: s.data ? canvasFrom(s.data) : (existing.get(s.id) ?? canvasOf(state.size.w, state.size.h))
		}));
		this.activeId = state.active;
		this.#nextId = Math.max(this.#nextId, ...this.layers.map((l) => l.id + 1));
	}

	#pushStack(label: string, before: StackState, after: StackState): void {
		this.#push({ label, from: before.size, to: after.size, rect: { x: 0, y: 0, w: after.size.w, h: after.size.h }, stack: [before, after], bytes: stateBytes(before) + stateBytes(after) });
		this.#changed();
	}

	/** Makes a layer the one tools paint on (not an undo step). */
	selectLayer(id: number): void {
		if (id === this.activeId || !this.#layer(id)) return;
		this.#settle();
		this.activeId = id;
		this.#changed(false);
	}

	/** Adds an empty layer above the active one and selects it. */
	addLayer(): void {
		if (!this.loaded) return;
		this.#settle();
		const before = this.#state();
		const layer: Layer = { id: this.#nextId++, name: this.#freeName(), visible: true, opacity: 1, canvas: canvasOf(this.width, this.height) };
		const at = this.layers.indexOf(this.activeLayer!) + 1;
		this.layers = [...this.layers.slice(0, at), layer, ...this.layers.slice(at)];
		this.activeId = layer.id;
		this.#pushStack('New Layer', before, this.#state());
	}

	duplicateLayer(id = this.activeId): void {
		const source = this.#layer(id);
		if (!source) return;
		this.#settle();
		const before = this.#state();
		const canvas = canvasOf(this.width, this.height);
		context(canvas).drawImage(source.canvas, 0, 0);
		const layer: Layer = { ...source, id: this.#nextId++, name: t(`${source.name} copy`), canvas };
		const at = this.layers.indexOf(source) + 1;
		this.layers = [...this.layers.slice(0, at), layer, ...this.layers.slice(at)];
		this.activeId = layer.id;
		this.#pushStack('Duplicate Layer', before, this.#state([layer.id]));
	}

	/** Removes a layer; the last one stays. */
	deleteLayer(id = this.activeId): void {
		const layer = this.#layer(id);
		if (!layer || this.layers.length < 2) return;
		this.#settle();
		const before = this.#state([id]);
		const at = this.layers.indexOf(layer);
		this.layers = this.layers.filter((l) => l !== layer);
		if (this.activeId === id) this.activeId = (this.layers[at - 1] ?? this.layers[0]!).id;
		this.#pushStack('Delete Layer', before, this.#state());
	}

	/** Moves a layer to `index` in the stack (0 is the bottom). */
	moveLayer(id: number, index: number): void {
		const layer = this.#layer(id);
		if (!layer) return;
		const to = Math.max(0, Math.min(this.layers.length - 1, index));
		const from = this.layers.indexOf(layer);
		if (from === to) return;
		this.#settle();
		const before = this.#state();
		const rest = this.layers.filter((l) => l !== layer);
		this.layers = [...rest.slice(0, to), layer, ...rest.slice(to)];
		this.#pushStack(to > from ? 'Move Layer Up' : 'Move Layer Down', before, this.#state());
	}

	/** Shows or hides a layer. Hiding the active layer selects the top visible one. */
	setLayerVisible(id: number, visible: boolean): void {
		const layer = this.#layer(id);
		if (!layer || layer.visible === visible) return;
		this.#settle();
		const before = this.#state();
		this.layers = this.layers.map((l) => (l === layer ? { ...l, visible } : l));
		if (!visible && id === this.activeId) {
			const top = this.layers.findLast((l) => l.visible);
			if (top) this.activeId = top.id;
		}
		this.#pushStack(visible ? 'Show Layer' : 'Hide Layer', before, this.#state());
	}

	/**
	 * Sets a layer's opacity (0 to 1). While a slider moves, pass
	 * `commit: false`; the final value records one step.
	 */
	setLayerOpacity(id: number, opacity: number, commit = true): void {
		const layer = this.#layer(id);
		if (!layer) return;
		const value = Math.max(0, Math.min(1, opacity));
		if (this.#opacityFrom?.id !== id) this.#opacityFrom = { id, opacity: layer.opacity };
		const start = this.#opacityFrom.opacity;
		this.layers = this.layers.map((l) => (l === layer ? { ...l, opacity: value } : l));
		if (!commit) return this.#changed();
		this.#opacityFrom = undefined;
		if (start === value) return this.#changed();
		const after = this.#state();
		const before = { ...after, layers: after.layers.map((l) => (l.id === id ? { ...l, opacity: start } : l)) };
		this.#pushStack('Layer Opacity', before, after);
	}

	renameLayer(id: number, name: string): void {
		const layer = this.#layer(id);
		const trimmed = name.trim();
		if (!layer || !trimmed || trimmed === layer.name) return;
		const before = this.#state();
		this.layers = this.layers.map((l) => (l === layer ? { ...l, name: trimmed } : l));
		this.#pushStack('Rename Layer', before, this.#state());
	}

	/** Whether `id` and the layer below it are both shown, so they can be merged. */
	canMergeDown(id = this.activeId): boolean {
		const layer = this.#layer(id);
		const below = layer && this.layers[this.layers.indexOf(layer) - 1];
		return !!layer?.visible && !!below?.visible;
	}

	/**
	 * Merges a layer into the one below it. The result looks as the two did:
	 * both opacities go into the pixels and the merged layer is fully opaque.
	 */
	mergeDown(id = this.activeId): void {
		if (!this.canMergeDown(id)) return;
		const layer = this.#layer(id)!;
		const below = this.layers[this.layers.indexOf(layer) - 1]!;
		this.#settle();
		const before = this.#state([id, below.id]);
		const canvas = canvasOf(this.width, this.height);
		const ctx = context(canvas);
		ctx.globalAlpha = below.opacity;
		ctx.drawImage(below.canvas, 0, 0);
		ctx.globalAlpha = layer.opacity;
		ctx.drawImage(layer.canvas, 0, 0);
		this.layers = this.layers.filter((l) => l !== layer).map((l) => (l === below ? { ...l, opacity: 1, canvas } : l));
		this.activeId = below.id;
		this.#pushStack('Merge Down', before, this.#state([below.id]));
	}

	/** Merges the visible layers into one; hidden layers are dropped. */
	flatten(): void {
		if (this.layers.length < 2 && !this.layered) return;
		this.#settle();
		const before = this.#state('all');
		const bottom = this.layers[0]!;
		const canvas = canvasOf(this.width, this.height);
		this.#drawLayers(context(canvas));
		this.layers = [{ id: bottom.id, name: bottom.name, visible: true, opacity: 1, canvas }];
		this.activeId = bottom.id;
		this.#pushStack('Flatten Image', before, this.#state('all'));
	}

	/** Replaces the image by an enlarged picture of its merged layers. The transparency is stretched smoothly. */
	enlarge(picture: ImageData): void {
		this.#settle();
		const before = this.#state('all');
		const canvas = canvasOf(picture.width, picture.height);
		const ctx = context(canvas);
		ctx.putImageData(picture, 0, 0);
		ctx.globalCompositeOperation = 'destination-in';
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(this.merged(), 0, 0, picture.width, picture.height);
		const bottom = this.layers[0]!;
		this.layers = [{ id: bottom.id, name: bottom.name, visible: true, opacity: 1, canvas }];
		this.activeId = bottom.id;
		this.width = picture.width;
		this.height = picture.height;
		this.selection = undefined;
		this.#pushStack('Enlarge', before, this.#state('all'));
	}

	/** Draws the visible layers, bottom first, into `ctx`. */
	#drawLayers(ctx: CanvasRenderingContext2D): void {
		for (const l of this.layers) {
			if (!l.visible || l.opacity <= 0) continue;
			ctx.globalAlpha = l.opacity;
			ctx.drawImage(l.canvas, 0, 0);
		}
		ctx.globalAlpha = 1;
	}

	/** The visible layers merged (transparent where nothing is), cached per revision. Do not draw into it. */
	merged(): HTMLCanvasElement {
		const only = this.layers.length === 1 ? this.layers[0] : undefined;
		if (only && only.visible && only.opacity === 1) return only.canvas;
		if (this.#merged?.revision === this.revision && this.#merged.canvas.width === this.width && this.#merged.canvas.height === this.height) return this.#merged.canvas;
		const canvas = canvasOf(this.width, this.height);
		this.#drawLayers(context(canvas));
		this.#merged = { revision: this.revision, canvas };
		return canvas;
	}

	/** Colour of the merged image at a pixel, as the view shows it. */
	pixelAt(x: number, y: number): [number, number, number, number] {
		const [r, g, b, a] = context(this.merged()).getImageData(x, y, 1, 1).data;
		return [r!, g!, b!, a!];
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
			if (/^ps[db]$/.test(this.extension)) return await this.#loadPsd();
			const data = await readImage(this.path);
			this.bytes = data.byteLength;
			this.fileHash = `${fnv1a(new Uint8Array(data))}-${data.byteLength}`;
			// Photos can arrive as another kind of picture than the file is (see `readImage`).
			const start = new Uint8Array(data, 0, Math.min(2, data.byteLength));
			const arrived = start[0] === 0x89 ? 'image/png' : start[0] === 0xff && start[1] === 0xd8 ? 'image/jpeg' : undefined;
			const blob = new Blob([data], { type: arrived ?? MIME[this.extension] ?? 'image/png' });
			const url = URL.createObjectURL(blob);
			let flat: HTMLCanvasElement;
			try {
				const image = new Image();
				image.src = url;
				await image.decode().catch((error) => {
					throw /^(heic|heif|hif|jxl)$/.test(this.extension) ? new Error('This browser cannot show this kind of photo. The desktop app can.') : error;
				});
				// SVGs without a size report 0; give them a sensible one.
				const w = image.naturalWidth || 512;
				const h = image.naturalHeight || 512;
				flat = canvasOf(w, h);
				context(flat).drawImage(image, 0, 0, w, h);
				this.width = w;
				this.height = h;
			} finally {
				URL.revokeObjectURL(url);
			}
			this.transparent = ALPHA.has(this.extension);
			const layered = this.extension === 'png' ? await this.#readLayers(new Uint8Array(data)) : undefined;
			if (layered) {
				this.layers = layered.layers;
				this.activeId = layered.layers.some((l) => l.id === layered.active) ? layered.active : layered.layers.at(-1)!.id;
				this.transparent = layered.transparent;
			} else {
				this.layers = [{ id: 1, name: 'Image', visible: true, opacity: 1, canvas: flat }];
				this.activeId = 1;
			}
			this.#nextId = Math.max(...this.layers.map((l) => l.id)) + 1;
			this.#layersAtSave = this.layers.map((l) => l.id);
			this.#transparentAtSave = this.transparent;
			this.loaded = true;
			this.#changed();
		} catch (error) {
			this.error = error instanceof Error ? error.message : nativeErrorMessage(error);
		}
	}

	async #loadPsd(): Promise<void> {
		const { readPsd } = await import('./psd');
		const data = await readBytes(this.path);
		const psd = readPsd(new Uint8Array(data));
		this.bytes = data.byteLength;
		this.fileHash = `${fnv1a(new Uint8Array(data))}-${data.byteLength}`;
		this.width = psd.width;
		this.height = psd.height;
		this.transparent = true;
		this.simplified = psd.simplified;
		const put = (pixels: Uint8ClampedArray, w: number, h: number, x: number, y: number) => {
			const canvas = canvasOf(psd.width, psd.height);
			context(canvas).putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, w, h), x, y);
			return canvas;
		};
		this.layers = psd.merged
			? [{ id: 1, name: 'Image', visible: true, opacity: 1, canvas: put(psd.merged, psd.width, psd.height, 0, 0) }]
			: psd.layers.map((l, i) => ({ id: i + 1, name: [...l.path, l.name].join(' / '), visible: l.visible, opacity: l.opacity, canvas: put(l.data, l.width, l.height, l.x, l.y) }));
		this.activeId = this.layers.findLast((l) => l.visible)?.id ?? this.layers.at(-1)!.id;
		this.#nextId = this.layers.length + 1;
		this.#layersAtSave = this.layers.map((l) => l.id);
		this.#transparentAtSave = true;
		this.loaded = true;
		this.#changed();
	}

	/** The layers kept in a layered PNG, when they still match the image. */
	async #readLayers(png: Uint8Array): Promise<{ layers: Layer[]; active: number; transparent: boolean } | undefined> {
		const found = extractLayers(png);
		if (!found || found.info.width !== this.width || found.info.height !== this.height) return undefined;
		try {
			const layers: Layer[] = [];
			for (const [i, record] of found.info.layers.entries()) {
				const bitmap = await createImageBitmap(new Blob([found.layers[i]! as BlobPart], { type: 'image/png' }));
				if (bitmap.width !== this.width || bitmap.height !== this.height) {
					bitmap.close();
					return undefined;
				}
				const canvas = canvasOf(this.width, this.height);
				context(canvas).drawImage(bitmap, 0, 0);
				bitmap.close();
				layers.push({ ...record, canvas });
			}
			return { layers, active: found.info.active, transparent: found.info.transparent };
		} catch {
			return undefined;
		}
	}

	/** Pixels of the active layer. */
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
	 * Records a change of the pixels in `rect` of the active layer, which a
	 * tool already drew; `before` is that area as it was.
	 */
	record(label: string, rect: Rect, before: ImageData): void {
		const after = this.imageData(rect);
		const size = { w: this.width, h: this.height };
		this.#push({ label, from: size, to: size, rect, layer: this.activeId, before, after, bytes: before.data.byteLength + after.data.byteLength });
		this.#changed();
	}

	/** Redraws every layer at a new size as one step; `draw` paints a layer's old pixels into its new canvas. */
	#transformAll(label: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, bottom: boolean) => void): void {
		this.#settle();
		const before = this.#state('all');
		this.layers = this.layers.map((l, i) => {
			const canvas = canvasOf(w, h);
			draw(context(canvas), l.canvas, i === 0);
			return { ...l, canvas };
		});
		this.width = w;
		this.height = h;
		this.selection = undefined;
		this.#pushStack(label, before, this.#state('all'));
	}

	#apply(entry: HistoryEntry, direction: 'undo' | 'redo'): void {
		if (entry.stack) this.#applyState(entry.stack[direction === 'undo' ? 0 : 1]);
		const data = direction === 'undo' ? entry.before : entry.after;
		const layer = this.#layer(entry.layer);
		if (data && layer) context(layer.canvas).putImageData(data, entry.rect.x, entry.rect.y);
		if (entry.transparent) this.transparent = entry.transparent[direction === 'undo' ? 0 : 1];
	}

	undo(): void {
		if (this.adjusting) return this.finishAdjust(false);
		if (this.floating) return this.cancelFloating();
		if (this.index === 0) return;
		this.index--;
		this.#apply(this.#entries[this.index]!, 'undo');
		this.selection = undefined;
		this.#changed();
	}

	redo(): void {
		this.#settle();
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

	/** Notes the image as it is now; what it returns marks that as saved, also after further edits. */
	savePoint(): () => void {
		this.#settle();
		const step = this.#entries[this.index - 1];
		const { transparent } = this;
		const layers = this.layers.map((l) => l.id);
		return () => {
			this.savedIndex = step ? this.#entries.indexOf(step) + 1 || -1 : 0;
			this.#transparentAtSave = transparent;
			this.#layersAtSave = layers;
			this.#changed(false);
		};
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
	 * Resizes the image (every layer): `scale` stretches the pixels (smooth
	 * or nearest neighbour); otherwise only the canvas changes and the image
	 * keeps its pixels at `anchor`.
	 */
	resize(width: number, height: number, options: { scale: boolean; smooth: boolean; anchor: string }): void {
		const w = Math.max(1, Math.min(16384, Math.round(width)));
		const h = Math.max(1, Math.min(16384, Math.round(height)));
		const { x, y } = anchorOffset({ w: this.width, h: this.height }, { w, h }, options.anchor);
		this.#transformAll(options.scale ? 'Resize Image' : 'Resize Canvas', w, h, (ctx, source, bottom) => {
			if (options.scale) {
				ctx.imageSmoothingEnabled = options.smooth;
				ctx.imageSmoothingQuality = 'high';
				ctx.drawImage(source, 0, 0, w, h);
				return;
			}
			if (!this.transparent && bottom) {
				ctx.fillStyle = '#ffffff';
				ctx.fillRect(0, 0, w, h);
			}
			ctx.drawImage(source, x, y);
		});
	}

	rotate(quarterTurns: number): void {
		const turns = ((quarterTurns % 4) + 4) % 4;
		if (!turns) return;
		const swap = turns % 2 === 1;
		const [w, h] = swap ? [this.height, this.width] : [this.width, this.height];
		const [ow, oh] = [this.width, this.height];
		this.#transformAll(turns === 1 ? 'Rotate Right' : turns === 3 ? 'Rotate Left' : 'Rotate 180°', w, h, (ctx, source) => {
			ctx.translate(w / 2, h / 2);
			ctx.rotate((turns * Math.PI) / 2);
			ctx.drawImage(source, -ow / 2, -oh / 2);
		});
	}

	flip(axis: 'horizontal' | 'vertical'): void {
		const { width: w, height: h } = this;
		this.#transformAll(axis === 'horizontal' ? 'Flip Horizontally' : 'Flip Vertically', w, h, (ctx, source) => {
			ctx.translate(axis === 'horizontal' ? w : 0, axis === 'vertical' ? h : 0);
			ctx.scale(axis === 'horizontal' ? -1 : 1, axis === 'vertical' ? -1 : 1);
			ctx.drawImage(source, 0, 0);
		});
	}

	crop(rect: Rect): void {
		const r = clampRect(rect, this.width, this.height);
		if (!r) return;
		this.#transformAll('Crop', r.w, r.h, (ctx, source) => ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h));
	}

	/** The selection inside the image, or all of it. */
	#area(): Selection {
		return (this.selection && clampSelection(this.selection, this.width, this.height)) ?? { x: 0, y: 0, w: this.width, h: this.height };
	}

	/** Ends what is only a preview or a floating piece, before another change. */
	#settle(): void {
		this.finishAdjust(true);
		if (this.floating) this.commitFloating();
	}

	startAdjust(): void {
		this.#settle();
		const rect = this.#area();
		this.adjusting = { layer: this.activeId, rect, before: this.imageData(rect) };
	}

	/** Shows the adjusted pixels without a step in the history. */
	previewAdjust(values: Adjustments): void {
		const now = this.adjusting;
		const layer = now && this.#layer(now.layer);
		if (!now || !layer) return;
		const { before, rect } = now;
		const data = new ImageData(new Uint8ClampedArray(before.data), before.width, before.height);
		adjust(data, values);
		keepOutside(data, before, rect);
		context(layer.canvas).putImageData(data, rect.x, rect.y);
		this.revision++;
	}

	/** Keeps the preview as one step, or puts the pixels back. */
	finishAdjust(keep: boolean): void {
		const now = this.adjusting;
		this.adjusting = undefined;
		const layer = now && this.#layer(now.layer);
		if (!now || !layer) return;
		if (keep && this.activeId === now.layer) return this.record('Adjust', now.rect, now.before);
		context(layer.canvas).putImageData(now.before, now.rect.x, now.rect.y);
		this.revision++;
	}

	/** Applies an effect to the selection, or the whole active layer. */
	effect(id: EffectId, label: string, primary: string, secondary: string): void {
		this.finishAdjust(true);
		const rect = this.#area();
		const before = this.imageData(rect);
		const data = this.imageData(rect);
		applyEffect(data, id, parseHex(primary), parseHex(secondary));
		keepOutside(data, before, rect);
		this.ctx.putImageData(data, rect.x, rect.y);
		this.record(label, rect, before);
	}

	/**
	 * Puts a cut-out of the active layer (the same size) in place: on the
	 * layer itself, or on a new layer above it, keeping the original. Turns on
	 * the transparent canvas so the removed background shows as transparent.
	 */
	applyCutout(data: ImageData, asLayer: boolean): void {
		this.#settle();
		if (!this.transparent) this.setTransparent(true);
		if (asLayer) {
			const name = this.activeLayer?.name;
			this.addLayer();
			if (name) this.renameLayer(this.activeId, `${name} (no background)`);
		}
		const rect = { x: 0, y: 0, w: this.width, h: this.height };
		const before = this.imageData(rect);
		this.ctx.putImageData(data, 0, 0);
		this.record('Remove Background', rect, before);
	}

	/** Clears the selection on the active layer to transparent, or white on the bottom of a white canvas. */
	clearSelection(label = 'Delete'): void {
		this.finishAdjust(true);
		const rect = this.selection && clampSelection(this.selection, this.width, this.height);
		if (!rect) return;
		const before = this.imageData(rect);
		this.#clear(rect);
		this.record(label, rect, before);
	}

	#clear(rect: Selection): void {
		const ctx = this.ctx;
		if (rect.mask) {
			const data = this.imageData(rect);
			if (this.clearsToTransparent) erase(data, rect, rect, false);
			else for (let i = 0; i < rect.mask.length; i++) if (rect.mask[i]) data.data.fill(255, i * 4, i * 4 + 4);
			ctx.putImageData(data, rect.x, rect.y);
		} else if (this.clearsToTransparent) ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
		else {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
		}
	}

	/** Copy of the selected pixels (or the whole layer) of the active layer. */
	copySelection(): HTMLCanvasElement {
		const rect = this.#area();
		const out = canvasOf(rect.w, rect.h);
		context(out).drawImage(this.canvas!, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
		if (rect.mask) {
			const data = this.imageData(rect);
			erase(data, rect, rect, true);
			context(out).putImageData(data, 0, 0);
		}
		return out;
	}

	// Floating selection

	/** Lifts the selected pixels of the active layer so they can be moved. */
	liftSelection(): void {
		this.finishAdjust(true);
		const rect = this.selection && clampSelection(this.selection, this.width, this.height);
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
		this.#settle();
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
		this.selection = { ...this.selection, x: Math.round(x), y: Math.round(y), w: f.canvas.width, h: f.canvas.height };
		this.#changed();
	}

	/** Draws the floating pixels into the active layer as one step. */
	commitFloating(): void {
		const f = this.floating;
		if (!f) return;
		this.floating = undefined;
		this.ctx.drawImage(f.canvas, f.x, f.y);
		// The step covers everything that changed: where the pixels came from and where they went.
		const before = f.base;
		const size = { w: this.width, h: this.height };
		const after = this.imageData();
		this.#push({ label: f.label, from: size, to: size, rect: { x: 0, y: 0, w: size.w, h: size.h }, layer: this.activeId, before, after, bytes: before.data.byteLength + after.data.byteLength });
		this.#changed();
	}

	/** Drops the floating pixels; for lifted pixels that deletes them from the layer. */
	deleteFloating(): void {
		const f = this.floating;
		if (!f) return;
		this.floating = undefined;
		this.selection = undefined;
		const before = f.base;
		const after = this.imageData();
		const size = { w: this.width, h: this.height };
		this.#push({ label: 'Delete', from: size, to: size, rect: { x: 0, y: 0, w: size.w, h: size.h }, layer: this.activeId, before, after, bytes: before.data.byteLength + after.data.byteLength });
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

	/** The merged image as PNG bytes, flattened onto white without a transparent canvas. */
	async encodePng(): Promise<Uint8Array> {
		this.#settle();
		const out = canvasOf(this.width, this.height);
		const ctx = context(out);
		if (!this.transparent) {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, out.width, out.height);
		}
		ctx.drawImage(this.merged(), 0, 0);
		return pngOf(out);
	}

	/**
	 * The file to write: a layered PNG when the format keeps layers (or
	 * `keepLayers`) and the image has them, else the merged image as PNG.
	 */
	async encodeFile(keepLayers = this.keepsLayers): Promise<Uint8Array> {
		const png = await this.encodePng();
		if (!keepLayers || !this.layered) return png;
		const layers = await Promise.all(this.layers.map((l) => pngOf(l.canvas)));
		return embedLayers(
			png,
			{ width: this.width, height: this.height, active: this.activeId, transparent: this.transparent, layers: this.layers.map(({ id, name, visible, opacity }) => ({ id, name, visible, opacity })) },
			layers
		);
	}

	/** The image's colour palette (see `extractPalette`), cached per revision and size. */
	palette(size: number): Palette {
		if (!this.layers.length) return { colors: [], distinct: 0, merged: false, sampled: false };
		if (this.#colors?.revision !== this.revision || this.#colors.size !== size) {
			const merged = this.merged();
			this.#colors = { revision: this.revision, size, result: extractPalette(context(merged).getImageData(0, 0, merged.width, merged.height), size) };
		}
		return this.#colors.result;
	}

	// Keeping the history between tabs and sessions

	/** Detaches the history for the next model of this file (the tab closes). */
	snapshot(): HistorySnapshot | undefined {
		if (!this.#entries.length || this.savedIndex < 0) return undefined;
		// Closing discards unsaved edits; they can be redone after reopening.
		return { fileHash: this.fileHash, entries: this.#entries, index: this.savedIndex, savedIndex: this.savedIndex, transparentAtSave: this.#transparentAtSave, layersAtSave: this.#layersAtSave };
	}

	/** Adopts a history of this file, when the file is still as it was saved. */
	adopt(snapshot: HistorySnapshot, current = snapshot.index): boolean {
		if (!this.loaded || snapshot.fileHash !== this.fileHash || snapshot.savedIndex < 0) return false;
		const saved = snapshot.entries[snapshot.savedIndex - 1];
		const size = saved ? saved.to : snapshot.entries[0]?.from;
		if (size && (size.w !== this.width || size.h !== this.height)) return false;
		// The steps name layers by id: the file must hold the layers it was saved with.
		if (snapshot.layersAtSave.join() !== this.layers.map((l) => l.id).join()) return false;
		this.#entries = snapshot.entries;
		this.index = this.savedIndex = snapshot.savedIndex;
		this.transparent = this.#transparentAtSave = snapshot.transparentAtSave;
		this.#layersAtSave = snapshot.layersAtSave;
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
			e.encoded ??= {
				before: e.before && (await encodePatch(e.before)),
				after: e.after && (await encodePatch(e.after)),
				stack: e.stack && [await Promise.all(e.stack[0].layers.map((l) => l.data && encodePatch(l.data))), await Promise.all(e.stack[1].layers.map((l) => l.data && encodePatch(l.data)))]
			};
			const size = (e.encoded.before?.byteLength ?? 0) + (e.encoded.after?.byteLength ?? 0) + (e.encoded.stack?.flat().reduce((n, b) => n + (b?.byteLength ?? 0), 0) ?? 0);
			if (size > budget && first <= this.savedIndex) break;
			budget -= size;
			first--;
		}
		const storeStack = (state: StackState, encoded: (Uint8Array | undefined)[] | undefined): StoredStack => ({
			size: state.size,
			active: state.active,
			layers: state.layers.map((l, i) => ({ id: l.id, name: l.name, visible: l.visible, opacity: l.opacity, data: add(encoded?.[i]) }))
		});
		const entries = this.#entries.slice(first).map((e) => ({
			label: e.label,
			from: e.from,
			to: e.to,
			rect: e.rect,
			layer: e.layer,
			transparent: e.transparent,
			before: add(e.encoded?.before),
			after: add(e.encoded?.after),
			stack: e.stack && ([storeStack(e.stack[0], e.encoded?.stack?.[0]), storeStack(e.stack[1], e.encoded?.stack?.[1])] as [StoredStack, StoredStack])
		}));
		const header: StoredHeader = {
			v: 2,
			fileHash: this.fileHash,
			index: this.index - first,
			savedIndex: this.savedIndex - first,
			transparentAtSave: this.#transparentAtSave,
			layersAtSave: this.#layersAtSave,
			entries
		};
		return packHistory(header, chunks);
	}

	/** Restores a stored history (after a restart), including unsaved edits. */
	async restore(bytes: Uint8Array): Promise<boolean> {
		const unpacked = unpackHistory<StoredHeader>(bytes);
		if (!unpacked || (unpacked.header.v !== 1 && unpacked.header.v !== 2) || unpacked.header.fileHash !== this.fileHash) return false;
		const { header, chunks } = unpacked;
		const decode = async (i: number) => (i >= 0 ? await decodePatch(chunks[i]!) : undefined);
		const readStack = async (s: StoredStack): Promise<StackState> => ({
			size: s.size,
			active: s.active,
			layers: await Promise.all(s.layers.map(async (l) => ({ id: l.id, name: l.name, visible: l.visible, opacity: l.opacity, data: await decode(l.data) })))
		});
		const first = this.layers[0];
		const entries: HistoryEntry[] = [];
		for (const e of header.entries) {
			const before = await decode(e.before);
			const after = await decode(e.after);
			let stack = e.stack && ([await readStack(e.stack[0]), await readStack(e.stack[1])] as [StackState, StackState]);
			let layer = e.layer;
			// Histories from before layers changed the size by replacing the one image.
			if (!stack && (e.from.w !== e.to.w || e.from.h !== e.to.h)) {
				const one = (size: Size, data: ImageData | undefined): StackState => ({ size, active: 1, layers: [{ id: 1, name: first?.name ?? 'Image', visible: true, opacity: 1, data }] });
				stack = [one(e.from, before), one(e.to, after)];
				layer = undefined;
			}
			const sized = !e.stack && stack;
			entries.push({
				label: e.label,
				from: e.from,
				to: e.to,
				rect: e.rect,
				layer,
				transparent: e.transparent,
				before: sized ? undefined : before,
				after: sized ? undefined : after,
				stack,
				bytes: (before?.data.byteLength ?? 0) + (after?.data.byteLength ?? 0) + (stack ? stateBytes(stack[0]) + stateBytes(stack[1]) : 0)
			});
		}
		return this.adopt(
			{ fileHash: header.fileHash, entries, index: header.savedIndex, savedIndex: header.savedIndex, transparentAtSave: header.transparentAtSave, layersAtSave: header.layersAtSave ?? [1] },
			header.index
		);
	}

	dispose(): void {
		this.#listeners.clear();
	}
}
