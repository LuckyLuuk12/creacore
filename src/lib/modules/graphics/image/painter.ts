import type { PaintSettings, ShapeKind, ToolId } from '../paint-state.svelte';
import type { ImageModel } from './image-model.svelte';
import { clampSelection, erase, isSelected } from './selection';
import { clampRect, cssColor, fillMask, hardenAlpha, linePoints, paintMask, parseHex, unionRect, type Rect } from './raster';

export interface Point {
	x: number;
	y: number;
}

/** Tools that paint through the stroke layer. */
export const PAINT_TOOLS = new Set<ToolId>(['pencil', 'brush', 'soft', 'spray', 'marker', 'eraser', 'shape']);

const LABELS: Partial<Record<ToolId, string>> = {
	pencil: 'Pencil',
	brush: 'Brush',
	soft: 'Soft Brush',
	spray: 'Spray',
	marker: 'Marker',
	eraser: 'Erase',
	fill: 'Fill',
	shape: 'Shape'
};

/**
 * Draws a stroke or shape into a layer the size of the image, which views
 * show on top of it while the pointer is down; `end` composites the layer
 * into the image at the chosen opacity and records one undo step. Erasing
 * removes pixels (or paints white without a transparent canvas).
 */
export class Painter {
	/** Layer with the current stroke, drawn at full strength. */
	layer: HTMLCanvasElement | undefined;
	erasing = false;
	opacity = 1;
	active = false;

	#ctx: CanvasRenderingContext2D | undefined;
	#tool: ToolId = 'pencil';
	#settings!: PaintSettings;
	#color = '#000000';
	#fill = '#ffffff';
	#start: Point = { x: 0, y: 0 };
	#last: Point = { x: 0, y: 0 };
	#dirty: Rect | undefined;
	#size = 1;
	#sprayTimer: ReturnType<typeof setInterval> | undefined;

	constructor(
		private readonly model: ImageModel,
		private readonly redraw: () => void
	) {}

