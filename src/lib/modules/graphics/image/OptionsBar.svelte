<script lang="ts">
	import type { Component } from 'svelte';
	import Undo from '@lucide/svelte/icons/undo-2';
	import Redo from '@lucide/svelte/icons/redo-2';
	import Scaling from '@lucide/svelte/icons/scaling';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import FlipHorizontal from '@lucide/svelte/icons/flip-horizontal-2';
	import FlipVertical from '@lucide/svelte/icons/flip-vertical-2';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Grid from '@lucide/svelte/icons/grid-3x3';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import Maximize from '@lucide/svelte/icons/maximize';
	import GitCompare from '@lucide/svelte/icons/git-compare';
	import Crop from '@lucide/svelte/icons/crop';
	import Copy from '@lucide/svelte/icons/copy';
	import Scissors from '@lucide/svelte/icons/scissors';
	import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
	import Trash from '@lucide/svelte/icons/trash-2';
	import History from '@lucide/svelte/icons/history';
	import Square from '@lucide/svelte/icons/square';
	import SquareRound from '@lucide/svelte/icons/square-round-corner';
	import Circle from '@lucide/svelte/icons/circle';
	import Triangle from '@lucide/svelte/icons/triangle';
	import Diamond from '@lucide/svelte/icons/diamond';
	import Star from '@lucide/svelte/icons/star';
	import Hexagon from '@lucide/svelte/icons/hexagon';
	import Minus from '@lucide/svelte/icons/minus';
	import Arrow from '@lucide/svelte/icons/move-up-right';
	import Bold from '@lucide/svelte/icons/bold';
	import Italic from '@lucide/svelte/icons/italic';
	import { getApp } from '#lib/app/app-context.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { paintState, type ShapeKind } from '../paint-state.svelte';
	import type { ImageModel } from './image-model.svelte';
	import { EFFECTS } from './raster';
	import ResizePanel from './ResizePanel.svelte';

	interface Props {
		model: ImageModel;
		zoom: number;
		fitted: boolean;
		onzoom: (direction: 1 | -1) => void;
		onfit: () => void;
		onactual: () => void;
		oncopy: () => void;
		oncut: () => void;
		onpaste: () => void;
		onchanged: () => void;
	}
	let { model, zoom, fitted, onzoom, onfit, onactual, oncopy, oncut, onpaste, onchanged }: Props = $props();
	const app = getApp();
	const paint = $derived(paintState.current!);
	const s = $derived(paint.settings);

	let open = $state<'resize' | 'effects' | 'history' | undefined>(undefined);

	const SHAPES: { id: ShapeKind; label: string; icon: Component }[] = [
		{ id: 'line', label: 'Line', icon: Minus },
		{ id: 'arrow', label: 'Arrow', icon: Arrow },
		{ id: 'rectangle', label: 'Rectangle', icon: Square },
		{ id: 'rounded', label: 'Rounded Rectangle', icon: SquareRound },
		{ id: 'ellipse', label: 'Ellipse', icon: Circle },
		{ id: 'triangle', label: 'Triangle', icon: Triangle },
		{ id: 'diamond', label: 'Diamond', icon: Diamond },
		{ id: 'hexagon', label: 'Hexagon', icon: Hexagon },
		{ id: 'star', label: 'Star', icon: Star }
	];

	const FONTS = ['Segoe UI', 'Arial', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'monospace', 'serif', 'sans-serif'];

	const sized = $derived(['pencil', 'brush', 'soft', 'spray', 'marker', 'eraser', 'shape'].includes(s.tool));
	const smoothable = $derived(['brush', 'eraser', 'shape', 'text', 'soft'].includes(s.tool));

	function act(action: () => void) {
		action();
		onchanged();
	}

	function closeOnOutside(node: HTMLElement) {
		const listener = (e: PointerEvent) => {
			if (!node.contains(e.target as Node)) open = undefined;
		};
		window.addEventListener('pointerdown', listener, true);
		return { destroy: () => window.removeEventListener('pointerdown', listener, true) };
	}
</script>

