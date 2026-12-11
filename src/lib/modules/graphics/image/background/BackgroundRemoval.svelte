<script lang="ts" module>
	import type { BrushMode } from './mask';

	/** Brush choices, kept while the app runs. */
	const brushState = $state({ mode: 'magic-erase' as BrushMode, size: 40, hardness: 0.6, tolerance: 40, backdrop: 'checker' as 'checker' | 'white' | 'black', ghost: false });
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import Eraser from '@lucide/svelte/icons/eraser';
	import Paintbrush from '@lucide/svelte/icons/paintbrush';
	import Wand from '@lucide/svelte/icons/wand';
	import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
	import Undo from '@lucide/svelte/icons/undo-2';
	import Redo from '@lucide/svelte/icons/redo-2';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Ghost from '@lucide/svelte/icons/ghost';
	import Eye from '@lucide/svelte/icons/eye';
	import { getApp } from '#lib/app/app-context.ts';
	import { pickSavePath } from '#lib/app/native.ts';
	import { freePath, writeBytes } from '#lib/app/native-project.ts';
	import { basename, dirname, join, stem } from '#lib/core/paths/paths.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { ImageModel } from '../image-model.svelte';
	import { cutout, stroke, union, type Brush, type Dirty } from './mask';
	import { segment } from './segment';

	/**
	 * Remove Background: the model finds the subject, then this view shows
	 * the cut-out in place of the canvas. Four brushes fix the result (plain
	 * and magic erase and restore); the result can be exported as a new PNG,
	 * applied to the layer or added as a new layer.
	 */
	interface Props {
		model: ImageModel;
		onclose: () => void;
	}
	let { model, onclose }: Props = $props();
	const app = getApp();

	const BRUSHES: { mode: BrushMode; label: string; key: string; icon: typeof Eraser; hint: string }[] = [
		{ mode: 'erase', label: 'Erase', key: 'E', icon: Eraser, hint: 'Removes everything under the brush' },
		{ mode: 'restore', label: 'Restore', key: 'R', icon: Paintbrush, hint: 'Brings back everything under the brush' },
		{ mode: 'magic-erase', label: 'Magic Erase', key: 'Shift+E', icon: Wand, hint: 'Removes only colours like the one under the brush centre' },
		{ mode: 'magic-restore', label: 'Magic Restore', key: 'Shift+R', icon: WandSparkles, hint: 'Brings back only colours like the one under the brush centre' }
	];

	let phase = $state<'working' | 'editing' | 'error'>('working');
	let status = $state('Preparing…');
	let fraction = $state<number | undefined>(undefined);
	let errorText = $state('');
	let busy = $state(false);

	let host = $state<HTMLDivElement>();
	let view = $state<HTMLCanvasElement>();
	let zoom = $state(1);
	let panX = $state(0);
	let panY = $state(0);
	let pointer = $state<{ x: number; y: number } | undefined>(undefined);
	let showOriginal = $state(false);
	let spaceDown = $state(false);

	let source: ImageData | undefined;
	let sourceCanvas: HTMLCanvasElement | undefined;
	let result: HTMLCanvasElement | undefined;
	let mask: Uint8Array | undefined;
	/** The model's mask, for Reset. */
	let initial: Uint8Array | undefined;
	let undoStack = $state.raw<Uint8Array[]>([]);
	let redoStack = $state.raw<Uint8Array[]>([]);
	const MAX_UNDO = 30;

	// The picture as it was when the view opened; the editor waits underneath.
	const { width, height, layerName } = untrack(() => ({
		width: model.width,
		height: model.height,
		layerName: model.layers.length > 1 ? model.activeLayer?.name : undefined
	}));

	function canvasOf(w: number, h: number) {
		const c = document.createElement('canvas');
		c.width = w;
		c.height = h;
		return c;
	}

	onMount(() => {
		source = model.imageData();
		sourceCanvas = canvasOf(width, height);
		sourceCanvas.getContext('2d')!.putImageData(source, 0, 0);
		const files = new Map<string, { loaded: number; total: number }>();
		segment(source, (p) => {
			if (p.stage === 'running') {
				status = 'Finding the subject…';
				fraction = undefined;
				return;
			}
			files.set(p.file, { loaded: p.loaded, total: p.total });
			const loaded = [...files.values()].reduce((n, f) => n + f.loaded, 0);
			const total = [...files.values()].reduce((n, f) => n + f.total, 0);
			status = `Downloading the model (first time only): ${(loaded / 1e6).toFixed(0)} of ${(total / 1e6).toFixed(0)} MB`;
			fraction = total ? loaded / total : undefined;
		})
			.then((m) => {
				mask = m;
				initial = m.slice();
				result = canvasOf(width, height);
				refresh();
				phase = 'editing';
				requestAnimationFrame(fit);
				host?.focus();
			})
			.catch((error: unknown) => {
				errorText = error instanceof Error ? error.message : String(error);
				phase = 'error';
			});
	});

	function refresh(rect?: Dirty) {
		if (!source || !mask || !result) return;
		const r = rect ?? { x: 0, y: 0, w: width, h: height };
		result.getContext('2d')!.putImageData(cutout(source, mask, r), r.x, r.y);
		schedule();
	}

	// View

	let frame = 0;
	let checker: CanvasPattern | null = null;

	function schedule() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			draw();
		});
	}

	function size() {
		return { w: host?.clientWidth ?? 1, h: host?.clientHeight ?? 1 };
	}

	function origin() {
		const { w, h } = size();
		return { x: Math.round(w / 2 + panX - (width * zoom) / 2), y: Math.round(h / 2 + panY - (height * zoom) / 2) };
	}

	function toImage(clientX: number, clientY: number) {
		const rect = host!.getBoundingClientRect();
		const o = origin();
		return { x: (clientX - rect.left - o.x) / zoom, y: (clientY - rect.top - o.y) / zoom };
	}

	function fit() {
		const { w, h } = size();
		zoom = Math.max(0.02, Math.min((w - 48) / width, (h - 48) / height, 8));
		panX = panY = 0;
		schedule();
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
		if (!result || !sourceCanvas) return;
		const o = origin();
		const dw = width * zoom;
		const dh = height * zoom;
		if (brushState.backdrop === 'checker') {
			if (!checker) {
				const tile = canvasOf(16, 16);
				const t = tile.getContext('2d')!;
				t.fillStyle = '#ffffff';
				t.fillRect(0, 0, 16, 16);
				t.fillStyle = '#d9d9d9';
				t.fillRect(0, 0, 8, 8);
				t.fillRect(8, 8, 8, 8);
				checker = ctx.createPattern(tile, 'repeat');
			}
			ctx.fillStyle = checker ?? '#ffffff';
		} else ctx.fillStyle = brushState.backdrop === 'white' ? '#ffffff' : '#000000';
		ctx.fillRect(o.x, o.y, dw, dh);
		ctx.imageSmoothingEnabled = zoom < 2;
		if (showOriginal) {
			ctx.drawImage(sourceCanvas, o.x, o.y, dw, dh);
		} else {
			if (brushState.ghost) {
				ctx.globalAlpha = 0.3;
				ctx.drawImage(sourceCanvas, o.x, o.y, dw, dh);
				ctx.globalAlpha = 1;
			}
			ctx.drawImage(result, o.x, o.y, dw, dh);
		}
		if (pointer && phase === 'editing' && !spaceDown) {
			const r = (brushState.size / 2) * zoom;
			ctx.beginPath();
			ctx.arc(o.x + pointer.x * zoom, o.y + pointer.y * zoom, r, 0, Math.PI * 2);
			ctx.lineWidth = 1;
			ctx.strokeStyle = 'rgba(0,0,0,0.7)';
			ctx.stroke();
			ctx.beginPath();
			ctx.arc(o.x + pointer.x * zoom, o.y + pointer.y * zoom, Math.max(1, r - 1), 0, Math.PI * 2);
			ctx.strokeStyle = 'rgba(255,255,255,0.9)';
			ctx.stroke();
			if (brushState.mode.startsWith('magic')) {
				ctx.fillStyle = 'rgba(255,255,255,0.9)';
				ctx.fillRect(o.x + pointer.x * zoom - 1, o.y + pointer.y * zoom - 1, 2, 2);
			}
		}
	}

	$effect(() => {
		void brushState.backdrop;
		void brushState.ghost;
		void showOriginal;
		void brushState.size;
		schedule();
	});

	$effect(() => {
		if (!host) return;
		const observer = new ResizeObserver(() => schedule());
		observer.observe(host);
		return () => observer.disconnect();
	});

	// Painting

	let drag = $state.raw<{ kind: 'paint' | 'pan'; last: { x: number; y: number }; brush?: Brush; dirty?: Dirty } | undefined>(undefined);

	function currentBrush(alt: boolean): Brush {
		let mode = brushState.mode;
		// Alt swaps erasing and restoring for a moment.
		if (alt) mode = ({ erase: 'restore', restore: 'erase', 'magic-erase': 'magic-restore', 'magic-restore': 'magic-erase' } as const)[mode];
		return { mode, radius: brushState.size / 2, hardness: brushState.hardness, tolerance: brushState.tolerance };
	}

	function onPointerDown(event: PointerEvent) {
		if (phase !== 'editing' || !mask || !source) return;
		host?.focus();
		host?.setPointerCapture(event.pointerId);
		if (event.button === 1 || spaceDown) {
			drag = { kind: 'pan', last: { x: event.clientX, y: event.clientY } };
			return;
		}
		if (event.button !== 0) return;
		undoStack = [...undoStack.slice(-(MAX_UNDO - 1)), mask.slice()];
		redoStack = [];
		const at = toImage(event.clientX, event.clientY);
		const brush = currentBrush(event.altKey);
		const dirty = stroke(mask, source, brush, at, at);
		drag = { kind: 'paint', last: at, brush, dirty };
		refresh(dirty);
	}

	function onPointerMove(event: PointerEvent) {
		pointer = toImage(event.clientX, event.clientY);
		if (drag?.kind === 'pan') {
			panX += event.clientX - drag.last.x;
			panY += event.clientY - drag.last.y;
			drag.last = { x: event.clientX, y: event.clientY };
		} else if (drag?.kind === 'paint' && mask && source) {
			const dirty = stroke(mask, source, drag.brush!, drag.last, pointer);
			drag.last = pointer;
			refresh(dirty);
			drag.dirty = union(drag.dirty, dirty);
		}
		schedule();
	}

	function onPointerUp() {
		drag = undefined;
	}

	function onWheel(event: WheelEvent) {
		event.preventDefault();
		if (event.ctrlKey || event.metaKey || !event.shiftKey) {
			const rect = host!.getBoundingClientRect();
			const around = { x: event.clientX - rect.left, y: event.clientY - rect.top };
			const next = Math.min(64, Math.max(0.02, zoom * Math.exp(-event.deltaY * 0.0015)));
			const { w, h } = size();
			panX -= (around.x - w / 2 - panX) * (next / zoom - 1);
			panY -= (around.y - h / 2 - panY) * (next / zoom - 1);
			zoom = next;
		} else {
			panX -= event.deltaX;
			panY -= event.deltaY;
		}
		schedule();
	}

	function undo() {
		if (!mask || !undoStack.length) return;
		redoStack = [...redoStack, mask.slice()];
		mask = undoStack.at(-1)!;
		undoStack = undoStack.slice(0, -1);
		refresh();
	}

	function redo() {
		if (!mask || !redoStack.length) return;
		undoStack = [...undoStack, mask.slice()];
		mask = redoStack.at(-1)!;
		redoStack = redoStack.slice(0, -1);
		refresh();
	}

	function reset() {
		if (!mask || !initial) return;
		undoStack = [...undoStack.slice(-(MAX_UNDO - 1)), mask.slice()];
		redoStack = [];
		mask = initial.slice();
		refresh();
	}

	function onKeyDown(event: KeyboardEvent) {
		if ((event.target as HTMLElement).closest('input, select')) return;
		const mod = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		let handled = true;
		if (mod && key === 'z' && !event.shiftKey) undo();
		else if (mod && (key === 'y' || (key === 'z' && event.shiftKey))) redo();
		else if (key === 'escape') onclose();
		else if (key === 'e' && !mod) brushState.mode = event.shiftKey ? 'magic-erase' : 'erase';
		else if (key === 'r' && !mod) brushState.mode = event.shiftKey ? 'magic-restore' : 'restore';
		else if (key === '[') brushState.size = Math.max(2, Math.round(brushState.size / 1.2));
		else if (key === ']') brushState.size = Math.min(1000, Math.round(brushState.size * 1.2));
		else if (key === '0') fit();
		else if (key === 'o' && !mod) showOriginal = true;
		else if (key === ' ') spaceDown = true;
		else handled = false;
		if (handled) {
			// Keeps the image editor's own shortcuts (undo, new layer) from also running.
			event.preventDefault();
			event.stopPropagation();
		}
	}

	function onKeyUp(event: KeyboardEvent) {
		if (event.key === ' ') spaceDown = false;
		if (event.key.toLowerCase() === 'o') showOriginal = false;
	}

	// Results

	function cutoutData(): ImageData {
		return cutout(source!, mask!);
	}

	async function pngBytes(): Promise<Uint8Array> {
		const blob = await new Promise<Blob | null>((resolve) => result!.toBlob(resolve, 'image/png'));
		if (!blob) throw new Error('Could not encode the PNG.');
		return new Uint8Array(await blob.arrayBuffer());
	}

	async function exportPng() {
		if (!result) return;
		busy = true;
		try {
			const folder = model.untitled ? undefined : dirname(model.path);
			const name = `${stem(basename(model.path)) || 'image'} (no background).png`;
			let target: string | undefined;
			if (isTauri()) {
				target = await pickSavePath({ title: 'Export Without Background', defaultPath: folder ? join(folder, name) : name, filters: [{ name: 'PNG image', extensions: ['png'] }] });
				if (!target) return;
				if (!target.toLowerCase().endsWith('.png')) target += '.png';
			} else {
				if (!folder) throw new Error('Save the image first.');
				target = await freePath(folder, name);
			}
			await writeBytes(target, await pngBytes());
			app.project.notifyChanged([dirname(target)]);
			app.notifications.success('Exported without background', basename(target));
			onclose();
		} catch (error) {
			app.notifications.error('Could not export the image', error instanceof Error ? error.message : String(error));
		} finally {
			busy = false;
		}
	}

	function apply(asLayer: boolean) {
		if (!source || !mask) return;
		model.applyCutout(cutoutData(), asLayer);
		onclose();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="removal" role="region" aria-label="Remove background" tabindex="-1" onkeydown={onKeyDown} onkeyup={onKeyUp}>
	<div class="bar">
		<span class="title">Remove Background{layerName ? ` · layer "${layerName}"` : ''}</span>
		{#if phase === 'editing'}
			<span class="sep"></span>
			<div class="group" role="radiogroup" aria-label="Brush">
				{#each BRUSHES as b (b.mode)}
					<button type="button" class="tool" class:active={brushState.mode === b.mode} role="radio" aria-checked={brushState.mode === b.mode} title={`${b.label} (${b.key}): ${b.hint}. Hold Alt for the opposite.`} onclick={() => (brushState.mode = b.mode)}>
						<b.icon size={14} />
						<span>{b.label}</span>
					</button>
				{/each}
			</div>
			<label class="field" title="Brush size ([ and ])">Size <input type="range" min="2" max="400" bind:value={brushState.size} /><span class="value">{brushState.size}</span></label>
			{#if brushState.mode.startsWith('magic')}
				<label class="field" title="How different a colour may be from the one under the brush centre and still change">Tolerance <input type="range" min="2" max="160" bind:value={brushState.tolerance} /><span class="value">{brushState.tolerance}</span></label>
			{/if}
			<label class="field" title="Hard or soft brush edge">Hardness <input type="range" min="0" max="1" step="0.05" bind:value={brushState.hardness} /></label>
			<span class="sep"></span>
			<IconButton icon={Undo} size={15} label="Undo (Ctrl+Z)" disabled={!undoStack.length} onclick={undo} />
			<IconButton icon={Redo} size={15} label="Redo (Ctrl+Y)" disabled={!redoStack.length} onclick={redo} />
			<IconButton icon={RotateCcw} size={15} label="Back to the automatic result" onclick={reset} />
			<span class="sep"></span>
			<select class="backdrop" bind:value={brushState.backdrop} title="Background behind the result" aria-label="Background behind the result">
				<option value="checker">Checkerboard</option>
				<option value="white">White</option>
				<option value="black">Black</option>
			</select>
			<IconButton icon={Ghost} size={15} label="Show removed parts faintly" active={brushState.ghost} onclick={() => (brushState.ghost = !brushState.ghost)} />
			<IconButton icon={Eye} size={15} label="Hold to see the original (O)" active={showOriginal} onpointerdown={() => (showOriginal = true)} onpointerup={() => (showOriginal = false)} onpointerleave={() => (showOriginal = false)} />
			<IconButton icon={Maximize} size={15} label="Fit (0)" onclick={fit} />
		{/if}
		<span class="actions">
		<button type="button" class="text-button" onclick={onclose}>Cancel</button>
		{#if phase === 'editing'}
			<button type="button" class="text-button" disabled={busy || !model.editable} title="Add the result as a new layer above, keeping the original" onclick={() => apply(true)}>As New Layer</button>
			<button type="button" class="text-button" disabled={busy || !model.editable} title="Replace the layer with the result (undoable)" onclick={() => apply(false)}>Apply</button>
			<button type="button" class="text-button primary" disabled={busy} title="Save the result as a new PNG file and leave this image as it is" onclick={exportPng}>Export…</button>
		{/if}
		</span>
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="stage"
		class:panning={spaceDown || drag?.kind === 'pan'}
		bind:this={host}
		role="application"
		aria-label="Result: brush to fix it"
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
		oncontextmenu={(e) => e.preventDefault()}
	>
		<canvas bind:this={view}></canvas>
		{#if phase === 'working'}
			<div class="card">
				<div class="spinner" aria-hidden="true"></div>
				<p>{status}</p>
				{#if fraction !== undefined}<progress max="1" value={fraction}></progress>{/if}
			</div>
		{:else if phase === 'error'}
			<div class="card">
				<p><strong>Could not remove the background.</strong></p>
				<p class="muted">{errorText}</p>
			</div>
		{/if}
	</div>
	{#if phase === 'editing'}
		<div class="footer">
			Brush over the result to fix it. Magic brushes only change colours close to the one under the brush centre. Alt swaps erase and restore, Space or the middle button pans,
			the wheel zooms, O shows the original.
		</div>
	{/if}
</div>

<style>
	.removal {
		position: absolute;
		inset: 0;
		z-index: 5;
		display: flex;
		flex-direction: column;
		background: var(--cc-bg-editor);
		outline: none;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		flex-wrap: wrap;
		row-gap: 4px;
		min-height: 36px;
		padding: 4px var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-toolbar, var(--cc-bg-panel));
		font-size: var(--cc-font-size-sm);
		white-space: nowrap;
	}
	.title {
		font-weight: 600;
	}
	.sep {
		width: 1px;
		height: 18px;
		margin: 0 2px;
		background: var(--cc-border);
	}
	.actions {
		display: flex;
		gap: var(--cc-space-2);
		margin-left: auto;
	}
	.group {
		display: flex;
		gap: 2px;
	}
	.tool {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 8px;
		border: var(--cc-border-width) solid transparent;
		border-radius: var(--cc-radius-sm, 4px);
		background: none;
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	.tool:hover {
		background: var(--cc-bg-hover);
	}
	.tool.active {
		border-color: var(--cc-accent);
		background: var(--cc-accent-muted, var(--cc-bg-selected));
	}
	.field {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--cc-fg-muted);
	}
	.field input {
		width: 90px;
	}
	.value {
		min-width: 2.5em;
		color: var(--cc-fg);
		font-variant-numeric: tabular-nums;
	}
	.backdrop {
		padding: 2px 4px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm, 4px);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	.text-button {
		padding: 3px 10px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm, 4px);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	.text-button:hover:not(:disabled) {
		background: var(--cc-bg-hover);
	}
	.text-button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.text-button.primary {
		border-color: var(--cc-accent);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
		cursor: none;
		outline: none;
	}
	.stage.panning {
		cursor: grab;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.card {
		position: absolute;
		top: 50%;
		left: 50%;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--cc-space-2);
		max-width: 420px;
		padding: var(--cc-space-5) var(--cc-space-6);
		transform: translate(-50%, -50%);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md, 8px);
		background: var(--cc-bg-elevated);
		text-align: center;
		cursor: default;
	}
	.card p {
		margin: 0;
	}
	.muted {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.card progress {
		width: 260px;
	}
	.spinner {
		width: 22px;
		height: 22px;
		border: 2px solid var(--cc-border);
		border-top-color: var(--cc-accent);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.footer {
		padding: 4px var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
</style>