	#prepare(): CanvasRenderingContext2D {
		const { width, height } = this.model;
		if (!this.layer || this.layer.width !== width || this.layer.height !== height) {
			this.layer = document.createElement('canvas');
			this.layer.width = width;
			this.layer.height = height;
			this.#ctx = this.layer.getContext('2d', { willReadFrequently: true })!;
		}
		this.#ctx!.clearRect(0, 0, width, height);
		return this.#ctx!;
	}

	#mark(x: number, y: number, radius: number): void {
		const pad = Math.ceil(radius) + 2;
		this.#dirty = unionRect(this.#dirty, { x: Math.floor(x) - pad, y: Math.floor(y) - pad, w: pad * 2 + 1, h: pad * 2 + 1 });
	}

	/** Starts a stroke with the primary colour (left button) or the secondary one. */
	begin(tool: ToolId, point: Point, secondary: boolean, settings: PaintSettings, size: number): void {
		this.#tool = tool;
		this.#settings = settings;
		this.#size = size;
		this.#color = secondary ? settings.secondary : settings.primary;
		this.#fill = secondary ? settings.primary : settings.secondary;
		this.opacity = settings.opacity;
		this.erasing = tool === 'eraser' && this.model.clearsToTransparent;
		if (tool === 'eraser' && !this.model.clearsToTransparent) this.#color = '#ffffff';
		this.#start = this.#last = point;
		this.#dirty = undefined;
		const ctx = this.#prepare();
		ctx.fillStyle = ctx.strokeStyle = cssColor(this.erasing ? '#000000' : this.#color);
		this.active = true;

		if (tool === 'fill') {
			this.#bucket(point);
			this.end(false);
			return;
		}
		if (tool === 'spray') this.#sprayTimer = setInterval(() => this.#spray(this.#last), 30);
		if (tool !== 'shape') this.#segment(point, point);
		this.redraw();
	}

	move(point: Point, constrain: boolean): void {
		if (!this.active) return;
		if (this.#tool === 'shape') {
			this.#prepare();
			this.#dirty = undefined;
			this.#shape(this.#start, constrain ? this.#constrain(point) : point);
		} else {
			this.#segment(this.#last, point);
		}
		this.#last = point;
		this.redraw();
	}

	#constrain(p: Point): Point {
		const dx = p.x - this.#start.x;
		const dy = p.y - this.#start.y;
		if (this.#settings.shape === 'line' || this.#settings.shape === 'arrow') {
			// Snap to 45° steps.
			const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
			const length = Math.hypot(dx, dy);
			return { x: this.#start.x + Math.cos(angle) * length, y: this.#start.y + Math.sin(angle) * length };
		}
		const side = Math.max(Math.abs(dx), Math.abs(dy));
		return { x: this.#start.x + Math.sign(dx || 1) * side, y: this.#start.y + Math.sign(dy || 1) * side };
	}

	#segment(a: Point, b: Point): void {
		const ctx = this.#ctx!;
		const size = this.#size;
		switch (this.#tool) {
			case 'pencil': {
				// Hard square pixels, centred on the pointer.
				const offset = Math.floor((size - 1) / 2);
				for (const [x, y] of linePoints(a.x, a.y, b.x, b.y)) {
					ctx.fillRect(x - offset, y - offset, size, size);
					this.#mark(x, y, size);
				}
				break;
			}
			case 'brush':
			case 'eraser': {
				ctx.lineCap = ctx.lineJoin = 'round';
				ctx.lineWidth = size;
				ctx.beginPath();
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(b.x + (a.x === b.x && a.y === b.y ? 0.01 : 0), b.y);
				ctx.stroke();
				this.#mark(a.x, a.y, size);
				this.#mark(b.x, b.y, size);
				break;
			}
			case 'soft': {
				const [r, g, bl, alpha] = parseHex(this.erasing ? '#000000' : this.#color);
				const radius = size / 2;
				const step = Math.max(1, size * 0.15);
				const distance = Math.hypot(b.x - a.x, b.y - a.y);
				const count = Math.max(1, Math.ceil(distance / step));
				for (let i = a === b ? 0 : 1; i <= count; i++) {
					const x = a.x + ((b.x - a.x) * i) / count;
					const y = a.y + ((b.y - a.y) * i) / count;
					const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
					const a0 = (alpha / 255) * 0.35;
					gradient.addColorStop(0, `rgba(${r},${g},${bl},${a0})`);
					gradient.addColorStop(Math.min(0.99, this.#settings.hardness), `rgba(${r},${g},${bl},${a0})`);
					gradient.addColorStop(1, `rgba(${r},${g},${bl},0)`);
					ctx.fillStyle = gradient;
					ctx.fillRect(x - radius, y - radius, size, size);
					this.#mark(x, y, radius);
				}
				break;
			}
			case 'marker': {
				// A chisel tip at 45°.
				const points = linePoints(a.x, a.y, b.x, b.y);
				ctx.save();
				for (const [x, y] of points) {
					ctx.setTransform(1, 0, 0, 1, x, y);
					ctx.rotate(-Math.PI / 4);
					ctx.fillRect(-size / 2, -size / 6, size, size / 3);
					this.#mark(x, y, size);
				}
				ctx.restore();
				break;
			}
			case 'spray':
				this.#spray(b);
				break;
		}
	}

	#spray(at: Point): void {
		const ctx = this.#ctx!;
		const radius = this.#size / 2;
		const dots = Math.max(4, Math.round(radius * 1.2));
		for (let i = 0; i < dots; i++) {
			const angle = Math.random() * Math.PI * 2;
			const distance = Math.sqrt(Math.random()) * radius;
			ctx.fillRect(Math.floor(at.x + Math.cos(angle) * distance), Math.floor(at.y + Math.sin(angle) * distance), 1, 1);
		}
		this.#mark(at.x, at.y, radius);
		this.redraw();
	}

	#bucket(point: Point): void {
		const model = this.model;
		const source = model.imageData();
		const { mask, bounds } = fillMask(source, point.x, point.y, this.#settings.tolerance, this.#settings.contiguous);
		if (!bounds) return;
		const chosen = model.selection;
		if (chosen) for (let i = 0; i < mask.length; i++) if (mask[i] && !isSelected(chosen, i % model.width, Math.floor(i / model.width))) mask[i] = 0;
		const layer = this.#ctx!.getImageData(0, 0, model.width, model.height);
		paintMask(layer, mask, parseHex(this.#color));
		this.#ctx!.putImageData(layer, 0, 0);
		this.#dirty = bounds;
		// Filling replaces the colour rather than painting over it.
		const before = model.imageData(bounds);
		const data = model.imageData(bounds);
		for (let y = 0; y < bounds.h; y++)
			for (let x = 0; x < bounds.w; x++) if (mask[(bounds.y + y) * model.width + bounds.x + x]) data.data.fill(0, (y * bounds.w + x) * 4, (y * bounds.w + x) * 4 + 4);
		model.ctx.putImageData(data, bounds.x, bounds.y);
		this.#pendingBefore = before;
	}

	#pendingBefore: ImageData | undefined;

	#shape(a: Point, b: Point): void {
		const ctx = this.#ctx!;
		const s = this.#settings;
		const width = this.#size;
		const x = Math.min(a.x, b.x);
		const y = Math.min(a.y, b.y);
		const w = Math.abs(b.x - a.x);
		const h = Math.abs(b.y - a.y);
		ctx.lineWidth = width;
		ctx.lineJoin = 'miter';
		ctx.lineCap = 'round';
		ctx.strokeStyle = cssColor(this.#color);
		ctx.fillStyle = cssColor(this.#fill);
		ctx.beginPath();
		const kind: ShapeKind = s.shape;
		const poly = (points: [number, number][]) => {
			points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
			ctx.closePath();
		};
		switch (kind) {
			case 'line':
			case 'arrow': {
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(b.x, b.y);
				if (kind === 'arrow') {
					const angle = Math.atan2(b.y - a.y, b.x - a.x);
					const head = Math.max(8, width * 4);
					ctx.moveTo(b.x, b.y);
					ctx.lineTo(b.x - head * Math.cos(angle - Math.PI / 7), b.y - head * Math.sin(angle - Math.PI / 7));
					ctx.moveTo(b.x, b.y);
					ctx.lineTo(b.x - head * Math.cos(angle + Math.PI / 7), b.y - head * Math.sin(angle + Math.PI / 7));
				}
				ctx.stroke();
				this.#mark(a.x, a.y, width + 16);
				this.#mark(b.x, b.y, width * 4 + 16);
				this.#dirty = unionRect(this.#dirty, { x: x - width, y: y - width, w: w + width * 2, h: h + width * 2 });
				return;
			}
			case 'rectangle':
				ctx.rect(x, y, w, h);
				break;
			case 'rounded':
				ctx.roundRect(x, y, w, h, Math.min(w, h) * 0.2);
				break;
			case 'ellipse':
				ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
				break;
			case 'triangle':
				poly([
					[x + w / 2, y],
					[x + w, y + h],
					[x, y + h]
				]);
				break;
			case 'diamond':
				poly([
					[x + w / 2, y],
					[x + w, y + h / 2],
					[x + w / 2, y + h],
					[x, y + h / 2]
				]);
				break;
			case 'hexagon':
				poly(Array.from({ length: 6 }, (_, i) => [x + w / 2 + (w / 2) * Math.cos((Math.PI / 3) * i), y + h / 2 + (h / 2) * Math.sin((Math.PI / 3) * i)] as [number, number]));
				break;
			case 'star':
				poly(
					Array.from({ length: 10 }, (_, i) => {
						const r = i % 2 ? 0.45 : 1;
						const angle = -Math.PI / 2 + (Math.PI / 5) * i;
						return [x + w / 2 + (w / 2) * r * Math.cos(angle), y + h / 2 + (h / 2) * r * Math.sin(angle)] as [number, number];
					})
				);
				break;
		}
		if (s.shapeFill) ctx.fill();
		if (s.shapeStroke || !s.shapeFill) ctx.stroke();
		this.#dirty = { x: Math.floor(x - width), y: Math.floor(y - width), w: Math.ceil(w + width * 2) + 2, h: Math.ceil(h + width * 2) + 2 };
	}

	/** Composites the layer into the image and records the step. */
	end(redraw = true): void {
		if (!this.active) return;
		this.active = false;
		if (this.#sprayTimer) clearInterval(this.#sprayTimer);
		this.#sprayTimer = undefined;
		const model = this.model;
		const selection = model.selection && clampSelection(model.selection, model.width, model.height);
		let rect = this.#dirty && clampRect(this.#dirty, model.width, model.height);
		// Painting stays inside the selection; a fill already chose its pixels.
		if (rect && selection && !this.#pendingBefore) rect = clampRect({ x: Math.max(rect.x, selection.x), y: Math.max(rect.y, selection.y), w: Math.min(rect.x + rect.w, selection.x + selection.w) - Math.max(rect.x, selection.x), h: Math.min(rect.y + rect.h, selection.y + selection.h) - Math.max(rect.y, selection.y) }, model.width, model.height);
		if (!rect || !this.layer) {
			if (this.#pendingBefore) this.#pendingBefore = undefined;
			if (redraw) this.redraw();
			return;
		}
		const ctx = model.ctx;
		const pending = this.#pendingBefore;
		this.#pendingBefore = undefined;
		const before = pending ?? model.imageData(rect);
		if (selection?.mask && !pending) {
			const data = this.#ctx!.getImageData(rect.x, rect.y, rect.w, rect.h);
			erase(data, rect, selection, true);
			this.#ctx!.putImageData(data, rect.x, rect.y);
		}
		if (!this.#settings.antialias && this.#tool !== 'pencil' && this.#tool !== 'spray' && this.#tool !== 'fill') {
			const layerCtx = this.#ctx!;
			const data = layerCtx.getImageData(rect.x, rect.y, rect.w, rect.h);
			hardenAlpha(data);
			layerCtx.putImageData(data, rect.x, rect.y);
		}
		ctx.save();
		ctx.globalAlpha = this.#tool === 'fill' ? 1 : this.opacity;
		ctx.globalCompositeOperation = this.erasing ? 'destination-out' : 'source-over';
		ctx.drawImage(this.layer, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
		ctx.restore();
		this.#ctx!.clearRect(0, 0, this.layer.width, this.layer.height);
		// A stroke that changed nothing (outside the image, same colour) is not a step.
		if (!sameData(before.data, model.imageData(rect).data)) model.record(LABELS[this.#tool] ?? 'Paint', rect, before);
		if (redraw) this.redraw();
	}

	cancel(): void {
		if (this.#sprayTimer) clearInterval(this.#sprayTimer);
		this.#sprayTimer = undefined;
		this.active = false;
		if (this.layer) this.#ctx!.clearRect(0, 0, this.layer.width, this.layer.height);
		this.redraw();
	}
}

function sameData(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
	if (a.length !== b.length) return false;
	const x = new Uint32Array(a.buffer, a.byteOffset, a.length >> 2);
	const y = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2);
	for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
	return true;
}
