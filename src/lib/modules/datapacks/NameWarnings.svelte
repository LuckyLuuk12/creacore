<script lang="ts">
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { diagnostics } from '#lib/modules/text-files/code/features.svelte.ts';

	/** What the check found in this file, for views where nothing can be underlined. */
	let { path }: { path: string | undefined } = $props();
	const found = $derived.by(() => {
		void diagnostics.version;
		return path ? [...new Set(diagnostics.get(path).filter((d) => d.source === 'datapack').map((d) => d.message))] : [];
	});
</script>

{#if found.length}
	<ul>
		{#each found.slice(0, 8) as message (message)}<li><TriangleAlert size={13} />{message}</li>{/each}
		{#if found.length > 8}<li>And {found.length - 8} more, in the source.</li>{/if}
	</ul>
{/if}

<style>
	ul {
		display: grid;
		gap: 4px;
		margin: 0 0 12px;
		padding: 8px 10px;
		border: 1px solid color-mix(in srgb, var(--cc-warning) 45%, transparent);
		border-radius: 8px;
		font-size: var(--cc-font-size-sm);
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	li :global(svg) {
		flex: none;
		color: var(--cc-warning);
	}
</style>
