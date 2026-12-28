<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import { onMount, untrack } from 'svelte';
	import Columns from '@lucide/svelte/icons/columns-2';
	import Blend from '@lucide/svelte/icons/blend';
	import SplitSquare from '@lucide/svelte/icons/split-square-horizontal';
	import Diff from '@lucide/svelte/icons/diff';
	import Highlighter from '@lucide/svelte/icons/highlighter';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import Grid from '@lucide/svelte/icons/grid-3x3';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import Maximize from '@lucide/svelte/icons/maximize';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { paintState } from '../paint-state.svelte';
	import { toHex } from '../image/raster';
	import type { CompareModel } from './compare-model.svelte';

	/**
	 * Two images compared pixel by pixel: side by side with the changed
	 * pixels marked, a difference view (added green, removed red, changed
	 * orange), a swipe between the two, or one faded over the other. Zoom
	 * and pan are shared; hovering shows both colours of a pixel.
	 */
	let { editor }: EditorProps = $props();
	const model = $derived(editor.document.model as CompareModel);
	const showGrid = $derived(paintState.current?.settings.showGrid ?? true);

	type Mode = 'side' | 'diff' | 'swipe' | 'fade';
	let mode = $state<Mode>('side');
	let marks = $state(true);
	let fade = $state(0.5);
	let swipe = $state(0.5);
	let zoom = $state(1);
	let panX = $state(0);
	let panY = $state(0);
	let fitted = $state(true);
	let host = $state<HTMLDivElement>();
	let view = $state<HTMLCanvasElement>();
	let hover = $state<{ x: number; y: number } | undefined>(undefined);

	const GAP = 12;
	const width = $derived(model.diff?.width ?? 1);
	const height = $derived(model.diff?.height ?? 1);

	function size() {
		return { w: host?.clientWidth ?? 1, h: host?.clientHeight ?? 1 };
	}

	/** The panes: two for side by side, else one. */
	function panes(): { x: number; w: number }[] {
		const { w } = size();
		return mode === 'side' ? [{ x: 0, w: (w - GAP) / 2 }, { x: (w + GAP) / 2, w: (w - GAP) / 2 }] : [{ x: 0, w }];
	}

	function originIn(pane: { x: number; w: number }) {
		const { h } = size();
		return { x: Math.round(pane.x + pane.w / 2 + panX - (width * zoom) / 2), y: Math.round(h / 2 + panY - (height * zoom) / 2) };
	}

	function fit() {
		const { h } = size();
		const pane = panes()[0]!;
		if (!width || !height) {
			zoom = 1;
			panX = panY = 0;
			fitted = true;
			return;
		}
		const f = Math.min((pane.w - 32) / width, (h - 32) / height);
		zoom = f > 1 ? Math.max(1, Math.floor(f)) : Math.max(0.02, f);
		panX = panY = 0;
		fitted = true;
	}

	function setZoom(next: number) {
		zoom = Math.min(96, Math.max(0.02, next));
		fitted = false;
	}

	let frame = 0;
	function schedule() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			draw();
		});
	}

	let checker: CanvasPattern | null = null;

	function draw() {
		if (!view || !host) return;
		const dpr = window.devicePixelRatio || 1;
		const { w, h } = size();
		view.width = Math.round(w * dpr);
		view.height = Math.round(h * dpr);
		const ctx = view.getContext('2d')!;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		const { canvasA, canvasB } = model;
		if (!canvasA || !canvasB) return;
		if (!checker) {
			const tile = document.createElement('canvas');
			tile.width = tile.height = 16;
			const t = tile.getContext('2d')!;
			t.fillStyle = '#fff';
			t.fillRect(0, 0, 16, 16);
			t.fillStyle = '#d9d9d9';
			t.fillRect(0, 0, 8, 8);
			t.fillRect(8, 8, 8, 8);
			checker = ctx.createPattern(tile, 'repeat');
		}
		const list = panes();
		list.forEach((pane, index) => {
			const o = originIn(pane);
			ctx.save();
			ctx.beginPath();
			ctx.rect(pane.x, 0, pane.w, h);
			ctx.clip();
			ctx.fillStyle = checker ?? '#fff';
			ctx.fillRect(o.x, o.y, width * zoom, height * zoom);
			ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * o.x, dpr * o.y);
			ctx.imageSmoothingEnabled = zoom < 1;
			if (mode === 'side') {
				ctx.drawImage(index === 0 ? canvasA : canvasB, 0, 0);
				if (marks && model.highlight) ctx.drawImage(model.highlight, 0, 0);
			} else if (mode === 'diff') {
				if (model.difference) ctx.drawImage(model.difference, 0, 0);
			} else if (mode === 'fade') {
				ctx.drawImage(canvasA, 0, 0);
				ctx.globalAlpha = fade;
				ctx.drawImage(canvasB, 0, 0);
				ctx.globalAlpha = 1;
				if (marks && model.highlight) ctx.drawImage(model.highlight, 0, 0);
			} else {
				const split = (w * swipe - o.x) / zoom;
				ctx.save();
				ctx.beginPath();
				ctx.rect(0, 0, split, height);
				ctx.clip();
				ctx.drawImage(canvasA, 0, 0);
				ctx.restore();
				ctx.save();
				ctx.beginPath();
				ctx.rect(split, 0, width - split, height);
				ctx.clip();
				ctx.drawImage(canvasB, 0, 0);
				ctx.restore();
				if (marks && model.highlight) ctx.drawImage(model.highlight, 0, 0);
			}
			ctx.restore();
			if (showGrid && zoom >= 6) {
				const crisp = (v: number) => (Math.round(v * dpr) + 0.5) / dpr;
				ctx.save();
				ctx.beginPath();
				ctx.rect(pane.x, 0, pane.w, h);
				ctx.clip();
				ctx.beginPath();
				for (let x = 0; x <= width; x++) {
					ctx.moveTo(crisp(o.x + x * zoom), o.y);
					ctx.lineTo(crisp(o.x + x * zoom), o.y + height * zoom);
				}
				for (let y = 0; y <= height; y++) {
					ctx.moveTo(o.x, crisp(o.y + y * zoom));
					ctx.lineTo(o.x + width * zoom, crisp(o.y + y * zoom));
				}
				ctx.lineWidth = 1 / dpr;
				ctx.strokeStyle = 'rgba(128,128,128,0.45)';
				ctx.stroke();
				ctx.restore();
			}
			if (hover) {
				ctx.strokeStyle = '#00a2e8';
				ctx.lineWidth = 2;
				ctx.strokeRect(o.x + hover.x * zoom - 1, o.y + hover.y * zoom - 1, zoom + 2, zoom + 2);
			}
		});
		if (mode === 'swipe') {
			ctx.fillStyle = '#00a2e8';
			ctx.fillRect(Math.round(w * swipe) - 1, 0, 2, h);
		}
		if (mode === 'side') {
			ctx.fillStyle = 'rgba(128,128,128,0.4)';
			ctx.fillRect(Math.round(w / 2) - 0.5, 0, 1, h);
		}
	}

	$effect(() => {
		void [model.revision, mode, marks, fade, swipe, zoom, panX, panY, hover, showGrid];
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
		return () => {
			observer.disconnect();
			if (frame) cancelAnimationFrame(frame);
		};
	});

	let drag: { x: number; y: number; panX: number; panY: number; swipe: boolean } | undefined;

	function imagePoint(clientX: number, clientY: number) {
		const rect = host!.getBoundingClientRect();
		const sx = clientX - rect.left;
		const pane = panes().find((p) => sx >= p.x && sx < p.x + p.w) ?? panes()[0]!;
		const o = originIn(pane);
		return { x: Math.floor((sx - o.x) / zoom), y: Math.floor((clientY - rect.top - o.y) / zoom) };
	}

	function onPointerDown(event: PointerEvent) {
		host!.focus();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		const rect = host!.getBoundingClientRect();
		const nearDivider = mode === 'swipe' && Math.abs(event.clientX - rect.left - rect.width * swipe) < 8;
		drag = { x: event.clientX, y: event.clientY, panX, panY, swipe: nearDivider };
	}

	function onPointerMove(event: PointerEvent) {
		const p = imagePoint(event.clientX, event.clientY);
		hover = p.x >= 0 && p.y >= 0 && p.x < width && p.y < height ? p : undefined;
		if (!drag) return;
		if (drag.swipe) {
			const rect = host!.getBoundingClientRect();
			swipe = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
		} else {
			panX = drag.panX + event.clientX - drag.x;
			panY = drag.panY + event.clientY - drag.y;
			fitted = false;
		}
	}

	function onWheel(event: WheelEvent) {
		event.preventDefault();
		const rect = host!.getBoundingClientRect();
		const pane = panes().find((p) => event.clientX - rect.left >= p.x && event.clientX - rect.left < p.x + p.w) ?? panes()[0]!;
		const next = Math.min(96, Math.max(0.02, zoom * Math.exp(-event.deltaY * 0.0015)));
		const cx = event.clientX - rect.left - (pane.x + pane.w / 2) - panX;
		const cy = event.clientY - rect.top - size().h / 2 - panY;
		panX -= cx * (next / zoom - 1);
		panY -= cy * (next / zoom - 1);
		setZoom(next);
	}

	function colorAt(data: ImageData | undefined, p: { x: number; y: number }): string {
		if (!data || p.x >= data.width || p.y >= data.height) return 'none';
		const i = (p.y * data.width + p.x) * 4;
		return toHex([data.data[i]!, data.data[i + 1]!, data.data[i + 2]!, data.data[i + 3]!]);
	}

	const percent = $derived(model.diff && model.total ? (model.diff.changed / model.total) * 100 : 0);
	const MODES: { id: Mode; label: string; icon: typeof Columns }[] = [
		{ id: 'side', label: 'Side by Side', icon: Columns },
		{ id: 'diff', label: 'Difference (added green, removed red, changed orange)', icon: Diff },
		{ id: 'swipe', label: 'Swipe (drag the divider)', icon: SplitSquare },
		{ id: 'fade', label: 'Fade', icon: Blend }
	];
