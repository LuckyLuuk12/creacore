<script lang="ts">
	import { thumbnailUrl } from '#lib/app/thumbnails.ts';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';

	/** A file's icon, replaced by a tiny preview once one is ready. */
	let { path, name, version }: { path: string; name: string; version?: number } = $props();

	let url = $state<string>();
	$effect(() => {
		let current = true;
		url = undefined;
		void thumbnailUrl(path, version).then((u) => {
			if (current) url = u;
		});
		return () => {
			current = false;
		};
	});
</script>

{#if url}
	<img src={url} alt="" draggable="false" />
{:else}
	<FileIcon {name} size={16} />
{/if}

<style>
	img {
		width: 16px;
		height: 16px;
		object-fit: cover;
		border-radius: 3px;
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--cc-fg) 14%, transparent);
	}
</style>
