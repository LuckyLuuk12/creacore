<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Copy from '@lucide/svelte/icons/copy';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Layers from '@lucide/svelte/icons/layers';
	import Merge from '@lucide/svelte/icons/merge';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { ImageModel, type Layer } from '../image/image-model.svelte';

	/**
	 * Layers of the active image, top layer first. The highlighted layer is
	 * the one tools paint on; click another to paint there. The eye shows
	 * and hides a layer, dragging a row reorders, double click renames.
	 */
	let {}: PanelProps = $props();
	const app = getApp();

	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof ImageModel ? m : undefined;
	});

	/** Top layer first, as painters expect. */
	const rows = $derived(model ? [...model.layers].reverse() : []);
	const active = $derived(model?.activeLayer);
	const editable = $derived(!!model?.editable);

	let renaming = $state<number | undefined>(undefined);
	let dragging = $state<number | undefined>(undefined);
	/** Index in `rows` the dragged layer would land before (rows.length: at the bottom). */
	let dropAt = $state<number | undefined>(undefined);

	/** Draws a layer's pixels, scaled down, into a thumbnail; again whenever the image changes. */
	function thumbnail(canvas: HTMLCanvasElement, params: { layer: Layer; revision: number }) {
		const draw = ({ layer }: { layer: Layer }) => {
			const source = layer.canvas;
			const scale = Math.min(canvas.width / source.width, canvas.height / source.height);
			const w = Math.max(1, Math.round(source.width * scale));
			const h = Math.max(1, Math.round(source.height * scale));
			const ctx = canvas.getContext('2d')!;
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.imageSmoothingQuality = 'medium';
			ctx.drawImage(source, Math.floor((canvas.width - w) / 2), Math.floor((canvas.height - h) / 2), w, h);
		};
		draw(params);
		return { update: draw };
	}

	function startRename(layer: Layer) {
		if (!editable) return;
		renaming = layer.id;
	}

	function finishRename(layer: Layer, value: string) {
		renaming = undefined;
		model?.renameLayer(layer.id, value);
	}

	function focusSelect(input: HTMLInputElement) {
		input.focus();
		input.select();
	}

	function onDragStart(event: DragEvent, layer: Layer) {
		if (!editable || !event.dataTransfer) return;
		dragging = layer.id;
		event.dataTransfer.effectAllowed = 'move';
		event.dataTransfer.setData('application/x-creacore-layer', String(layer.id));
	}

	function onDragOver(event: DragEvent, index: number) {
		if (dragging === undefined) return;
		event.preventDefault();
		const row = event.currentTarget as HTMLElement;
		const box = row.getBoundingClientRect();
		dropAt = event.clientY > box.top + box.height / 2 ? index + 1 : index;
	}

	function onDrop(event: DragEvent) {
		event.preventDefault();
		const id = dragging;
		const at = dropAt;
		endDrag();
		if (!model || id === undefined || at === undefined) return;
		const from = rows.findIndex((l) => l.id === id);
		// Rows are top first; the stack is bottom first.
		const target = at > from ? at - 1 : at;
		model.moveLayer(id, rows.length - 1 - target);
	}

	function endDrag() {
		dragging = undefined;
		dropAt = undefined;
	}

	function move(step: 1 | -1) {
		if (!model || !active) return;
		model.moveLayer(active.id, model.layers.indexOf(active) + step);
	}

	function onRowKey(event: KeyboardEvent, layer: Layer) {
		if (!model || renaming !== undefined) return;
		const index = rows.indexOf(layer);
		if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
			event.preventDefault();
			const next = rows[index + (event.key === 'ArrowUp' ? -1 : 1)];
			if (!next) return;
			if (event.altKey) model.moveLayer(layer.id, model.layers.indexOf(layer) + (event.key === 'ArrowUp' ? 1 : -1));
			else model.selectLayer(next.id);
			queueMicrotask(() => (document.querySelector(`[data-layer-row="${model.activeId}"]`) as HTMLElement | null)?.focus());
		} else if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			model.selectLayer(layer.id);
		} else if (event.key === 'F2') {
			event.preventDefault();
			startRename(layer);
		}
	}

	const percent = (opacity: number) => Math.round(opacity * 100);