<div class="bar" role="toolbar" aria-label="Image">
	<div class="options">
		{#if !model.editable}
			<span class="note">{model.vector ? 'Vector image: view only. Convert it to PNG to edit.' : model.error ? '' : 'Loading…'}</span>
		{:else}
			{#if s.tool === 'shape'}
				<div class="group" role="radiogroup" aria-label="Shape">
					{#each SHAPES as shape (shape.id)}
						<IconButton icon={shape.icon} size={14} label={shape.label} active={s.shape === shape.id} onclick={() => paint.update({ shape: shape.id })} />
					{/each}
				</div>
				<label class="check" title="Outline in the primary colour"><input type="checkbox" checked={s.shapeStroke} onchange={(e) => paint.update({ shapeStroke: e.currentTarget.checked })} /> Outline</label>
				<label class="check" title="Fill with the secondary colour"><input type="checkbox" checked={s.shapeFill} onchange={(e) => paint.update({ shapeFill: e.currentTarget.checked })} /> Fill</label>
			{/if}
			{#if sized}
				<label class="field" title="Alt+wheel, [ and ] also change the size">
					{s.tool === 'shape' ? 'Width' : 'Size'}
					<input type="range" min="1" max={s.tool === 'pencil' ? 32 : 200} value={paint.size} oninput={(e) => paint.setSize(+e.currentTarget.value)} />
					<input class="num" type="number" min="1" max="256" value={paint.size} onchange={(e) => paint.setSize(+e.currentTarget.value)} />
				</label>
			{/if}
			{#if sized || s.tool === 'text'}
				<label class="field">
					Opacity
					<input type="range" min="1" max="100" value={Math.round(s.opacity * 100)} oninput={(e) => paint.update({ opacity: +e.currentTarget.value / 100 })} />
					<span class="value">{Math.round(s.opacity * 100)}%</span>
				</label>
			{/if}
			{#if s.tool === 'soft'}
				<label class="field">
					Hardness
					<input type="range" min="0" max="95" value={Math.round(s.hardness * 100)} oninput={(e) => paint.update({ hardness: +e.currentTarget.value / 100 })} />
				</label>
			{/if}
			{#if s.tool === 'fill'}
				<label class="field" title="How different a colour may be and still be filled">
					Tolerance
					<input type="range" min="0" max="255" value={s.tolerance} oninput={(e) => paint.update({ tolerance: +e.currentTarget.value })} />
					<span class="value">{s.tolerance}</span>
				</label>
				<label class="check" title="Off: fill every pixel of that colour"><input type="checkbox" checked={s.contiguous} onchange={(e) => paint.update({ contiguous: e.currentTarget.checked })} /> Connected only</label>
			{/if}
			{#if s.tool === 'text'}
				<select class="select" value={s.font} onchange={(e) => paint.update({ font: e.currentTarget.value })} aria-label="Font">
					{#each FONTS as font (font)}<option value={font} style:font-family={font}>{font}</option>{/each}
				</select>
				<input class="num" type="number" min="4" max="512" value={s.fontSize} aria-label="Font size" onchange={(e) => paint.update({ fontSize: Math.max(4, +e.currentTarget.value) })} />
				<IconButton icon={Bold} size={14} label="Bold" active={s.bold} onclick={() => paint.update({ bold: !s.bold })} />
				<IconButton icon={Italic} size={14} label="Italic" active={s.italic} onclick={() => paint.update({ italic: !s.italic })} />
				<span class="note">Click to place, Ctrl+Enter or click elsewhere to finish</span>
			{/if}
			{#if smoothable}
				<label class="check" title="Off: hard edges, for pixel art"><input type="checkbox" checked={s.antialias} onchange={(e) => paint.update({ antialias: e.currentTarget.checked })} /> Smooth edges</label>
			{/if}
			{#if s.tool === 'picker'}
				<span class="note">Left click picks the primary colour, right click the secondary</span>
			{/if}
			{#if s.tool === 'select'}
				<IconButton icon={Crop} size={15} label="Crop to Selection" disabled={!model.selection} onclick={() => act(() => model.selection && model.crop(model.selection))} />
				<IconButton icon={Copy} size={15} label="Copy (Ctrl+C)" onclick={oncopy} />
				<IconButton icon={Scissors} size={15} label="Cut (Ctrl+X)" disabled={!model.selection} onclick={oncut} />
				<IconButton icon={ClipboardPaste} size={15} label="Paste (Ctrl+V)" onclick={onpaste} />
				<IconButton icon={Trash} size={15} label="Delete (Del)" disabled={!model.selection} onclick={() => act(() => (model.floating ? model.deleteFloating() : model.clearSelection()))} />
				<span class="note">{model.floating ? 'Drag or use arrow keys to move, Enter to place' : 'Drag to select, Ctrl+A for all'}</span>
			{/if}
		{/if}
	</div>

	<div class="actions">
		<IconButton icon={Undo} size={15} label="Undo (Ctrl+Z)" disabled={!model.canUndo} onclick={() => act(() => model.undo())} />
		<IconButton icon={Redo} size={15} label="Redo (Ctrl+Y)" disabled={!model.canRedo} onclick={() => act(() => model.redo())} />
		<div class="anchor">
			<IconButton icon={History} size={15} label="History" active={open === 'history'} disabled={!model.steps.length} onclick={() => (open = open === 'history' ? undefined : 'history')} />
			{#if open === 'history'}
				<div class="popover list" use:closeOnOutside>
					<button type="button" class:current={model.index === 0} onclick={() => act(() => model.goTo(0))}>Opened image</button>
					{#each model.steps as step, i (i)}
						<button type="button" class:current={model.index === i + 1} class:undone={i + 1 > model.index} onclick={() => act(() => model.goTo(i + 1))}>
							{step}{model.savedIndex === i + 1 ? ' (saved)' : ''}
						</button>
					{/each}
				</div>
			{/if}
		</div>
		<span class="sep"></span>
		{#if model.editable}
			<div class="anchor">
				<IconButton icon={Scaling} size={15} label="Resize Image or Canvas" active={open === 'resize'} onclick={() => (open = open === 'resize' ? undefined : 'resize')} />
				{#if open === 'resize'}
					<div class="popover" use:closeOnOutside>
						<ResizePanel {model} onclose={() => (open = undefined)} />
					</div>
				{/if}
			</div>
			<IconButton icon={RotateCcw} size={15} label="Rotate Left" onclick={() => act(() => model.rotate(-1))} />
			<IconButton icon={RotateCw} size={15} label="Rotate Right" onclick={() => act(() => model.rotate(1))} />
			<IconButton icon={FlipHorizontal} size={15} label="Flip Horizontally" onclick={() => act(() => model.flip('horizontal'))} />
			<IconButton icon={FlipVertical} size={15} label="Flip Vertically" onclick={() => act(() => model.flip('vertical'))} />
			<div class="anchor">
				<IconButton icon={Sparkles} size={15} label={model.selection ? 'Effects (on the selection)' : 'Effects'} active={open === 'effects'} onclick={() => (open = open === 'effects' ? undefined : 'effects')} />
				{#if open === 'effects'}
					<div class="popover list" use:closeOnOutside>
						{#each EFFECTS as effect (effect.id)}
							<button
								type="button"
								title={effect.description}
								onclick={() => {
									if (model.floating) model.commitFloating();
									act(() => model.effect(effect.id, effect.label, s.primary, s.secondary));
									open = undefined;
								}}>{effect.label}</button
							>
						{/each}
					</div>
				{/if}
			</div>
			<span class="sep"></span>
			<IconButton
				icon={ImageOff}
				size={15}
				label={model.transparent ? 'Transparent Canvas: on (click for white)' : 'Transparent Canvas: off (click for transparent)'}
				active={model.transparent}
				onclick={() => act(() => model.setTransparent(!model.transparent))}
			/>
		{/if}
		<IconButton icon={Grid} size={15} label="Pixel Grid (shown from 600%)" active={s.showGrid} onclick={() => act(() => paint.update({ showGrid: !s.showGrid }))} />
		<IconButton icon={GitCompare} size={15} label="Compare with Another Image…" onclick={() => app.run('graphics.compareWith', model.path)} />
		<span class="sep"></span>
		<IconButton icon={ZoomOut} size={15} label="Zoom Out (-)" onclick={() => onzoom(-1)} />
		<button type="button" class="zoom" title="Actual size (1)" onclick={onactual}>{Math.round(zoom * 100)}%</button>
		<IconButton icon={ZoomIn} size={15} label="Zoom In (+)" onclick={() => onzoom(1)} />
		<IconButton icon={Maximize} size={15} label="Fit to Window (0)" active={fitted} onclick={onfit} />
	</div>
</div>

<style>
	/* Two rows: the image actions, then the tool's options on one line, so the
	   bar keeps its height (and the tool strip its place) when the tool changes. */
	.bar {
		display: flex;
		flex-direction: column;
		flex: none;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-muted);
	}
	.options,
	.actions,
	.group {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.actions {
		order: -1;
		flex-wrap: wrap;
		min-height: 30px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid color-mix(in srgb, var(--cc-border) 60%, transparent);
	}
	.options {
		gap: var(--cc-space-3);
		min-height: 32px;
		padding: 0 var(--cc-space-2);
		overflow-x: auto;
		scrollbar-width: thin;
	}
	.options > :global(*) {
		flex: none;
	}
	.field,
	.check {
		display: flex;
		align-items: center;
		gap: 6px;
		white-space: nowrap;
	}
	input[type='range'] {
		width: 96px;
		accent-color: var(--cc-accent);
	}
	.num,
	.select {
		height: 22px;
		padding: 0 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, transparent);
		color: var(--cc-fg);
		font: inherit;
	}
	.num {
		width: 52px;
	}
	.value {
		min-width: 30px;
		font-variant-numeric: tabular-nums;
	}
	.note {
		color: var(--cc-fg-subtle);
	}
	.sep {
		width: 1px;
		height: 16px;
		margin: 0 var(--cc-space-1);
		background: var(--cc-border);
	}
	.zoom {
		min-width: 44px;
		padding: 2px 4px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	.zoom:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.anchor {
		position: relative;
	}
	.popover {
		position: absolute;
		top: calc(100% + 4px);
		right: 0;
		z-index: 20;
		min-width: 200px;
		padding: var(--cc-space-2);
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-md, 6px);
		background: var(--cc-bg-overlay, var(--cc-bg-panel, var(--cc-bg-editor)));
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
		color: var(--cc-fg);
	}
	.popover.list {
		display: flex;
		flex-direction: column;
		max-height: 360px;
		overflow-y: auto;
		padding: 4px;
	}
	.list button {
		padding: 5px 8px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: inherit;
		text-align: left;
		font: inherit;
		font-size: var(--cc-font-size-sm);
		white-space: nowrap;
	}
	.list button:hover {
		background: var(--cc-bg-hover);
	}
	.list .current {
		color: var(--cc-accent);
		font-weight: 600;
	}
	.list .undone {
		color: var(--cc-fg-subtle);
	}
</style>
