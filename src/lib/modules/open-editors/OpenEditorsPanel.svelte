<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import DocumentIcon from '#lib/components/ui/DocumentIcon.svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';

	let {}: PanelProps = $props();
	const app = getApp();

	const views = $derived(
		app.editorArea.viewIds
			.map((viewId) => ({ viewId, document: app.editorArea.documentOfView(viewId) }))
			.filter((v) => v.document)
	);
</script>

<div class="open-editors" role="list" aria-label="Open editors">
	{#each views as { viewId, document } (viewId)}
		{@const type = app.editors.get(document!.typeId)}
		<div
			class="row"
			class:active={viewId === app.editorArea.activeViewId}
			role="listitem"
			title={document!.resource ?? document!.title}
		>
			<button class="open" type="button" onclick={() => app.editorArea.activate(viewId)}>
				<DocumentIcon document={document!} size={15} />
				<span class="title">{document!.title}</span>
				<span class="type">{type?.label}</span>
			</button>
			{#if document!.dirty}<span class="dirty" aria-label="unsaved changes"></span>{/if}
			<button class="close" type="button" aria-label={`Close ${document!.title}`} onclick={() => app.editorArea.closeView(viewId)}>
				<X size={13} aria-hidden="true" />
			</button>
		</div>
	{:else}
		<EmptyState title="No open editors">Use the command palette (Ctrl+Shift+P) to create or open something.</EmptyState>
	{/each}
</div>

<style>
	.open-editors {
		padding: var(--cc-space-1) 0;
		height: 100%;
		overflow: auto;
	}
	.row {
		display: flex;
		align-items: center;
		height: 24px;
		padding-right: var(--cc-space-1);
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row.active {
		background: var(--cc-bg-selected);
	}
	.open {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: 100%;
		padding: 0 var(--cc-space-2) 0 var(--cc-space-4);
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
		text-align: left;
	}
	.open :global(svg) {
		color: var(--cc-fg-muted);
		flex: none;
	}
	.title {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.type {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		white-space: nowrap;
	}
	.dirty {
		width: 7px;
		height: 7px;
		margin-right: var(--cc-space-1);
		border-radius: 50%;
		background: var(--cc-fg-muted);
	}
	.close {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		visibility: hidden;
	}
	.row:hover .close,
	.row.active .close {
		visibility: visible;
	}
	.close:hover {
		background: var(--cc-bg-active);
		color: var(--cc-fg);
	}
</style>
