<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { editorsFor } from '#lib/app/editor-resolver.ts';
	import { clipboardFilePaths, planReceive } from '#lib/app/external-files.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { paintState, type ToolId } from '../paint-state.svelte';
	import type { ImageModel } from './image-model.svelte';
	import { PAINT_TOOLS, Painter, type Point } from './painter';
	import { combine, invert, isSelected, outline, polygonSelection, selectionFrom, type SelectMode, type Selection } from './selection';
	import { clampRect, cssColor, fillMask, hardenAlpha, keepAspect, rectBetween, toHex, type Rect } from './raster';
	import ToolStrip from './ToolStrip.svelte';
	import OptionsBar from './OptionsBar.svelte';
	import AdjustPanel from './AdjustPanel.svelte';
	import { magicSelect } from './magic';
	import BackgroundRemoval from './background/BackgroundRemoval.svelte';

	/**
	 * Image editor in the spirit of Paint 3D: brushes, fill, shapes, text,
	 * selections with copy and paste, effects, resizing and an undo history
	 * that survives closing the tab. The pixels live in the model's canvas;
	 * this view draws it with zoom and pan, plus the stroke in progress, a
	 * pixel grid and the selection.
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as ImageModel);
	const paint = $derived(paintState.current!);
	const settings = $derived(paint.settings);

	let host = $state<HTMLDivElement>();
	let view = $state<HTMLCanvasElement>();
	let root = $state<HTMLDivElement>();
	let zoom = $state(1);
	let panX = $state(0);
	let panY = $state(0);
	let fitted = $state(true);
	let pointer = $state<Point | undefined>(undefined);
	let spaceDown = $state(false);
	let previousTool: ToolId | undefined;

	const MIN_ZOOM = 0.02;
	const MAX_ZOOM = 96;

	const painter = $derived(new Painter(model, () => schedule()));

	// Text being typed with the Text tool: a box in image coordinates whose
	// width wraps the lines. The box grows downwards to fit the text.
	let text = $state<{ x: number; y: number; w: number; h: number; value: string } | undefined>(undefined);
	let textArea = $state<HTMLTextAreaElement>();

	type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
	const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
	/** Where each handle sits on a box, as fractions of its width and height. */
	const HANDLE_AT: Record<Handle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
	const HANDLE_CURSOR: Record<Handle, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

	function size() {
		return { w: host?.clientWidth ?? 1, h: host?.clientHeight ?? 1 };
	}

	function origin() {
		const { w, h } = size();
		return { x: Math.round(w / 2 + panX - (model.width * zoom) / 2), y: Math.round(h / 2 + panY - (model.height * zoom) / 2) };
	}

	function toImage(clientX: number, clientY: number): Point {
		const rect = host!.getBoundingClientRect();
		const o = origin();
		return { x: (clientX - rect.left - o.x) / zoom, y: (clientY - rect.top - o.y) / zoom };
	}

	function fitZoom(): number {
		const { w, h } = size();
		const fit = Math.min((w - 48) / (model.width || 1), (h - 48) / (model.height || 1));
		// Small pixel art scales up by whole steps so its pixels stay square.
		return fit > 1 ? Math.max(1, Math.floor(fit)) : fit;
	}

	function fit() {
		zoom = Math.max(MIN_ZOOM, fitZoom());
		panX = panY = 0;
		fitted = true;
		schedule();
	}

	function setZoom(next: number, around?: { x: number; y: number }) {
		next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
		if (around) {
			const { w, h } = size();
			const cx = around.x - w / 2 - panX;
			const cy = around.y - h / 2 - panY;
			panX -= cx * (next / zoom - 1);
			panY -= cy * (next / zoom - 1);
		}
		zoom = next;
		fitted = false;
		schedule();
	}

	function stepZoom(direction: 1 | -1) {
		const steps = [0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96];
		const next = direction > 0 ? steps.find((s) => s > zoom + 1e-6) : [...steps].reverse().find((s) => s < zoom - 1e-6);
		setZoom(next ?? zoom);
	}

	// Drawing

	let frame = 0;
	let checker: CanvasPattern | null = null;
	let scratch: HTMLCanvasElement | undefined;

	function schedule() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			draw();
		});
	}

	function checkerPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
		if (checker) return checker;
		const tile = document.createElement('canvas');
		tile.width = tile.height = 16;
		const t = tile.getContext('2d')!;
		t.fillStyle = '#ffffff';
		t.fillRect(0, 0, 16, 16);
		t.fillStyle = '#d9d9d9';
		t.fillRect(0, 0, 8, 8);
		t.fillRect(8, 8, 8, 8);
		checker = ctx.createPattern(tile, 'repeat');
		return checker;
	}

	function draw() {
		if (!view || !host) return;
		const dpr = window.devicePixelRatio || 1;
		const { w, h } = size();
		if (view.width !== Math.round(w * dpr) || view.height !== Math.round(h * dpr)) {
			view.width = Math.round(w * dpr);
			view.height = Math.round(h * dpr);
		}
		const ctx = view.getContext('2d')!;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		if (!model.layers.length || !model.loaded) return;
		const o = origin();
		const W = model.width * zoom;
		const H = model.height * zoom;

		// Background: a checkerboard for transparency, or white.
		ctx.fillStyle = model.transparent ? (checkerPattern(ctx) ?? '#fff') : '#ffffff';
		ctx.fillRect(o.x, o.y, W, H);

		// The visible layers, bottom first; the active one with the stroke in progress and floating pixels.
		ctx.save();
		ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * o.x, dpr * o.y);
		ctx.imageSmoothingEnabled = zoom < 1;
		const active = model.activeLayer;
		for (const layer of model.layers) {
			if (!layer.visible || layer.opacity <= 0) continue;
			const working = layer === active && ((painter.active && painter.layer) || model.floating);
			if (!working) {
				ctx.globalAlpha = layer.opacity;
				ctx.drawImage(layer.canvas, 0, 0);
				continue;
			}
			// The active layer with what is being drawn, merged first so the layer's opacity applies to it all.
			const source = layer.canvas;
			scratch ??= document.createElement('canvas');
			if (scratch.width !== source.width || scratch.height !== source.height) {
				scratch.width = source.width;
				scratch.height = source.height;
			}
			const s = scratch.getContext('2d')!;
			s.globalCompositeOperation = 'copy';
			s.drawImage(source, 0, 0);
			if (painter.active && painter.layer) {
				s.globalCompositeOperation = painter.erasing ? 'destination-out' : 'source-over';
				s.globalAlpha = painter.opacity;
				s.drawImage(painter.layer, 0, 0);
				s.globalAlpha = 1;
			}
			s.globalCompositeOperation = 'source-over';
			const floating = model.floating;
			if (floating) s.drawImage(floating.canvas, floating.x, floating.y);
			ctx.globalAlpha = layer.opacity;
			ctx.drawImage(scratch, 0, 0);
		}
		ctx.globalAlpha = 1;
		// Floating pixels stay visible while their layer is hidden.
		if (model.floating && active && (!active.visible || active.opacity <= 0)) ctx.drawImage(model.floating.canvas, model.floating.x, model.floating.y);
		ctx.restore();

		// Pixel grid, once pixels are large enough to see.
		if (settings.showGrid && zoom >= 6) {
			const x0 = Math.max(0, Math.floor(-o.x / zoom));
			const x1 = Math.min(model.width, Math.ceil((w - o.x) / zoom));
			const y0 = Math.max(0, Math.floor(-o.y / zoom));
			const y1 = Math.min(model.height, Math.ceil((h - o.y) / zoom));
			const crisp = (v: number) => (Math.round(v * dpr) + 0.5) / dpr;
			ctx.beginPath();
			for (let x = x0; x <= x1; x++) {
				const sx = crisp(o.x + x * zoom);
				ctx.moveTo(sx, o.y + y0 * zoom);
				ctx.lineTo(sx, o.y + y1 * zoom);
			}
			for (let y = y0; y <= y1; y++) {
				const sy = crisp(o.y + y * zoom);
				ctx.moveTo(o.x + x0 * zoom, sy);
				ctx.lineTo(o.x + x1 * zoom, sy);
			}
			ctx.lineWidth = 1 / dpr;
			ctx.strokeStyle = 'rgba(128, 128, 128, 0.45)';
			ctx.stroke();
		}

		// Image edge.
		ctx.lineWidth = 1 / dpr;
		ctx.strokeStyle = 'rgba(128, 128, 128, 0.6)';
		ctx.strokeRect(o.x - 0.5 / dpr, o.y - 0.5 / dpr, W + 1 / dpr, H + 1 / dpr);

		// Resize handles on the image edges, and the new size while dragging one.
		if (resizeDrag) {
			const r = resizeDrag.rect;
			const x = o.x + r.x * zoom;
			const y = o.y + r.y * zoom;
			if (resizeDrag.scale) {
				ctx.save();
				ctx.globalAlpha = 0.6;
				ctx.imageSmoothingEnabled = true;
				ctx.drawImage(model.merged(), x, y, r.w * zoom, r.h * zoom);
				ctx.restore();
			}
			ctx.save();
			ctx.lineWidth = 1;
			ctx.setLineDash([5, 4]);
			ctx.strokeStyle = '#ffffff';
			ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(r.w * zoom) - 1, Math.round(r.h * zoom) - 1);
			ctx.lineDashOffset = 4;
			ctx.strokeStyle = '#000000';
			ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(r.w * zoom) - 1, Math.round(r.h * zoom) - 1);
			ctx.restore();
			const label = `${r.w} × ${r.h}`;
			ctx.font = '12px system-ui, sans-serif';
			const lw = ctx.measureText(label).width + 12;
			const lx = Math.round(x + (r.w * zoom) / 2 - lw / 2);
			const ly = Math.round(y + r.h * zoom + 8);
			ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
			ctx.fillRect(lx, ly, lw, 20);
			ctx.fillStyle = '#ffffff';
			ctx.textBaseline = 'middle';
			ctx.fillText(label, lx + 6, ly + 10);
		} else if (showImageHandles()) {
			ctx.save();
			for (const handle of HANDLES) {
				const [hx, hy] = HANDLE_AT[handle];
				const cx = Math.round(o.x + W * hx);
				const cy = Math.round(o.y + H * hy);
				ctx.beginPath();
				ctx.arc(cx, cy, imageHover === handle ? 5.5 : 4.5, 0, Math.PI * 2);
				ctx.fillStyle = imageHover === handle ? accentColor() : '#ffffff';
				ctx.fill();
				ctx.lineWidth = 1;
				ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
				ctx.stroke();
			}
			ctx.restore();
		}

		// Selection, or the rectangle being dragged.
		const dragged: Selection | undefined = selecting ? rectBetween(selecting.from, selecting.to) : undefined;
		for (const sel of [model.selection, dragged]) {
			if (!sel) continue;
			if (sel.mask) {
				if (edges?.of !== sel) edges = { of: sel, lines: outline(sel) };
				const { lines } = edges;
				ctx.beginPath();
				for (let i = 0; i < lines.length; i += 4) {
					ctx.moveTo(o.x + lines[i]! * zoom, o.y + lines[i + 1]! * zoom);
					ctx.lineTo(o.x + lines[i + 2]! * zoom, o.y + lines[i + 3]! * zoom);
				}
				ctx.lineWidth = 1;
				ctx.strokeStyle = '#ffffff';
				ctx.stroke();
				ctx.setLineDash([4, 4]);
				ctx.strokeStyle = '#000000';
				ctx.stroke();
				ctx.setLineDash([]);
				continue;
			}
			const r = { x: o.x + sel.x * zoom, y: o.y + sel.y * zoom, w: sel.w * zoom, h: sel.h * zoom };
			ctx.lineWidth = 1;
			ctx.strokeStyle = '#ffffff';
			ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
			ctx.setLineDash([4, 4]);
			ctx.strokeStyle = '#000000';
			ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
			ctx.setLineDash([]);
		}

		if (lasso) {
			ctx.beginPath();
			for (const p of lasso) ctx.lineTo(o.x + p.x * zoom, o.y + p.y * zoom);
			ctx.lineWidth = 3;
			ctx.strokeStyle = '#ffffff';
			ctx.stroke();
			ctx.lineWidth = 1;
			ctx.strokeStyle = '#000000';
			ctx.stroke();
		}

		// Crop frame: the rest is dimmed, with thirds and handles.
		const crop = settings.tool === 'crop' && model.editable ? model.cropRect : undefined;
		if (crop) {
			const r = { x: o.x + crop.x * zoom, y: o.y + crop.y * zoom, w: crop.w * zoom, h: crop.h * zoom };
			ctx.save();
			ctx.beginPath();
			ctx.rect(0, 0, w, h);
			ctx.rect(r.x, r.y, r.w, r.h);
			ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
			ctx.fill('evenodd');
			ctx.lineWidth = 1;
			ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
			ctx.beginPath();
			for (const f of [1 / 3, 2 / 3]) {
				ctx.moveTo(Math.round(r.x + r.w * f) + 0.5, r.y);
				ctx.lineTo(Math.round(r.x + r.w * f) + 0.5, r.y + r.h);
				ctx.moveTo(r.x, Math.round(r.y + r.h * f) + 0.5);
				ctx.lineTo(r.x + r.w, Math.round(r.y + r.h * f) + 0.5);
			}
			ctx.stroke();
			ctx.strokeStyle = '#ffffff';
			ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
			ctx.fillStyle = '#ffffff';
			ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
			for (const [hx, hy] of [
				[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]
			]) {
				const cx = Math.round(r.x + r.w * hx!);
				const cy = Math.round(r.y + r.h * hy!);
				ctx.fillRect(cx - 4, cy - 4, 8, 8);
				ctx.strokeRect(cx - 4.5, cy - 4.5, 9, 9);
			}
			ctx.restore();
		}

		// Brush outline under the pointer.
		const tool = settings.tool;
		if (pointer && PAINT_TOOLS.has(tool) && tool !== 'shape' && !spaceDown && model.editable) {
			const s = paint.size * zoom;
			ctx.lineWidth = 1;
			if (tool === 'pencil') {
				const offset = Math.floor((paint.size - 1) / 2);
				const px = o.x + (Math.floor(pointer.x) - offset) * zoom;
				const py = o.y + (Math.floor(pointer.y) - offset) * zoom;
				ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
				ctx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);
				ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
				ctx.strokeRect(px - 0.5, py - 0.5, s + 1, s + 1);
			} else if (s >= 4) {
				for (const [color, extra] of [
					['rgba(0, 0, 0, 0.75)', 0],
					['rgba(255, 255, 255, 0.75)', 1]
				] as const) {
					ctx.strokeStyle = color;
					ctx.beginPath();
					ctx.arc(o.x + pointer.x * zoom, o.y + pointer.y * zoom, s / 2 + extra, 0, Math.PI * 2);
					ctx.stroke();
				}
			}
		}
	}

	// Redraw when the model, the view or the settings change.
	$effect(() => {
		void [model.revision, model.layers, model.activeId, model.width, model.height, model.transparent, model.selection, model.floating, model.cropRect, zoom, panX, panY, settings.showGrid, settings.tool, imageHover];
		untrack(schedule);
	});

	onMount(() => {
		const observer = new ResizeObserver(() => {
			if (fitted) fit();
			schedule();
		});
		observer.observe(host!);
		void model.load().then(() => {
			fit();
			schedule();
		});
		const onPaste = (event: ClipboardEvent) => {
			if (!root?.contains(document.activeElement) || document.activeElement === textArea) return;
			const item = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
			const file = item?.getAsFile();
			if (!file) return;
			event.preventDefault();
			void pasteFileOrPixels(file);
		};
		window.addEventListener('paste', onPaste);
		return () => {
			observer.disconnect();
			window.removeEventListener('paste', onPaste);
			if (frame) cancelAnimationFrame(frame);
			painter.cancel();
		};
	});

	// Editing actions

	function canEdit(): boolean {
		if (model.editable) return true;
		app.notifications.info(model.vector ? 'Vector images are view only' : 'The image is not loaded');
		return false;
	}

	/**
	 * An image file copied in the file manager is compared with this image
	 * (other files open); copied pixels, such as a screenshot, are pasted in.
	 */
	async function pasteFileOrPixels(pixels: Blob) {
		const files = await clipboardFilePaths();
		const resource = editor.document.resource;
		if (!files.length || !resource) return pasteBlob(pixels);
		const plan = planReceive({ files, folders: [], compareWith: resource, isImage: (p) => editorsFor(app, p)[0]?.editor.typeId === 'graphics.image' });
		if (plan.kind === 'compare') return app.run('graphics.compareImages', undefined, [plan.left, plan.right]);
		if (plan.kind === 'open') for (const path of plan.files) await app.run('file.openPath', path);
	}

	async function pasteBlob(blob: Blob) {
		if (!canEdit()) return;
		const bitmap = await createImageBitmap(blob);
		// At the selection, else the top left of what is in view.
		const o = origin();
		const at = model.selection ?? { x: Math.max(0, Math.floor(-o.x / zoom)), y: Math.max(0, Math.floor(-o.y / zoom)) };
		model.paste(bitmap, at.x, at.y);
		bitmap.close();
		paint.update({ tool: 'select' });
		host?.focus();
		schedule();
	}

	async function pasteFromClipboard() {
		try {
			for (const item of await navigator.clipboard.read()) {
				const type = item.types.find((t) => t.startsWith('image/'));
				if (type) return void (await pasteBlob(await item.getType(type)));
			}
			app.notifications.info('No image on the clipboard');
		} catch (error) {
			app.reportError(error, 'Could not paste');
		}
	}

	async function copy(cut = false) {
		if (!model.loaded) return;
		if (model.floating) model.commitFloating();
		const canvas = model.copySelection();
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
		if (!blob) return;
		try {
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
			if (cut && model.selection) model.clearSelection('Cut');
		} catch (error) {
			app.reportError(error, 'Could not copy');
		}
	}

	const textFont = () => `${settings.italic ? 'italic ' : ''}${settings.bold ? 'bold ' : ''}${settings.fontSize}px "${settings.font}", sans-serif`;
	const lineHeight = () => Math.ceil(settings.fontSize * 1.25);

	/** Lines of `value` wrapped to `width` pixels the way the text box shows them: at spaces, or inside words longer than a line. */
	function wrapText(value: string, width: number, measure: CanvasRenderingContext2D): string[] {
		const fits = (s: string) => measure.measureText(s).width <= width;
		const lines: string[] = [];
		for (const paragraph of value.split('\n')) {
			let line = '';
			for (const word of paragraph.split(/(?<= )/)) {
				if (fits(line + word.trimEnd())) {
					line += word;
					continue;
				}
				if (line) lines.push(line.trimEnd());
				line = '';
				let rest = word;
				while (rest && !fits(rest.trimEnd())) {
					let cut = rest.length - 1;
					while (cut > 1 && !fits(rest.slice(0, cut))) cut--;
					lines.push(rest.slice(0, cut));
					rest = rest.slice(cut);
				}
				line = rest;
			}
			lines.push(line.trimEnd());
		}
		return lines;
	}

	function commitText() {
		const t = text;
		text = undefined;
		host?.focus();
		if (!t || !t.value.trim()) return;
		const s = settings;
		const font = textFont();
		const measure = model.ctx;
		measure.font = font;
		const lines = wrapText(t.value, t.w, measure);
		const lh = lineHeight();
		const rect = clampRect({ x: t.x, y: t.y, w: t.w + 4, h: Math.max(t.h, lh * lines.length) + 4 }, model.width, model.height);
		if (!rect) return;
		const layer = document.createElement('canvas');
		layer.width = model.width;
		layer.height = model.height;
		const l = layer.getContext('2d', { willReadFrequently: true })!;
		l.font = font;
		l.textBaseline = 'top';
		l.fillStyle = cssColor(s.primary);
		lines.forEach((line, i) => l.fillText(line, t.x, t.y + i * lh));
		if (!s.antialias) {
			const data = l.getImageData(rect.x, rect.y, rect.w, rect.h);
			hardenAlpha(data);
			l.putImageData(data, rect.x, rect.y);
		}
		const before = model.imageData(rect);
		const ctx = model.ctx;
		ctx.save();
		ctx.globalAlpha = s.opacity;
		ctx.drawImage(layer, 0, 0);
		ctx.restore();
		model.record('Text', rect, before);
	}

	function pickColor(p: Point, secondary: boolean) {
		const x = Math.floor(p.x);
		const y = Math.floor(p.y);
		if (x < 0 || y < 0 || x >= model.width || y >= model.height) return;
		// The colour as shown: all visible layers together.
		const hex = toHex(model.pixelAt(x, y));
		paint.update(secondary ? { secondary: hex } : { primary: hex });
		if (previousTool && previousTool !== 'picker') paint.update({ tool: previousTool });
	}

	// Crop

	type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move';
	let cropDrag: { handle: CropHandle | 'new'; from: Point; start: Rect } | undefined;
	let cropHover = $state<CropHandle | undefined>(undefined);

	const fullRect = (): Rect => ({ x: 0, y: 0, w: model.width, h: model.height });

	// The Crop tool starts from the selection, or the whole image; other tools drop the frame.
	// The previous tool is remembered for the colour picker, also when another panel picks it.
	let lastTool: ToolId = untrack(() => settings.tool);
	$effect(() => {
		const tool = settings.tool;
		untrack(() => {
			if (tool === 'picker' && lastTool !== 'picker') previousTool = lastTool;
			lastTool = tool;
			if (tool === 'crop') {
				if (!model.cropRect && model.editable) {
					if (model.floating) model.commitFloating();
					const { x, y, w, h } = model.selection ?? fullRect();
					model.cropRect = { x, y, w, h };
					model.selection = undefined;
				}
			} else if (model.cropRect) model.cropRect = undefined;
			schedule();
		});
	});

	// A new size (crop, resize, undo) resets the crop frame to the whole image.
	$effect(() => {
		void [model.width, model.height];
		untrack(() => {
			if (settings.tool === 'crop' && model.editable) model.cropRect = fullRect();
			// A fitted view stays fitted when the size changes.
			if (fitted && model.loaded) fit();
		});
	});

	function cropHandleAt(clientX: number, clientY: number): CropHandle | undefined {
		const r = model.cropRect;
		if (!r || !host) return undefined;
		const box = host.getBoundingClientRect();
		const o = origin();
		const x = clientX - box.left;
		const y = clientY - box.top;
		const L = o.x + r.x * zoom;
		const T = o.y + r.y * zoom;
		const R = L + r.w * zoom;
		const B = T + r.h * zoom;
		const near = 7;
		const nx = Math.abs(x - L) <= near ? 'w' : Math.abs(x - R) <= near ? 'e' : '';
		const ny = Math.abs(y - T) <= near ? 'n' : Math.abs(y - B) <= near ? 's' : '';
		if (nx && ny) return (ny + nx) as CropHandle;
		if (nx && y > T && y < B) return nx as CropHandle;
		if (ny && x > L && x < R) return ny as CropHandle;
		if (x > L && x < R && y > T && y < B) return 'move';
		return undefined;
	}

	function dragCrop(p: Point, keepShape: boolean) {
		const d = cropDrag!;
		const W = model.width;
		const H = model.height;
		const s = d.start;
		const px = Math.max(0, Math.min(W, Math.round(p.x)));
		const py = Math.max(0, Math.min(H, Math.round(p.y)));
		if (d.handle === 'move') {
			const x = Math.max(0, Math.min(W - s.w, s.x + Math.round(p.x - d.from.x)));
			const y = Math.max(0, Math.min(H - s.h, s.y + Math.round(p.y - d.from.y)));
			model.cropRect = { x, y, w: s.w, h: s.h };
			return;
		}
		let x0 = s.x;
		let y0 = s.y;
		let x1 = s.x + s.w;
		let y1 = s.y + s.h;
		if (d.handle === 'new') {
			x0 = Math.max(0, Math.min(W, Math.round(d.from.x)));
			y0 = Math.max(0, Math.min(H, Math.round(d.from.y)));
			x1 = px;
			y1 = py;
		} else {
			if (d.handle.includes('w')) x0 = px;
			if (d.handle.includes('e')) x1 = px;
			if (d.handle.includes('n')) y0 = py;
			if (d.handle.includes('s')) y1 = py;
		}
		// The fixed corner is where the drag did not move.
		const left = x1 < x0;
		const up = y1 < y0;
		let w = Math.max(1, Math.abs(x1 - x0));
		let h = Math.max(1, Math.abs(y1 - y0));
		const aspect = model.cropAspect ?? (keepShape ? s.w / s.h : undefined);
		const fx = d.handle === 'new' ? x0 : d.handle.includes('w') ? s.x + s.w : s.x;
		const fy = d.handle === 'new' ? y0 : d.handle.includes('n') ? s.y + s.h : s.y;
		if (aspect) {
			if (d.handle === 'n' || d.handle === 's') w = Math.max(1, Math.round(h * aspect));
			else h = Math.max(1, Math.round(w / aspect));
			// Shrink to stay inside the image.
			const roomX = left ? fx : W - fx;
			const roomY = up ? fy : H - fy;
			const scale = Math.min(1, roomX / w, roomY / h);
			w = Math.max(1, Math.floor(w * scale));
			h = Math.max(1, Math.floor(h * scale));
		}
		let x = d.handle === 'n' || d.handle === 's' ? Math.round(s.x + s.w / 2 - w / 2) : left ? fx - w : fx;
		let y = d.handle === 'e' || d.handle === 'w' ? Math.round(s.y + s.h / 2 - h / 2) : up ? fy - h : fy;
		if (!aspect) {
			x = Math.min(x0, x1);
			y = Math.min(y0, y1);
		}
		x = Math.max(0, Math.min(W - w, x));
		y = Math.max(0, Math.min(H - h, y));
		model.cropRect = { x, y, w: Math.min(w, W), h: Math.min(h, H) };
	}

	function applyCrop() {
		const r = model.cropRect && clampRect(model.cropRect, model.width, model.height);
		if (!r) return;
		if (r.x === 0 && r.y === 0 && r.w === model.width && r.h === model.height) return;
		model.crop(r);
		model.cropRect = fullRect();
		schedule();
	}

	// Pointer input

	let panning: { x: number; y: number; panX: number; panY: number } | undefined;
	let selecting = $state<{ from: Point; to: Point } | undefined>(undefined);
	let moving: { from: Point; x: number; y: number } | undefined;
	/** The outline being drawn with the free-form selection. */
	let lasso: Point[] | undefined;
	let selectMode: SelectMode = 'new';
	/** The edge of the last selection drawn, kept: working it out takes time on large images. */
	let edges: { of: Selection; lines: number[] } | undefined;

	function inside(p: Point, r: Selection | undefined): boolean {
		return !!r && isSelected(r, p.x, p.y);
	}

	// Resizing the image by its edge handles, with the Properties panel's options.
	let resizeDrag = $state<{ handle: Handle; from: Point; scale: boolean; rect: Rect } | undefined>(undefined);
	let imageHover = $state<Handle | undefined>(undefined);

	function accentColor(): string {
		return getComputedStyle(host!).getPropertyValue('--cc-accent').trim() || '#4f8cff';
	}

	function showImageHandles(): boolean {
		return model.editable && model.loaded && settings.tool !== 'crop' && !text && !painter.active && !selecting && !cropDrag;
	}

	/** The handle of the box (in image coordinates) under a point of the view, if any. */
	function handleAt(clientX: number, clientY: number, box: Rect, reach = 7): Handle | undefined {
		const rect = host!.getBoundingClientRect();
		const o = origin();
		const x = clientX - rect.left;
		const y = clientY - rect.top;
		return HANDLES.find((h) => {
			const [hx, hy] = HANDLE_AT[h];
			return Math.abs(x - (o.x + (box.x + box.w * hx) * zoom)) <= reach && Math.abs(y - (o.y + (box.y + box.h * hy) * zoom)) <= reach;
		});
	}

	function dragImageEdge(p: Point, invertLock: boolean) {
		const d = resizeDrag!;
		const W = model.width;
		const H = model.height;
		const dx = Math.round(p.x - d.from.x);
		const dy = Math.round(p.y - d.from.y);
		const clamp = (v: number) => Math.max(1, Math.min(16384, v));
		let w = clamp(d.handle.includes('e') ? W + dx : d.handle.includes('w') ? W - dx : W);
		let h = clamp(d.handle.includes('s') ? H + dy : d.handle.includes('n') ? H - dy : H);
		if (settings.resizeLock !== invertLock) {
			const byWidth = d.handle === 'e' || d.handle === 'w' || (d.handle.length === 2 && Math.abs(w / W - 1) >= Math.abs(h / H - 1));
			({ width: w, height: h } = byWidth ? keepAspect(W, H, 'width', w) : keepAspect(W, H, 'height', h));
		}
		// The opposite edge stays put; an edge handle with a locked ratio grows both sides of the other axis.
		const x = d.handle.includes('w') ? W - w : d.handle.includes('e') ? 0 : Math.round((W - w) / 2);
		const y = d.handle.includes('n') ? H - h : d.handle.includes('s') ? 0 : Math.round((H - h) / 2);
		resizeDrag = { ...d, rect: { x, y, w, h } };
	}

	function finishImageResize() {
		const d = resizeDrag;
		resizeDrag = undefined;
		if (!d || (d.rect.w === model.width && d.rect.h === model.height)) return;
		const v = d.handle.includes('n') ? 'bottom' : d.handle.includes('s') ? 'top' : 'middle';
		const h = d.handle.includes('w') ? 'right' : d.handle.includes('e') ? 'left' : 'center';
		const anchor = v === 'middle' && h === 'center' ? 'center' : `${v}-${h}`;
		if (model.floating) model.commitFloating();
		// Like the Properties panel: small images are usually pixel art, so keep their pixels sharp.
		model.resize(d.rect.w, d.rect.h, { scale: d.scale, smooth: Math.max(model.width, model.height) > 256, anchor });
	}

	// The text box: drawn with the Text tool, resized by its handles, moved by its frame.
	let textDrag: { handle: Handle | 'move' | 'new'; from: Point; start: Rect } | undefined;

	function dragText(p: Point) {
		const d = textDrag!;
		const t = text;
		if (!t) return;
		const s = d.start;
		const minW = Math.max(8, settings.fontSize);
		const minH = lineHeight();
		const dx = Math.round(p.x - d.from.x);
		const dy = Math.round(p.y - d.from.y);
		if (d.handle === 'move') {
			t.x = s.x + dx;
			t.y = s.y + dy;
		} else if (d.handle === 'new') {
			const r = rectBetween(d.from, p);
			Object.assign(t, { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });
		} else {
			let { x, y, w, h } = s;
			if (d.handle.includes('e')) w = Math.max(minW, s.w + dx);
			if (d.handle.includes('w')) {
				w = Math.max(minW, s.w - dx);
				x = s.x + s.w - w;
			}
			if (d.handle.includes('s')) h = Math.max(minH, s.h + dy);
			if (d.handle.includes('n')) {
				h = Math.max(minH, s.h - dy);
				y = s.y + s.h - h;
			}
			Object.assign(t, { x, y, w, h });
		}
	}

	function finishTextDrag() {
		const d = textDrag;
		textDrag = undefined;
		const t = text;
		if (!d || !t) return;
		if (d.handle === 'new') {
			// A click (or a small drag) gives a box wide enough for a few words.
			if (t.w * zoom < 12) t.w = Math.max(Math.round(settings.fontSize * 10), Math.min(model.width - t.x, Math.round(settings.fontSize * 16)));
			t.w = Math.max(t.w, settings.fontSize);
			t.h = Math.max(t.h, lineHeight());
		}
		setTimeout(() => textArea?.focus());
	}

	function onPointerDown(event: PointerEvent) {
		const target = event.target as HTMLElement;
		// Typing, selecting and clicking inside the text box belong to its text field.
		if (target === textArea) return;
		const p = toImage(event.clientX, event.clientY);
		const tool = settings.tool;
		const textHandle = target.closest<HTMLElement>('[data-text-handle]')?.dataset.textHandle as Handle | 'move' | undefined;
		if (textHandle && text && event.button === 0) {
			// Keep the text field focused while the box is moved or resized.
			event.preventDefault();
			host!.setPointerCapture(event.pointerId);
			textDrag = { handle: textHandle, from: p, start: { x: text.x, y: text.y, w: text.w, h: text.h } };
			return;
		}
		host!.focus();
		if (event.button === 0 && showImageHandles() && !spaceDown && tool !== 'pan') {
			const handle = handleAt(event.clientX, event.clientY, fullRect());
			if (handle) {
				host!.setPointerCapture(event.pointerId);
				resizeDrag = { handle, from: p, scale: settings.resizeWithImage, rect: fullRect() };
				schedule();
				return;
			}
		}
		if (event.button === 1 || spaceDown || tool === 'pan' || (!model.editable && event.button === 0)) {
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
			panning = { x: event.clientX, y: event.clientY, panX, panY };
			return;
		}
		if (event.button !== 0 && event.button !== 2) return;
		if (!canEdit()) return;
		const hidden = model.activeLayer && !model.activeLayer.visible ? model.activeLayer : undefined;
		if (hidden && tool !== 'crop' && tool !== 'picker') {
			app.notifications.info(`The layer "${hidden.name}" is hidden. Show it in the Layers panel to draw on it.`);
			return;
		}
		if (model.adjusting) return;
		const secondary = event.button === 2;
		if (text) {
			commitText();
			if (tool === 'text') return;
		}
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		if (tool === 'crop') {
			const start = model.cropRect ?? fullRect();
			const handle = cropHandleAt(event.clientX, event.clientY);
			if (event.detail === 2 && handle === 'move') return applyCrop();
			cropDrag = { handle: handle ?? 'new', from: p, start };
			return;
		}
		if (tool === 'select' || tool === 'lasso' || tool === 'wand' || tool === 'magic') {
			selectMode = event.shiftKey ? 'add' : event.altKey ? 'subtract' : settings.selectMode;
			if (tool !== 'wand' && tool !== 'magic' && selectMode === 'new' && inside(p, model.selection) && event.button === 0) {
				if (!model.floating) model.liftSelection();
				const f = model.floating!;
				moving = { from: p, x: f.x, y: f.y };
			} else {
				if (model.floating) model.commitFloating();
				if (selectMode === 'new') model.selection = undefined;
				if (tool === 'select' || tool === 'magic') selecting = { from: p, to: p };
				else if (tool === 'lasso') lasso = [p];
				else {
					const { mask, bounds } = fillMask(model.imageData(), p.x, p.y, settings.tolerance, settings.contiguous);
					if (bounds) model.selection = combine(model.selection, selectionFrom(mask, model.width, model.height), selectMode, model.width, model.height);
				}
			}
			schedule();
			return;
		}
		if (model.floating) model.commitFloating();
		if (tool === 'picker') return pickColor(p, secondary);
		if (tool === 'text') {
			// Drag to size the box, or click for a default one; the field takes focus on release.
			event.preventDefault();
			text = { x: Math.floor(p.x), y: Math.floor(p.y), w: 1, h: 1, value: '' };
			textDrag = { handle: 'new', from: p, start: { x: text.x, y: text.y, w: 1, h: 1 } };
			return;
		}
		painter.begin(tool, p, secondary, $state.snapshot(settings) as typeof settings, paint.size);
	}

	function onPointerMove(event: PointerEvent) {
		const p = toImage(event.clientX, event.clientY);
		pointer = p;
		if (settings.tool === 'crop' && !cropDrag) cropHover = cropHandleAt(event.clientX, event.clientY);
		if (!resizeDrag && !painter.active) imageHover = showImageHandles() && !spaceDown && settings.tool !== 'pan' ? handleAt(event.clientX, event.clientY, fullRect()) : undefined;
		if (textDrag) {
			dragText(p);
			return;
		}
		if (resizeDrag) {
			dragImageEdge(p, event.shiftKey);
		} else if (panning) {
			panX = panning.panX + event.clientX - panning.x;
			panY = panning.panY + event.clientY - panning.y;
			fitted = false;
		} else if (cropDrag) {
			dragCrop(p, event.shiftKey);
		} else if (selecting) {
			selecting = { ...selecting, to: { x: Math.max(0, Math.min(model.width - 1, p.x)), y: Math.max(0, Math.min(model.height - 1, p.y)) } };
		} else if (lasso) {
			const last = lasso.at(-1)!;
			if (Math.hypot(p.x - last.x, p.y - last.y) * zoom >= 2) lasso.push(p);
		} else if (moving) {
			model.moveFloating(moving.x + Math.round(p.x - moving.from.x), moving.y + Math.round(p.y - moving.from.y));
		} else if (painter.active) {
			painter.move(p, event.shiftKey);
			return;
		}
		schedule();
	}

	let looking = $state(0);
	/** Selects the object in a box, or the one that was clicked. */
	async function magic(r: Rect) {
		const { revision, width, height } = model;
		const mode = selectMode;
		const click = Math.max(r.w, r.h) * zoom < 6;
		looking++;
		try {
			const mask = await magicSelect(model.imageData(), click ? { point: { x: Math.min(width - 1, Math.max(0, r.x)), y: Math.min(height - 1, Math.max(0, r.y)) } } : { box: r });
			if (model.revision !== revision) return;
			model.selection = combine(model.selection, selectionFrom(mask, width, height), mode, width, height);
			schedule();
		} catch (error) {
			app.reportError(error, 'Could not select the object');
		} finally {
			looking--;
		}
	}

	function onPointerUp() {
		if (textDrag) return finishTextDrag();
		if (resizeDrag) finishImageResize();
		panning = undefined;
		cropDrag = undefined;
		moving = undefined;
		if (selecting) {
			const r = rectBetween(selecting.from, selecting.to);
			selecting = undefined;
			if (settings.tool === 'magic') void magic(r);
			else if (r.w > 1 || r.h > 1) model.selection = combine(model.selection, r, selectMode, model.width, model.height);
		}
		if (lasso) {
			const drawn = lasso;
			lasso = undefined;
			model.selection = combine(model.selection, polygonSelection(drawn, model.width, model.height), selectMode, model.width, model.height);
		}
		if (painter.active) painter.end();
		schedule();
	}

	function onWheel(event: WheelEvent) {
		event.preventDefault();
		if (event.altKey && PAINT_TOOLS.has(settings.tool)) {
			paint.setSize(paint.size * (event.deltaY < 0 ? 1.15 : 1 / 1.15) + (event.deltaY < 0 ? 1 : -1));
			schedule();
			return;
		}
		const rect = host!.getBoundingClientRect();
		const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
		setZoom(zoom * factor, { x: event.clientX - rect.left, y: event.clientY - rect.top });
	}

	function setTool(tool: ToolId) {
		if (model.floating && tool !== 'select' && tool !== 'lasso') model.commitFloating();
		if (text) commitText();
		if (tool === 'picker' && settings.tool !== 'picker') previousTool = settings.tool;
		paint.update({ tool });
		host?.focus();
		schedule();
	}

	function onKeyDown(event: KeyboardEvent) {
		if (event.target === textArea) return;
		const mod = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		let handled = true;
		if (model.adjusting && event.key === 'Enter') return model.finishAdjust(true);
		if (model.adjusting && event.key === 'Escape') return model.finishAdjust(false);
		if (mod && key === 'z' && !event.shiftKey) model.undo();
		else if (mod && (key === 'y' || (key === 'z' && event.shiftKey))) model.redo();
		else if (mod && key === 'c') void copy();
		else if (mod && key === 'x') void copy(true);
		else if (mod && key === 'a' && model.editable) {
			if (model.floating) model.commitFloating();
			model.selection = { x: 0, y: 0, w: model.width, h: model.height };
			setTool('select');
		} else if (mod && key === 'i' && event.shiftKey && model.editable) {
			if (model.floating) model.commitFloating();
			model.selection = invert(model.selection, model.width, model.height);
		} else if (mod) handled = false;
		else if (settings.tool === 'crop' && event.key === 'Enter') applyCrop();
		else if (settings.tool === 'crop' && event.key === 'Escape') model.cropRect = fullRect();
		else if (event.key === 'Escape') {
			if (resizeDrag) resizeDrag = undefined;
			else if (lasso) lasso = undefined;
			else if (painter.active) painter.cancel();
			else if (model.floating) model.cancelFloating();
			else model.selection = undefined;
		} else if (event.key === 'Enter' && model.floating) model.commitFloating();
		else if ((event.key === 'Delete' || event.key === 'Backspace') && model.selection && model.editable) {
			if (model.floating) model.deleteFloating();
			else model.clearSelection();
		} else if (event.key.startsWith('Arrow') && model.selection && model.editable) {
			const step = event.shiftKey ? 10 : 1;
			if (!model.floating) model.liftSelection();
			const f = model.floating!;
			const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
			const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
			model.moveFloating(f.x + dx, f.y + dy);
		} else if (event.key === ' ') spaceDown = true;
		else {
			const tools: Record<string, ToolId> = { s: 'select', l: 'lasso', w: 'wand', q: 'magic', c: 'crop', p: 'pencil', b: 'brush', e: 'eraser', g: 'fill', i: 'picker', u: 'shape', t: 'text', h: 'pan', a: 'spray', m: 'marker' };
			const zooms: Record<string, () => void> = { '+': () => stepZoom(1), '=': () => stepZoom(1), '-': () => stepZoom(-1), '0': fit, '1': () => setZoom(1) };
			if (tools[key] && model.editable) setTool(tools[key]);
			else if (zooms[event.key]) zooms[event.key]!();
			else if (key === 'x') paint.swapColors();
			else if (event.key === '[') paint.setSize(paint.size - Math.max(1, paint.size * 0.1));
			else if (event.key === ']') paint.setSize(paint.size + Math.max(1, paint.size * 0.1));
			else handled = false;
		}
		if (handled) {
			event.preventDefault();
			schedule();
		}
	}

	const cursor = $derived(
		resizeDrag
			? HANDLE_CURSOR[resizeDrag.handle]
			: imageHover && !spaceDown
				? HANDLE_CURSOR[imageHover]
				: spaceDown || settings.tool === 'pan' || !model.editable
			? 'grab'
			: settings.tool === 'crop'
				? cropHover === 'move'
					? 'move'
					: cropHover === 'n' || cropHover === 's'
						? 'ns-resize'
						: cropHover === 'e' || cropHover === 'w'
							? 'ew-resize'
							: cropHover === 'nw' || cropHover === 'se'
								? 'nwse-resize'
								: cropHover === 'ne' || cropHover === 'sw'
									? 'nesw-resize'
									: 'crosshair'
			: settings.tool === 'select' || settings.tool === 'lasso'
				? pointer && inside(pointer, model.selection)
					? 'move'
					: 'crosshair'
				: settings.tool === 'text'
					? 'text'
					: PAINT_TOOLS.has(settings.tool) && paint.size * zoom >= 4 && settings.tool !== 'shape'
						? 'none'
						: 'crosshair'
	);

	const boxStyle = $derived.by(() => {
		if (!text) return '';
		void [zoom, panX, panY, model.width, model.height];
		const o = origin();
		return [`left:${o.x + text.x * zoom}px`, `top:${o.y + text.y * zoom}px`, `width:${text.w * zoom}px`, `min-height:${text.h * zoom}px`].join(';');
	});

	const textStyle = $derived.by(() => {
		if (!text) return '';
		return [
			`font:${settings.italic ? 'italic ' : ''}${settings.bold ? 'bold ' : ''}${settings.fontSize * zoom}px "${settings.font}", sans-serif`,
			`color:${cssColor(settings.primary)}`,
			`opacity:${settings.opacity}`,
			`line-height:${lineHeight() * zoom}px`
		].join(';');
	});
