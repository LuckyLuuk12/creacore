<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, children }: { title: string; children?: Snippet } = $props();
</script>

<div class="empty">
	<div class="title">{title}</div>
	{#if children}<div class="body">{@render children()}</div>{/if}
</div>

<style>
	.empty {
		padding: var(--cc-space-5) var(--cc-space-4);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-sm);
		text-align: center;
	}
	.title {
		color: var(--cc-fg-muted);
		margin-bottom: var(--cc-space-1);
	}
</style>
