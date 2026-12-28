<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { dirname } from '#lib/core/paths/paths.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import Crop from '@lucide/svelte/icons/crop';
	import { ImageModel } from '../image/image-model.svelte';
	import ResizePanel from '../image/ResizePanel.svelte';
	import { paintState } from '../paint-state.svelte';

	/** Properties of the active image: size, format, file and pending edits. */
	let {}: PanelProps = $props();
	const app = getApp();

	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof ImageModel ? m : undefined;
	});

	function bytes(n: number): string {
		if (n < 1024) return `${n} B`;
		const units = ['KB', 'MB', 'GB'];
		let value = n / 1024;
		let unit = 0;
		while (value >= 1024 && unit < units.length - 1) {
			value /= 1024;
			unit++;
		}
		return `${value.toFixed(1)} ${units[unit]}`;
	}

	const rows = $derived.by(() => {
		if (!model) return [];
		const steps = model.steps.length;
		const edits = steps ? t(`${model.index} of ${steps} steps`) + (model.dirty ? t(', unsaved') : '') : '';
		const ratio = model.width && model.height ? (model.width / model.height).toFixed(3) : '';
		return [
			['Aspect ratio', ratio],
			['Pixels', model.width ? `${((model.width * model.height) / 1e6).toFixed(2)} MP` : ''],
			['Format', `${model.extension.toUpperCase()}${model.vector ? ' (vector)' : ''}`],
			['File size', model.bytes ? bytes(model.bytes) : ''],
			['Saving', model.vector ? 'View only (vector)' : model.writable ? 'Saves back to this format' : 'Read only format'],
			['Canvas', model.transparent ? 'Transparent' : 'White (saved flattened)'],
			['Layers', model.layers.length > 1 ? `${model.layers.length}${model.keepsLayers ? ', kept when saved' : ', merged when saved'}` : ''],
			['History', edits || 'No edits'],
			['Folder', dirname(model.path)]
		].filter(([, value]) => value);
	});
</script>

{#if model}
	{#if model.editable}
		<section class="size">
			<h3>Size</h3>
			{#key model}
				<ResizePanel {model} />
			{/key}
			<button type="button" class="crop" title="Crop tool (C)" onclick={() => paintState.current?.update({ tool: 'crop' })}><Crop size={13} /> Crop…</button>
		</section>
	{:else}
		<p class="dims">{model.width ? `${model.outputWidth} × ${model.outputHeight} px` : 'Loading…'}</p>
	{/if}
	<dl class="props">
		{#each rows as [label, value] (label)}
			<dt>{label}</dt>
			<dd title={value}>{value}</dd>
		{/each}
	</dl>
	{#if model.error}<p class="error">{model.error}</p>{/if}
{:else}
	<EmptyState title="No image selected">Open an image to see its properties.</EmptyState>
{/if}

<style>
	.size {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px;
		border-bottom: 1px solid var(--cc-border);
	}
	h3 {
		margin: 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.crop {
		display: inline-flex;
		align-self: flex-start;
		align-items: center;
		gap: 4px;
		padding: 3px 10px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
	}
	.crop:hover {
		background: var(--cc-bg-hover);
	}
	.dims {
		margin: 0;
		padding: 10px 12px 0;
		font-size: var(--cc-font-size-sm);
	}
	.props {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 6px 12px;
		margin: 0;
		padding: 10px 12px;
		font-size: var(--cc-font-size-sm, 12px);
	}
	dt {
		color: var(--cc-text-muted);
	}
	dd {
		margin: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		user-select: text;
	}
	.error {
		padding: 0 12px;
		color: var(--cc-danger, #e5484d);
		font-size: 12px;
	}
</style>