</script>

{#if model && model.loaded}
	<div class="layers">
		<div class="toolbar" role="toolbar" aria-label="Layer actions">
			<IconButton icon={Plus} label="New Layer" shortcut="Ctrl+Shift+L" size={15} disabled={!editable} onclick={() => model.addLayer()} />
			<IconButton icon={Copy} label="Duplicate Layer" size={15} disabled={!editable} onclick={() => model.duplicateLayer()} />
			<IconButton icon={ArrowUp} label="Move Layer Up" size={15} disabled={!editable || !active || model.layers.indexOf(active) === model.layers.length - 1} onclick={() => move(1)} />
			<IconButton icon={ArrowDown} label="Move Layer Down" size={15} disabled={!editable || !active || model.layers.indexOf(active) === 0} onclick={() => move(-1)} />
			<IconButton icon={Merge} label={model.canMergeDown() || !active || model.layers.indexOf(active) === 0 ? 'Merge Down' : 'Merge Down (show both layers first)'} shortcut="Ctrl+E" size={15} disabled={!editable || !model.canMergeDown()} onclick={() => model.mergeDown()} />
			<IconButton icon={Layers} label="Flatten Image (merge all layers)" size={15} disabled={!editable || model.layers.length < 2} onclick={() => model.flatten()} />
			<span class="spacer"></span>
			<IconButton icon={Trash} label="Delete Layer" size={15} disabled={!editable || model.layers.length < 2} onclick={() => model.deleteLayer()} />
		</div>

		{#if active}
			<label class="opacity" title="Opacity of the selected layer">
				<span>Opacity</span>
				<input
					type="range"
					min="0"
					max="100"
					value={percent(active.opacity)}
					disabled={!editable}
					oninput={(e) => model.setLayerOpacity(active.id, +e.currentTarget.value / 100, false)}
					onchange={(e) => model.setLayerOpacity(active.id, +e.currentTarget.value / 100)}
				/>
				<span class="value">{percent(active.opacity)}%</span>
			</label>
		{/if}

		<div class="list" role="listbox" tabindex="-1" aria-label="Layers, top first" ondragleave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dropAt = undefined; }}>
			{#each rows as layer, index (layer.id)}
				{@const selected = layer.id === active?.id}
				<div
					class="row"
					class:selected
					class:hidden={!layer.visible}
					class:dragging={dragging === layer.id}
					class:drop-before={dropAt === index && dragging !== undefined}
					class:drop-after={dropAt === rows.length && index === rows.length - 1 && dragging !== undefined}
					role="option"
					aria-selected={selected}
					tabindex={selected ? 0 : -1}
					data-layer-row={layer.id}
					draggable={editable && renaming !== layer.id}
					title={selected ? `${layer.name}: tools paint on this layer` : `Click to paint on ${layer.name}`}
					onclick={() => model.selectLayer(layer.id)}
					ondblclick={() => startRename(layer)}
					onkeydown={(e) => onRowKey(e, layer)}
					ondragstart={(e) => onDragStart(e, layer)}
					ondragover={(e) => onDragOver(e, index)}
					ondrop={onDrop}
					ondragend={endDrag}
				>
					<button
						type="button"
						class="eye"
						aria-label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}
						title={layer.visible ? 'Hide layer' : 'Show layer'}
						disabled={!editable}
						onclick={(e) => {
							e.stopPropagation();
							model.setLayerVisible(layer.id, !layer.visible);
						}}
					>
						{#if layer.visible}<Eye size={14} />{:else}<EyeOff size={14} />{/if}
					</button>
					<canvas class="thumb" width="40" height="30" use:thumbnail={{ layer, revision: model.revision }}></canvas>
					{#if renaming === layer.id}
						<input
							class="rename"
							value={layer.name}
							aria-label="Layer name"
							use:focusSelect
							onclick={(e) => e.stopPropagation()}
							onkeydown={(e) => {
								e.stopPropagation();
								if (e.key === 'Enter') finishRename(layer, e.currentTarget.value);
								else if (e.key === 'Escape') renaming = undefined;
							}}
							onblur={(e) => finishRename(layer, e.currentTarget.value)}
						/>
					{:else}
						<span class="name">{layer.name}</span>
					{/if}
					{#if layer.opacity < 1}<span class="meta">{percent(layer.opacity)}%</span>{/if}
					{#if selected}<span class="editing" title="Tools paint on this layer"><Pencil size={12} /></span>{/if}
				</div>
			{/each}
		</div>

		<p class="hint">
			{#if model.layers.length === 1}
				The image is one layer. Add a layer to draw on top without changing what is below.
			{:else if model.extension === 'psd' || model.extension === 'psb'}
				The Photoshop file is not changed: saving makes a PNG copy that keeps the layers.
			{:else if model.keepsLayers}
				Saving keeps the layers in the PNG; other apps show the merged image.
			{:else}
				{model.extension.toUpperCase()} files cannot keep layers: saving writes one merged image. Save a layered PNG copy to keep them.
			{/if}
		</p>
	</div>
{:else if model?.error}
	<EmptyState title="No layers">The image could not be read.</EmptyState>
{:else if model}
	<EmptyState title="Loading the image">The layers show once the image is read.</EmptyState>
{:else}
	<EmptyState title="No image selected">Open an image to see its layers.</EmptyState>
{/if}

<style>
	.layers {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 4px 6px;
		border-bottom: 1px solid var(--cc-border);
	}
	.spacer {
		flex: 1;
	}
	.opacity {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		border-bottom: 1px solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.opacity input {
		flex: 1;
		min-width: 0;
		accent-color: var(--cc-accent);
	}
	.opacity .value {
		width: 3.5ch;
		text-align: right;
		color: var(--cc-fg);
		font-variant-numeric: tabular-nums;
	}
	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 0;
	}
	.row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 6px;
		height: 40px;
		margin: 1px 4px;
		padding: 0 6px 0 4px;
		border: 1px solid transparent;
		border-radius: var(--cc-radius-sm);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
		cursor: default;
		user-select: none;
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row:focus-visible {
		outline: 1px solid var(--cc-focus-ring, var(--cc-accent));
		outline-offset: -1px;
	}
	/* The layer tools paint on stands out: accent fill, border and a bar on the left. */
	.row.selected {
		border-color: var(--cc-accent);
		background: var(--cc-accent-muted);
		box-shadow: inset 3px 0 0 var(--cc-accent);
	}
	.row.hidden .thumb,
	.row.hidden .name {
		opacity: 0.45;
	}
	.row.dragging {
		opacity: 0.5;
	}
	.row.drop-before::before,
	.row.drop-after::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		height: 2px;
		background: var(--cc-accent);
	}
	.row.drop-before::before {
		top: -2px;
	}
	.row.drop-after::after {
		bottom: -2px;
	}
	.eye {
		display: grid;
		place-items: center;
		flex: none;
		width: 22px;
		height: 22px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.eye:hover:not(:disabled) {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.row.hidden .eye {
		color: var(--cc-fg-subtle, var(--cc-fg-muted));
	}
	.thumb {
		flex: none;
		width: 40px;
		height: 30px;
		border: 1px solid var(--cc-border);
		border-radius: 2px;
		/* A checkerboard behind transparent pixels. */
		background:
			conic-gradient(#d9d9d9 25%, #ffffff 0 50%, #d9d9d9 0 75%, #ffffff 0) 0 0 / 8px 8px;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row.selected .name {
		font-weight: var(--cc-font-weight-semibold);
	}
	.rename {
		flex: 1;
		min-width: 0;
		padding: 2px 4px;
		border: 1px solid var(--cc-accent);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	.meta {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	.editing {
		display: grid;
		place-items: center;
		color: var(--cc-accent);
	}
	.hint {
		margin: 0;
		padding: 8px 10px;
		border-top: 1px solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		line-height: 1.4;
	}
</style>
