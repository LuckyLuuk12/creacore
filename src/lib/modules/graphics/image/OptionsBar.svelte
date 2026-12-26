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
	import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
	import Grid from '@lucide/svelte/icons/grid-3x3';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import Maximize from '@lucide/svelte/icons/maximize';
	import GitCompare from '@lucide/svelte/icons/git-compare';
	import SquarePlus from '@lucide/svelte/icons/square-plus';
	import SquareMinus from '@lucide/svelte/icons/square-minus';
	import SquareDashed from '@lucide/svelte/icons/square-dashed';
	import Contrast from '@lucide/svelte/icons/contrast';
	import ScanText from '@lucide/svelte/icons/scan-text';
	import ImageUpscale from '@lucide/svelte/icons/image-upscale';
	import FoldHorizontal from '@lucide/svelte/icons/fold-horizontal';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import UnfoldHorizontal from '@lucide/svelte/icons/unfold-horizontal';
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
	import { growMask } from './magic/mask-tools';
	import { fullMask, invert, selectionFrom } from './selection';
	import { EFFECTS } from './raster';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import Select from '#lib/components/ui/Select.svelte';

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
		onapplycrop: () => void;
	}
	let { model, zoom, fitted, onzoom, onfit, onactual, oncopy, oncut, onpaste, onchanged, onapplycrop }: Props = $props();
	const app = getApp();
	const paint = $derived(paintState.current!);
	const s = $derived(paint.settings);

	let open = $state<'effects' | 'history' | undefined>(undefined);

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

	const ASPECTS = [
		{ id: 'free', label: 'Free', ratio: undefined },
		{ id: 'original', label: 'Original', ratio: -1 },
		{ id: '1:1', label: '1:1', ratio: 1 },
		{ id: '4:3', label: '4:3', ratio: 4 / 3 },
		{ id: '3:2', label: '3:2', ratio: 3 / 2 },
		{ id: '16:9', label: '16:9', ratio: 16 / 9 },
		{ id: '3:4', label: '3:4', ratio: 3 / 4 },
		{ id: '9:16', label: '9:16', ratio: 9 / 16 }
	];
	let aspectKey = $state('free');

	function setAspect(id: string) {
		aspectKey = id;
		const a = ASPECTS.find((x) => x.id === id);
		const ratio = a?.ratio === -1 ? model.width / model.height : a?.ratio;
		model.cropAspect = ratio;
		const r = model.cropRect;
		if (!ratio || !r) return;
		// Fit the largest frame of that shape inside the current one, centred.
		let w = r.w;
		let h = Math.round(w / ratio);
		if (h > r.h) {
			h = r.h;
			w = Math.round(h * ratio);
		}
		model.cropRect = { x: r.x + Math.round((r.w - w) / 2), y: r.y + Math.round((r.h - h) / 2), w: Math.max(1, w), h: Math.max(1, h) };
	}

	function setCrop(change: Partial<{ x: number; y: number; w: number; h: number }>) {
		const r = model.cropRect;
		if (!r) return;
		const next = { ...r, ...change };
		const ratio = model.cropAspect;
		if (ratio && change.w !== undefined) next.h = Math.round(next.w / ratio);
		else if (ratio && change.h !== undefined) next.w = Math.round(next.h * ratio);
		next.w = Math.max(1, Math.min(model.width, Math.round(next.w)));
		next.h = Math.max(1, Math.min(model.height, Math.round(next.h)));
		next.x = Math.max(0, Math.min(model.width - next.w, Math.round(next.x)));
		next.y = Math.max(0, Math.min(model.height - next.h, Math.round(next.y)));
		model.cropRect = next;
		onchanged();
	}

	function act(action: () => void) {
		action();
		onchanged();
	}

	function grow(by: number) {
		act(() => {
			if (model.floating) model.commitFloating();
			const { width, height } = model;
			model.selection = selectionFrom(growMask({ width, height, data: fullMask(model.selection, width, height) }, by), width, height);
		});
	}

	function closeOnOutside(node: HTMLElement) {
		const listener = (e: PointerEvent) => {
			if (!node.contains(e.target as Node)) open = undefined;
		};
		window.addEventListener('pointerdown', listener, true);
		return { destroy: () => window.removeEventListener('pointerdown', listener, true) };
	}
