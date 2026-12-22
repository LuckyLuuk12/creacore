<script lang="ts" module>
	import type { Component } from 'svelte';
	import { readFile } from './registry';

	const cache = new Map<string, Promise<string | undefined>>();

	/** A picture of an installed extension as a data address (read once). */
	export function extensionPicture(id: string, path: string): Promise<string | undefined> {
		const key = `${id}:${path}`;
		let found = cache.get(key);
		if (!found) {
			const type = /\.svg$/i.test(path) ? 'image/svg+xml' : /\.jpe?g$/i.test(path) ? 'image/jpeg' : 'image/png';
			found = readFile(id, path)
				.then((bytes) => {
					let text = '';
					for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
					return `data:${type};base64,${btoa(text)}`;
				})
				.catch(() => undefined);
			cache.set(key, found);
		}
		return found;
	}

	/** An extension's picture as an icon component, for commands and panels. */
	export function pictureIcon(id: string, light: string, dark: string): Component {
		return ((anchor: never, props: Record<string, unknown>) => ExtensionFileIcon(anchor, { ...props, id, light, dark })) as unknown as Component;
	}
	import ExtensionFileIcon from './ExtensionFileIcon.svelte';
</script>

<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';

	/** A picture from an extension's folder, for the light or dark theme. */
	let { id, light, dark, size = 16 }: { id: string; light: string; dark: string; size?: number } = $props();
	const app = getApp();
	const path = $derived(app.theme.current.kind === 'light' ? light : dark);
	let src = $state<string>();
	$effect(() => {
		const wanted = path;
		void extensionPicture(id, wanted).then((s) => wanted === path && (src = s));
	});
</script>

{#if src}<img {src} width={size} height={size} alt="" />{:else}<span style:width="{size}px" style:height="{size}px"></span>{/if}

<style>
	img,
	span {
		display: inline-block;
		flex: none;
		object-fit: contain;
	}
</style>
