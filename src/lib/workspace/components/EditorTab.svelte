<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import DocumentIcon from '#lib/components/ui/DocumentIcon.svelte';
	import type { EditorDocument } from '../documents/document-service.svelte';

	interface Props {
		document: EditorDocument | undefined;
		viewId: string;
		onClose: () => void;
	}

	let { document, onClose }: Props = $props();

	const title = $derived(document?.title ?? 'Unavailable');
	const dirty = $derived(document?.dirty ?? false);

	function onAuxClick(event: MouseEvent) {
		if (event.button === 1) {
			event.preventDefault();
			onClose();
		}
	}
</script>

<div class="tab" class:dirty title={document?.resource ?? title} onauxclick={onAuxClick} role="presentation">
	{#if document}<span class="icon"><DocumentIcon {document} /></span>{/if}
	<span class="title">{title}</span>
	<button
		class="close"
		type="button"
		aria-label={dirty ? `Close ${title} (unsaved changes)` : `Close ${title}`}
		title={dirty ? 'Unsaved changes. Close' : 'Close'}
		onpointerdown={(e) => e.stopPropagation()}
		onclick={(e) => {
			e.stopPropagation();
			onClose();
		}}
	>
		<span class="dot" aria-hidden="true"></span>
		<X size={14} aria-hidden="true" />
	</button>
</div>

<style>
	.tab {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: 100%;
		padding: 0 var(--cc-space-1) 0 var(--cc-space-4);
		font-size: var(--cc-font-size-sm);
		white-space: nowrap;
	}
	.icon {
		display: flex;
		margin-left: calc(-1 * var(--cc-space-1));
		color: var(--cc-fg-muted);
	}
	.title {
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 220px;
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
	.close > :global(*) {
		grid-area: 1 / 1;
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--cc-fg-muted);
		display: none;
	}
	.close :global(svg) {
		display: block;
	}
	.close:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	:global(.dv-tab:hover) .close,
	:global(.dv-active-tab) .close {
		visibility: visible;
	}
	.dirty .close {
		visibility: visible;
	}
	.dirty .close .dot {
		display: block;
	}
	.dirty .close :global(svg) {
		display: none;
	}
	.dirty .close:hover .dot {
		display: none;
	}
	.dirty .close:hover :global(svg) {
		display: block;
	}
</style>