</script>

<HideableGroup group="graphics.options" label="Image Toolbar">
<div class="bar" role="toolbar" aria-label="Image">
	<div class="options">
		{#if !model.editable}
			<span class="note">{model.vector ? 'Vector image: view only. Convert it to PNG to edit.' : model.error ? '' : 'Loading…'}</span>
		{:else}
			{#if s.tool === 'shape'}
				<Hideable id="graphics.option.shapes" label="Shapes"><div class="group" role="radiogroup" aria-label="Shape">
					{#each SHAPES as shape (shape.id)}
						<IconButton icon={shape.icon} size={14} label={shape.label} active={s.shape === shape.id} onclick={() => paint.update({ shape: shape.id })} />
					{/each}
				</div></Hideable>
				<Hideable id="graphics.option.shapeOutline" label="Outline"><label class="check" title="Outline in the primary colour"><input type="checkbox" checked={s.shapeStroke} onchange={(e) => paint.update({ shapeStroke: e.currentTarget.checked })} /> Outline</label></Hideable>
				<Hideable id="graphics.option.shapeFill" label="Fill"><label class="check" title="Fill with the secondary colour"><input type="checkbox" checked={s.shapeFill} onchange={(e) => paint.update({ shapeFill: e.currentTarget.checked })} /> Fill</label></Hideable>
			{/if}
			{#if sized}
				<Hideable id="graphics.option.size" label="Size"><label class="field" title="Alt+wheel, [ and ] also change the size">
					{s.tool === 'shape' ? 'Width' : 'Size'}
					<input type="range" min="1" max={s.tool === 'pencil' ? 32 : 200} value={paint.size} oninput={(e) => paint.setSize(+e.currentTarget.value)} />
					<input class="num" type="number" min="1" max="256" value={paint.size} onchange={(e) => paint.setSize(+e.currentTarget.value)} />
				</label></Hideable>
			{/if}
			{#if sized || s.tool === 'text'}
				<Hideable id="graphics.option.opacity" label="Opacity"><label class="field">
					Opacity
					<input type="range" min="1" max="100" value={Math.round(s.opacity * 100)} oninput={(e) => paint.update({ opacity: +e.currentTarget.value / 100 })} />
					<span class="value">{Math.round(s.opacity * 100)}%</span>
				</label></Hideable>
			{/if}
			{#if s.tool === 'soft'}
				<Hideable id="graphics.option.hardness" label="Hardness"><label class="field">
					Hardness
					<input type="range" min="0" max="95" value={Math.round(s.hardness * 100)} oninput={(e) => paint.update({ hardness: +e.currentTarget.value / 100 })} />
				</label></Hideable>
			{/if}
			{#if s.tool === 'fill' || s.tool === 'wand'}
				<Hideable id="graphics.option.tolerance" label="Tolerance"><label class="field" title="How different a colour may be and still count">
					Tolerance
					<input type="range" min="0" max="255" value={s.tolerance} oninput={(e) => paint.update({ tolerance: +e.currentTarget.value })} />
					<span class="value">{s.tolerance}</span>
				</label></Hideable>
				<Hideable id="graphics.option.connected" label="Connected Only"><label class="check" title="Off: every pixel of that colour, also elsewhere"><input type="checkbox" checked={s.contiguous} onchange={(e) => paint.update({ contiguous: e.currentTarget.checked })} /> Connected only</label></Hideable>
			{/if}
			{#if s.tool === 'text'}
				<Hideable id="graphics.option.font" label="Font"><Select small label="Font" value={s.font} options={FONTS.map((f) => ({ value: f, label: f, font: f }))} onchange={(font) => paint.update({ font })} /></Hideable>
				<Hideable id="graphics.option.fontSize" label="Font Size"><input class="num" type="number" min="4" max="512" value={s.fontSize} aria-label="Font size" onchange={(e) => paint.update({ fontSize: Math.max(4, +e.currentTarget.value) })} /></Hideable>
				<Hideable id="graphics.option.bold" label="Bold"><IconButton icon={Bold} size={14} label="Bold" active={s.bold} onclick={() => paint.update({ bold: !s.bold })} /></Hideable>
				<Hideable id="graphics.option.italic" label="Italic"><IconButton icon={Italic} size={14} label="Italic" active={s.italic} onclick={() => paint.update({ italic: !s.italic })} /></Hideable>
				<Hideable id="graphics.option.textHint" label="Text Tips"><span class="note">Click to place, Ctrl+Enter or click elsewhere to finish</span></Hideable>
			{/if}
			{#if smoothable}
				<Hideable id="graphics.option.smooth" label="Smooth Edges"><label class="check" title="Off: hard edges, for pixel art"><input type="checkbox" checked={s.antialias} onchange={(e) => paint.update({ antialias: e.currentTarget.checked })} /> Smooth edges</label></Hideable>
			{/if}
			{#if s.tool === 'picker'}
				<Hideable id="graphics.option.pickerHint" label="Colour Picker Tips"><span class="note">Left click picks the primary colour, right click the secondary</span></Hideable>
			{/if}
			{#if s.tool === 'crop' && model.cropRect}
				{@const r = model.cropRect}
				<Hideable id="graphics.option.cropNumbers" label="Crop Position and Size"><label class="field">X <input class="num" type="number" min="0" max={model.width - 1} value={r.x} onchange={(e) => setCrop({ x: +e.currentTarget.value })} /></label>
				<label class="field">Y <input class="num" type="number" min="0" max={model.height - 1} value={r.y} onchange={(e) => setCrop({ y: +e.currentTarget.value })} /></label>
				<label class="field">W <input class="num" type="number" min="1" max={model.width} value={r.w} onchange={(e) => setCrop({ w: +e.currentTarget.value })} /></label>
				<label class="field">H <input class="num" type="number" min="1" max={model.height} value={r.h} onchange={(e) => setCrop({ h: +e.currentTarget.value })} /></label></Hideable>
				<Hideable id="graphics.option.cropAspect" label="Crop Aspect"><label class="field">
					Aspect
					<Select small label="Aspect ratio" value={aspectKey} options={ASPECTS.map((a) => ({ value: a.id as string, label: a.label }))} onchange={setAspect} />
				</label></Hideable>
				<Hideable id="graphics.option.cropApply" label="Crop Button"><button type="button" class="text-button primary" title="Crop to the frame (Enter, or double-click inside it)" onclick={onapplycrop}>Crop</button></Hideable>
				<Hideable id="graphics.option.cropReset" label="Reset Crop Button"><button type="button" class="text-button" title="Reset the frame to the whole image (Esc)" onclick={() => (model.cropRect = { x: 0, y: 0, w: model.width, h: model.height })}>Reset</button></Hideable>
				<Hideable id="graphics.option.cropHint" label="Crop Tips"><span class="note">Drag the edges, or drag a new frame. Shift keeps the shape.</span></Hideable>
			{/if}
			{#if s.tool === 'select' || s.tool === 'lasso' || s.tool === 'wand' || s.tool === 'magic'}
				<Hideable id="graphics.option.selectMode" label="New, Add or Subtract"><div class="group" role="radiogroup" aria-label="What a new selection does">
					<IconButton icon={SquareDashed} size={14} label="New Selection" active={s.selectMode === 'new'} onclick={() => paint.update({ selectMode: 'new' })} />
					<IconButton icon={SquarePlus} size={14} label="Add to the Selection (hold Shift)" active={s.selectMode === 'add'} onclick={() => paint.update({ selectMode: 'add' })} />
					<IconButton icon={SquareMinus} size={14} label="Take Away from the Selection (hold Alt)" active={s.selectMode === 'subtract'} onclick={() => paint.update({ selectMode: 'subtract' })} />
				</div></Hideable>
				<Hideable id="graphics.option.invertSelection" label="Invert Selection"><IconButton icon={Contrast} size={15} label="Invert Selection (Ctrl+Shift+I)" disabled={!model.selection} onclick={() => act(() => { if (model.floating) model.commitFloating(); model.selection = invert(model.selection, model.width, model.height); })} /></Hideable>
				<Hideable id="graphics.option.selectSubject" label="Select Subject"><button type="button" class="text-button" title="Selects what the picture is of" disabled={!model.loaded} onclick={() => app.run('graphics.selectSubject')}>Select Subject</button></Hideable>
				<Hideable id="graphics.option.growSelection" label="Grow and Shrink Selection">
					<IconButton icon={UnfoldHorizontal} size={15} label="Grow the Selection by 1 Pixel (with Shift by 5)" disabled={!model.selection} onclick={(e: MouseEvent) => grow(e.shiftKey ? 5 : 1)} />
					<IconButton icon={FoldHorizontal} size={15} label="Shrink the Selection by 1 Pixel (with Shift by 5)" disabled={!model.selection} onclick={(e: MouseEvent) => grow(e.shiftKey ? -5 : -1)} />
				</Hideable>
				<Hideable id="graphics.option.cropToSelection" label="Crop to Selection"><IconButton icon={Crop} size={15} label="Crop to Selection" disabled={!model.selection} onclick={() => act(() => model.selection && model.crop(model.selection))} /></Hideable>
				<Hideable id="graphics.option.copy" label="Copy"><IconButton icon={Copy} size={15} label="Copy (Ctrl+C)" onclick={oncopy} /></Hideable>
				<Hideable id="graphics.option.cut" label="Cut"><IconButton icon={Scissors} size={15} label="Cut (Ctrl+X)" disabled={!model.selection} onclick={oncut} /></Hideable>
				<Hideable id="graphics.option.paste" label="Paste"><IconButton icon={ClipboardPaste} size={15} label="Paste (Ctrl+V)" onclick={onpaste} /></Hideable>
				<Hideable id="graphics.option.delete" label="Delete"><IconButton icon={Trash} size={15} label="Delete (Del)" disabled={!model.selection} onclick={() => act(() => (model.floating ? model.deleteFloating() : model.clearSelection()))} /></Hideable>
				<Hideable id="graphics.option.selectHint" label="Selection Tips"><span class="note">{model.floating ? 'Drag or use arrow keys to move, Enter to place' : s.tool === 'magic' ? 'Drag a box around an object, or click it' : s.tool === 'wand' ? 'Click a colour to select it' : s.tool === 'lasso' ? 'Draw around what you want' : 'Drag to select, Ctrl+A for all'}</span></Hideable>
			{/if}
		{/if}
	</div>

	<div class="actions">
		<Hideable id="graphics.option.undo" label="Undo"><IconButton icon={Undo} size={15} label="Undo (Ctrl+Z)" disabled={!model.canUndo} onclick={() => act(() => model.undo())} /></Hideable>
		<Hideable id="graphics.option.redo" label="Redo"><IconButton icon={Redo} size={15} label="Redo (Ctrl+Y)" disabled={!model.canRedo} onclick={() => act(() => model.redo())} /></Hideable>
		<Hideable id="graphics.option.history" label="History"><div class="anchor">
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
		</div></Hideable>
		<span class="sep"></span>
		{#if model.editable}
			<Hideable id="graphics.option.resize" label="Resize"><IconButton icon={Scaling} size={15} label="Resize (in the Properties panel)" onclick={() => app.workbench.showPanel('graphics.properties')} /></Hideable>
			<Hideable id="graphics.option.rotateLeft" label="Rotate Left"><IconButton icon={RotateCcw} size={15} label="Rotate Left" onclick={() => act(() => model.rotate(-1))} /></Hideable>
			<Hideable id="graphics.option.rotateRight" label="Rotate Right"><IconButton icon={RotateCw} size={15} label="Rotate Right" onclick={() => act(() => model.rotate(1))} /></Hideable>
			<Hideable id="graphics.option.flipHorizontal" label="Flip Horizontally"><IconButton icon={FlipHorizontal} size={15} label="Flip Horizontally" onclick={() => act(() => model.flip('horizontal'))} /></Hideable>
			<Hideable id="graphics.option.flipVertical" label="Flip Vertically"><IconButton icon={FlipVertical} size={15} label="Flip Vertically" onclick={() => act(() => model.flip('vertical'))} /></Hideable>
			<Hideable id="graphics.option.adjust" label="Adjust"><IconButton icon={SlidersHorizontal} size={15} label={model.selection ? 'Adjust Light, Colour and Detail (on the selection)' : 'Adjust Light, Colour and Detail'} active={!!model.adjusting} disabled={!model.loaded} onclick={() => act(() => (model.adjusting ? model.finishAdjust(false) : model.startAdjust()))} /></Hideable>
			<Hideable id="graphics.option.effects" label="Effects"><div class="anchor">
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
			</div></Hideable>
			<Hideable id="graphics.option.removeBackground" label="Remove Background"><IconButton icon={WandSparkles} size={15} label="Remove Background…" disabled={!model.loaded} onclick={() => (model.removingBackground = true)} /></Hideable>
			<Hideable id="graphics.option.enlarge" label="Enlarge"><IconButton icon={ImageUpscale} size={15} label="Enlarge (2×), sharper than Resize" disabled={!model.loaded} onclick={() => app.run('graphics.enlarge')} /></Hideable>
			<Hideable id="graphics.option.readText" label="Read Text"><IconButton icon={ScanText} size={15} label={model.selection ? 'Read the Text in the Selection' : 'Read the Text'} disabled={!model.loaded} onclick={() => app.run('graphics.readText')} /></Hideable>
			<span class="sep"></span>
			<Hideable id="graphics.option.transparent" label="Transparent Canvas"><IconButton
				icon={ImageOff}
				size={15}
				label={model.transparent ? 'Transparent Canvas: on (click for white)' : 'Transparent Canvas: off (click for transparent)'}
				active={model.transparent}
				onclick={() => act(() => model.setTransparent(!model.transparent))}
			/></Hideable>
		{/if}
		<Hideable id="graphics.option.grid" label="Pixel Grid"><IconButton icon={Grid} size={15} label="Pixel Grid (shown from 600%)" active={s.showGrid} onclick={() => act(() => paint.update({ showGrid: !s.showGrid }))} /></Hideable>
		<Hideable id="graphics.option.compare" label="Compare"><IconButton icon={GitCompare} size={15} label="Compare with Another Image…" onclick={() => app.run('graphics.compareWith', model.path)} /></Hideable>
		<span class="sep"></span>
		<Hideable id="graphics.option.zoom" label="Zoom"><IconButton icon={ZoomOut} size={15} label="Zoom Out (-)" onclick={() => onzoom(-1)} />
		<button type="button" class="zoom" title="Actual size (1)" onclick={onactual}>{Math.round(zoom * 100)}%</button>
		<IconButton icon={ZoomIn} size={15} label="Zoom In (+)" onclick={() => onzoom(1)} />
		<IconButton icon={Maximize} size={15} label="Fit to Window (0)" active={fitted} onclick={onfit} /></Hideable>
	</div>
</div>
</HideableGroup>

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
	.text-button {
		height: 22px;
		padding: 0 10px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		white-space: nowrap;
	}
	.text-button:hover {
		background: var(--cc-bg-hover);
	}
	.text-button.primary {
		border-color: var(--cc-accent);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent, #fff);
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
