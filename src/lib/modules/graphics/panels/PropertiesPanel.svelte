<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { dirname } from '#lib/core/paths/paths.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { ImageModel } from '../image/image-model.svelte';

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
		const edits = steps ? `${model.index} of ${steps} steps${model.dirty ? ', unsaved' : ''}` : '';
		const ratio = model.width && model.height ? (model.width / model.height).toFixed(3) : '';
		return [
			['Dimensions', model.width ? `${model.outputWidth} × ${model.outputHeight} px` : 'Loading…'],
			['Aspect ratio', ratio],
			['Pixels', model.width ? `${((model.width * model.height) / 1e6).toFixed(2)} MP` : ''],
			['Format', `${model.extension.toUpperCase()}${model.vector ? ' (vector)' : ''}`],
			['File size', model.bytes ? bytes(model.bytes) : ''],
			['Saving', model.vector ? 'View only (vector)' : model.writable ? 'Saves back to this format' : 'Read only format'],
			['Canvas', model.transparent ? 'Transparent' : 'White (saved flattened)'],
			['History', edits || 'No edits'],
			['Folder', dirname(model.path)]
		].filter(([, value]) => value);
	});
</script>

{#if model}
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
