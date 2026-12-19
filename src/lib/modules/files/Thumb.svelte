<script lang="ts">
	import { thumbnailKind, thumbnailUrl } from '#lib/app/thumbnails.ts';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';

	/** A file or folder icon; pictures and videos get a preview once scrolled into view. */
	let { name, path, folder, size, version }: { name: string; path: string; folder: boolean; size: number; version?: number } = $props();

	let element = $state<HTMLElement>();
	let url = $state<string>();
	const previewable = $derived(!folder && !!thumbnailKind(path));

	$effect(() => {
		if (!previewable || !element) return;
		let current = true;
		url = undefined;
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((e) => e.isIntersecting)) return;
			observer.disconnect();
			void thumbnailUrl(path, version).then((u) => {
				if (current) url = u;
			});
		});
		observer.observe(element);
		return () => {
			current = false;
			observer.disconnect();
		};
	});
</script>

<span class="thumb" bind:this={element} style:width="{size}px" style:height="{size}px">
	{#if url}
		<img src={url} alt="" draggable="false" />
	{:else}
		<FileIcon {name} {folder} size={Math.round(size * 0.8)} />
	{/if}
</span>

<style>
	.thumb {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
	}
	img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
		border-radius: 3px;
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--cc-fg) 14%, transparent);
	}
</style>
