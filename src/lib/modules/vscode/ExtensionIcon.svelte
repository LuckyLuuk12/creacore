<script lang="ts">
	import Blocks from '@lucide/svelte/icons/blocks';
	import { readFile } from './registry';

	/** An extension's icon: a registry URL, or a file of an installed extension. */
	let { url, installedId, path, size = 36 }: { url?: string; installedId?: string; path?: string; size?: number } = $props();

	let local = $state<string | undefined>();
	let failed = $state(false);

	$effect(() => {
		failed = false;
		if (url || !installedId || !path) return;
		let objectUrl: string | undefined;
		let cancelled = false;
		readFile(installedId, path)
			.then((bytes) => {
				if (cancelled) return;
				const type = path.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : path.toLowerCase().endsWith('.jpg') ? 'image/jpeg' : 'image/png';
				objectUrl = URL.createObjectURL(new Blob([bytes.slice()], { type }));
				local = objectUrl;
			})
			.catch(() => (failed = true));
		return () => {
			cancelled = true;
			if (objectUrl) URL.revokeObjectURL(objectUrl);
			local = undefined;
		};
	});

	const src = $derived(url ?? local);
</script>

<span class="icon" style:width={`${size}px`} style:height={`${size}px`}>
	{#if src && !failed}
		<img {src} alt="" loading="lazy" onerror={() => (failed = true)} />
	{:else}
		<Blocks size={size * 0.6} aria-hidden="true" />
	{/if}
</span>

<style>
	.icon {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--cc-fg-subtle);
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
</style>
