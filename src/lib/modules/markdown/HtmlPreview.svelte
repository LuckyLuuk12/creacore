<script lang="ts">
	import { basename } from '#lib/core/paths/paths.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { onDestroy } from 'svelte';

	/**
	 * Live preview of an HTML page as it is typed. In the desktop app the
	 * page is served from its folder (the `preview` URL scheme), so relative
	 * styles, scripts and pictures load; it runs in a sandboxed frame that
	 * cannot reach the app, open windows or start other programs. The browser preview shows the text alone.
	 */
	let { text, path, reloadKey = 0 }: { text: string; path: string | undefined; reloadKey?: number } = $props();

	const id = `p${Math.random().toString(36).slice(2, 10)}`;
	let src = $state<string>();
	let srcdoc = $state<string>();
	let version = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let first = true;

	async function show(html: string) {
		if (!isTauri() || !path) {
			srcdoc = html;
			return;
		}
		const { invoke, convertFileSrc } = await import('#lib/core/platform/backend.ts');
		await invoke('html_preview_set', { id, path, html });
		// Built by hand: convertFileSrc would encode the slashes, and relative links need real folders.
		const base = convertFileSrc('', 'preview');
		src = `${base}${id}/${encodeURIComponent(basename(path))}?v=${++version}`;
	}

	$effect(() => {
		const html = text;
		void reloadKey;
		clearTimeout(timer);
		// Scripts restart on every reload, so typing waits for a pause.
		timer = setTimeout(() => void show(html), first ? 0 : 400);
		first = false;
	});

	onDestroy(() => {
		clearTimeout(timer);
		if (isTauri()) void import('#lib/core/platform/backend.ts').then(({ invoke }) => invoke('html_preview_close', { id }).catch(() => undefined));
	});
</script>

<div class="html-preview">
	{#if src}
		<iframe title="Page preview" {src} sandbox="allow-scripts allow-forms allow-modals"></iframe>
	{:else if srcdoc !== undefined}
		<iframe title="Page preview" {srcdoc} sandbox="allow-scripts allow-forms allow-modals"></iframe>
	{/if}
</div>

<style>
	.html-preview {
		height: 100%;
		background: #fff;
	}

	iframe {
		width: 100%;
		height: 100%;
		border: none;
		display: block;
		background: #fff;
	}
</style>
