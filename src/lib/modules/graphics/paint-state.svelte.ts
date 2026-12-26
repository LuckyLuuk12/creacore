import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import type { StateStorage } from '#lib/core/persistence/state-storage.ts';
import { MAX_PALETTE, uniqueName, type SavedPalette } from './palettes';

export type ToolId = 'select' | 'lasso' | 'wand' | 'magic' | 'crop' | 'pencil' | 'brush' | 'soft' | 'spray' | 'marker' | 'eraser' | 'fill' | 'picker' | 'shape' | 'text' | 'pan';
export type ShapeKind = 'line' | 'arrow' | 'rectangle' | 'rounded' | 'ellipse' | 'triangle' | 'diamond' | 'star' | 'hexagon';

export interface PaintSettings {
	tool: ToolId;
	primary: string;
	secondary: string;
	/** Size in pixels per tool group. */
	sizes: Record<string, number>;
	opacity: number;
	/** 0 to 1, for the soft brush. */
	hardness: number;
	/** 0 to 255, for the fill bucket. */
	tolerance: number;
	/** What a new selection does with the one there is. Shift and Alt choose for one selection. */
	selectMode: 'new' | 'add' | 'subtract';
	contiguous: boolean;
	antialias: boolean;
	shape: ShapeKind;
	shapeStroke: boolean;
	shapeFill: boolean;
	font: string;
	fontSize: number;
	bold: boolean;
	italic: boolean;
	showGrid: boolean;
	favorites: string[];
	custom: string[];
	/** Saved palettes, also offered by the colour fields of other editors. */
	palettes: SavedPalette[];
	palette: string;
	/** Collapsed sections of the colours panel. */
	collapsed: string[];
	/** How many colours "In this image" extracts. */
	paletteSize: number;
	/** Resizing (Properties panel and the handles on the image edges) keeps the aspect ratio. */
	resizeLock: boolean;
	/** Resizing stretches the pixels; off changes only the canvas. */
	resizeWithImage: boolean;
}

/** A palette in the spirit of classic paint programs: greys, then hues light to dark. */
export const DEFAULT_COLORS = [
	'#000000', '#404040', '#7f7f7f', '#bfbfbf', '#ffffff', '#00000000',
	'#880015', '#ed1c24', '#ff7f27', '#fff200', '#22b14c', '#00a2e8',
	'#3f48cc', '#a349a4', '#b97a57', '#ffaec9', '#ffc90e', '#efe4b0',
	'#b5e61d', '#99d9ea', '#7092be', '#c8bfe7', '#5b3a1e', '#1e5b3a'
];

const DEFAULTS: PaintSettings = {
	tool: 'pencil',
	primary: '#000000',
	secondary: '#ffffff',
	sizes: { pencil: 1, brush: 8, soft: 24, spray: 24, marker: 12, eraser: 12, shape: 2 },
	opacity: 1,
	hardness: 0.5,
	tolerance: 16,
	selectMode: 'new',
	contiguous: true,
	antialias: true,
	shape: 'rectangle',
	shapeStroke: true,
	shapeFill: false,
	font: 'Segoe UI',
	fontSize: 24,
	bold: false,
	italic: false,
	showGrid: true,
	favorites: [],
	custom: [],
	palettes: [],
	palette: '',
	collapsed: [],
	paletteSize: 16,
	resizeLock: true,
	resizeWithImage: true
};

/**
 * Tool and colour choices of the image editor, shared by every image and
 * the Colours panel, and kept between sessions (`paint` state document).
 */
export class PaintState {
	settings = $state<PaintSettings>(structuredClone(DEFAULTS));
	#doc: PersistedDocument<PaintSettings>;

	constructor(storage: StateStorage, onError: (error: unknown) => void) {
		this.#doc = new PersistedDocument<PaintSettings>(storage, { key: 'paint', version: 1, defaults: () => structuredClone(DEFAULTS), onError: (e) => onError(e) });
	}

	async load(): Promise<void> {
		await this.#doc.load();
		this.settings = { ...structuredClone(DEFAULTS), ...this.#doc.value, sizes: { ...DEFAULTS.sizes, ...this.#doc.value.sizes } };
		this.#share();
	}

	/** Changes settings and stores them. */
	update(change: Partial<PaintSettings>): void {
		Object.assign(this.settings, change);
		const snapshot = $state.snapshot(this.settings) as PaintSettings;
		this.#doc.set(snapshot);
		if (change.palettes || change.palette !== undefined) this.#share();
	}

	get size(): number {
		const group = this.settings.tool === 'shape' ? 'shape' : this.settings.tool;
		return this.settings.sizes[group] ?? 8;
	}

	setSize(value: number): void {
		const group = this.settings.tool;
		this.update({ sizes: { ...this.settings.sizes, [group]: Math.max(1, Math.min(256, Math.round(value))) } });
	}

	get palette(): SavedPalette | undefined {
		return this.settings.palettes.find((p) => p.name === this.settings.palette) ?? this.settings.palettes[0];
	}

	addPalette(palette: SavedPalette): void {
		const name = uniqueName(palette.name, this.settings.palettes.map((p) => p.name));
		this.update({ palettes: [...this.settings.palettes, { name, colors: palette.colors.slice(0, MAX_PALETTE) }], palette: name });
	}

	setPalette(name: string, colors: string[] | undefined): void {
		this.update({ palettes: this.settings.palettes.flatMap((p) => (p.name !== name ? [p] : colors ? [{ name, colors: [...new Set(colors)].slice(0, MAX_PALETTE) }] : [])) });
	}

	/** Colour fields with `list="cc-palette"` show the chosen palette in the colour window of the system. */
	#share(): void {
		if (typeof document === 'undefined') return;
		let list = document.getElementById('cc-palette');
		if (!list) {
			list = document.createElement('datalist');
			list.id = 'cc-palette';
			document.body.append(list);
		}
		list.replaceChildren(...(this.palette?.colors ?? []).map((c) => new Option('', c.slice(0, 7))));
	}

	swapColors(): void {
		this.update({ primary: this.settings.secondary, secondary: this.settings.primary });
	}

	addTo(list: 'favorites' | 'custom', color: string): void {
		const current = this.settings[list].filter((c) => c.toLowerCase() !== color.toLowerCase());
		this.update({ [list]: [color, ...current].slice(0, 64) });
	}

	removeFrom(list: 'favorites' | 'custom', color: string): void {
		this.update({ [list]: this.settings[list].filter((c) => c.toLowerCase() !== color.toLowerCase()) });
	}

	toggleSection(id: string): void {
		const collapsed = this.settings.collapsed.includes(id) ? this.settings.collapsed.filter((c) => c !== id) : [...this.settings.collapsed, id];
		this.update({ collapsed });
	}

	flush(): Promise<void> {
		return this.#doc.flush();
	}
}

/** The shared instance, created by the graphics module. */
export const paintState: { current: PaintState | undefined } = $state({ current: undefined });