</script>

<div class="image-editor" bind:this={root}>
	<OptionsBar
		{model}
		{zoom}
		{fitted}
		onzoom={stepZoom}
		onfit={fit}
		onactual={() => setZoom(1)}
		oncopy={() => copy()}
		oncut={() => copy(true)}
		onpaste={pasteFromClipboard}
		onchanged={schedule}
		onapplycrop={applyCrop}
	/>
	<div class="body">
		{#if model.editable}
			<ToolStrip tool={settings.tool} onselect={setTool} />
		{/if}
		<!-- The canvas takes pointer and wheel input; keys work while it has focus. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			class="canvas"
			bind:this={host}
			style:cursor
			role="application"
			aria-label={`${editor.document.title}: image editor`}
			tabindex="0"
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerUp}
			onpointercancel={onPointerUp}
			onpointerleave={() => {
				pointer = undefined;
				schedule();
			}}
			onwheel={onWheel}
			onscroll={(e) => {
				// A text box near the edge makes the browser scroll its caret into view; the view pans by zoom and pan only.
				e.currentTarget.scrollTop = 0;
				e.currentTarget.scrollLeft = 0;
			}}
			onkeydown={onKeyDown}
			onkeyup={(e) => {
				if (e.key === ' ') spaceDown = false;
			}}
			oncontextmenu={(e) => e.preventDefault()}
			ondblclick={() => {
				if (!model.editable || settings.tool === 'pan') {
					if (fitted) setZoom(1);
					else fit();
				}
			}}
		>
			<canvas bind:this={view}></canvas>
			{#if text}
				<div class="text-box" style={boxStyle} data-text-handle="move" title="Drag the frame to move the text">
					<textarea
						bind:this={textArea}
						class="text-input"
						style={textStyle}
						bind:value={text.value}
						spellcheck="false"
						placeholder="Type here"
						aria-label="Text"
						onkeydown={(e) => {
							if (e.key === 'Escape') {
								text = undefined;
								host?.focus();
							} else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commitText();
							else return;
							e.preventDefault();
						}}
					></textarea>
					{#each HANDLES as handle (handle)}
						<span class="text-handle" data-text-handle={handle} style:left="{HANDLE_AT[handle][0] * 100}%" style:top="{HANDLE_AT[handle][1] * 100}%" style:cursor={HANDLE_CURSOR[handle]}></span>
					{/each}
				</div>
			{/if}
			{#if model.error}
				<p class="message">Cannot show "{editor.document.title}": {model.error}</p>
			{:else if !model.loaded}
				<p class="message">Loading…</p>
			{:else if looking}
				<p class="looking" role="status">Looking for the object…</p>
			{/if}
		</div>
		{#if model.adjusting}<AdjustPanel {model} onclose={() => (schedule(), host?.focus())} />{/if}
	</div>
	<div class="footer">
		<span class="path" title={model.path}>{model.path}</span>
		<span>
			{#if pointer && pointer.x >= 0 && pointer.y >= 0 && pointer.x < model.width && pointer.y < model.height}{Math.floor(pointer.x)}, {Math.floor(pointer.y)} ·
			{/if}{#if model.selection}selection {model.selection.w} × {model.selection.h} ·
			{/if}{#if model.layers.length > 1}layer "{model.activeLayer?.name}" ·
			{/if}{model.width} × {model.height} px · {model.extension.toUpperCase()}{model.vector ? ' (view only)' : ''}{editor.document.dirty ? ' · edited' : ''}
		</span>
	</div>
	{#if model.removingBackground && model.loaded}
		<BackgroundRemoval
			{model}
			onclose={() => {
				model.removingBackground = false;
				schedule();
				host?.focus();
			}}
		/>
	{/if}
</div>

<style>
	.image-editor {
		position: relative;
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	.body {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
		container-type: size;
	}
	.canvas {
		position: relative;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		outline: none;
		background: color-mix(in srgb, var(--cc-bg-editor) 88%, black);
		touch-action: none;
	}
	.canvas canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
	}
	/* The frame around the text is a grip for moving it; the handles resize it. */
	.text-box {
		position: absolute;
		box-sizing: content-box;
		display: flex;
		margin: -6px 0 0 -6px;
		padding: 5px;
		border: 1px dashed var(--cc-accent);
		cursor: move;
	}
	.text-input {
		flex: 1;
		box-sizing: border-box;
		width: 100%;
		min-height: 100%;
		padding: 0;
		margin: 0;
		border: none;
		background: transparent;
		resize: none;
		overflow: hidden;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		outline: none;
		cursor: text;
		field-sizing: content;
	}
	.text-input::placeholder {
		color: color-mix(in srgb, currentColor 45%, transparent);
	}
	.text-handle {
		position: absolute;
		width: 9px;
		height: 9px;
		margin: -5px 0 0 -5px;
		border-radius: 50%;
		background: #ffffff;
		border: 1px solid var(--cc-accent);
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
	}
	.text-handle:hover {
		background: var(--cc-accent);
	}
	.message {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		color: var(--cc-fg-muted);
	}
	.looking {
		position: absolute;
		top: 10px;
		left: 50%;
		margin: 0;
		padding: 4px 12px;
		border-radius: 99px;
		background: var(--cc-bg-elevated);
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.3);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-xs);
		transform: translateX(-50%);
	}
	.footer {
		display: flex;
		justify-content: space-between;
		gap: var(--cc-space-4);
		padding: var(--cc-space-1) var(--cc-space-5);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		border-top: var(--cc-border-width) solid var(--cc-border);
		font-variant-numeric: tabular-nums;
	}
	.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