</script>

<div class="compare">
	<HideableGroup group="compare.toolbar" label="Compare Toolbar">
		<div class="toolbar">
			<Hideable id="compare.views" label="Views">
				<div class="group" role="radiogroup" aria-label="View">
					{#each MODES as m (m.id)}
						<IconButton icon={m.icon} size={15} label={m.label} active={mode === m.id} onclick={() => (mode = m.id)} />
					{/each}
				</div>
			</Hideable>
			{#if mode !== 'diff'}
				<Hideable id="compare.marks" label="Mark Changed Pixels">
					<IconButton icon={Highlighter} size={15} label="Mark Changed Pixels" active={marks} onclick={() => (marks = !marks)} />
				</Hideable>
			{/if}
			{#if mode === 'fade'}
				<label class="field">B <input type="range" min="0" max="100" value={Math.round(fade * 100)} oninput={(e) => (fade = +e.currentTarget.value / 100)} /></label>
			{/if}
			<Hideable id="compare.tolerance" label="Tolerance">
				<label class="field" title="How much a colour channel may differ before a pixel counts as changed">
					Tolerance <input type="range" min="0" max="64" value={model.threshold} oninput={(e) => model.setThreshold(+e.currentTarget.value)} />
					<span class="value">{model.threshold}</span>
				</label>
			</Hideable>
			<Hideable id="compare.swap" label="Swap Sides">
				<IconButton icon={ArrowLeftRight} size={15} label="Swap Sides" onclick={() => model.swap()} />
			</Hideable>
			<Hideable id="compare.grid" label="Pixel Grid">
				<IconButton icon={Grid} size={15} label="Pixel Grid" active={showGrid} onclick={() => paintState.current?.update({ showGrid: !showGrid })} />
			</Hideable>
			<span class="spacer"></span>
			<Hideable id="compare.zoomOut" label="Zoom Out">
				<IconButton icon={ZoomOut} size={15} label="Zoom Out" onclick={() => setZoom(zoom / 1.5)} />
			</Hideable>
			<Hideable id="compare.zoomLevel" label="Zoom Level">
				<button type="button" class="zoom" onclick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
			</Hideable>
			<Hideable id="compare.zoomIn" label="Zoom In">
				<IconButton icon={ZoomIn} size={15} label="Zoom In" onclick={() => setZoom(zoom * 1.5)} />
			</Hideable>
			<Hideable id="compare.fit" label="Fit">
				<IconButton icon={Maximize} size={15} label="Fit" active={fitted} onclick={fit} />
			</Hideable>
		</div>
	</HideableGroup>
	<div class="labels" class:side={mode === 'side'}>
		<span title={model.left.detail}>A: {model.left.label}{model.a ? ` (${model.a.width} × ${model.a.height})` : ''}</span>
		<span title={model.right.detail}>B: {model.right.label}{model.b ? ` (${model.b.width} × ${model.b.height})` : ''}</span>
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="canvas"
		bind:this={host}
		role="application"
		aria-label="Image comparison"
		tabindex="0"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={() => (drag = undefined)}
		onpointerleave={() => (hover = undefined)}
		onwheel={onWheel}
	>
		<canvas bind:this={view}></canvas>
		{#if model.error}
			<p class="message">Cannot compare: {model.error}</p>
		{:else if !model.diff}
			<p class="message">Comparing…</p>
		{/if}
	</div>
	<div class="footer">
		<span>
			{#if model.diff}
				{#if model.diff.changed === 0}
					Identical{model.threshold ? ` within tolerance ${model.threshold}` : ''}
				{:else}
					{model.diff.changed.toLocaleString(locale())} changed pixels ({percent < 0.01 ? '<0.01' : percent.toFixed(2)}%){model.diff.bounds
						? `, in ${model.diff.bounds.w} × ${model.diff.bounds.h} at ${model.diff.bounds.x}, ${model.diff.bounds.y}`
						: ''}
				{/if}
				{#if model.a && model.b && (model.a.width !== model.b.width || model.a.height !== model.b.height)}· sizes differ{/if}
			{/if}
		</span>
		{#if hover}
			<span class="pixel">
				{hover.x}, {hover.y}: A <i style:--c={colorAt(model.a, hover)}></i>{colorAt(model.a, hover)} → B <i style:--c={colorAt(model.b, hover)}></i>{colorAt(model.b, hover)}
			</span>
		{/if}
	</div>
</div>

<style>
	.compare {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 34px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-muted);
		flex-wrap: wrap;
	}
	.group {
		display: flex;
		gap: 2px;
	}
	.field {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.field input {
		width: 90px;
		accent-color: var(--cc-accent);
	}
	.value {
		min-width: 20px;
	}
	.spacer {
		flex: 1;
	}
	.zoom {
		min-width: 44px;
		padding: 2px 4px;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.labels {
		display: flex;
		gap: 24px;
		padding: 3px var(--cc-space-3);
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-muted);
	}
	.labels.side span {
		flex: 1;
		text-align: center;
	}
	.canvas {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
		outline: none;
		cursor: grab;
		background: color-mix(in srgb, var(--cc-bg-editor) 88%, black);
	}
	.canvas canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.message {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		color: var(--cc-fg-muted);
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
	.pixel i {
		display: inline-block;
		width: 10px;
		height: 10px;
		margin: 0 3px -1px 4px;
		border: 1px solid var(--cc-border);
		background: var(--c);
	}
</style>
