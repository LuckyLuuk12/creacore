<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { chosenType, parseIconRef, type IconRef } from '#lib/core/icons/collections.ts';
	import { drawnIcons } from '#lib/core/icons/drawn.svelte.ts';
	import { materialIcons } from '#lib/core/icons/material.svelte.ts';
	import { fileIcon, folderIcon } from '#lib/core/icons/minimal-icons.ts';
	import { ownIcons } from '#lib/core/icons/own-icons.svelte.ts';

	interface Props {
		/** File or folder name (a path also works; only the last part is used). */
		name?: string;
		folder?: boolean;
		expanded?: boolean;
		size?: number;
		/** Shows this icon, whatever the settings say. */
		icon?: IconRef;
		/** Shows this collection instead of the one in the settings. */
		collection?: string;
		/** Loads the picture once it scrolls into view, for long lists. */
		lazy?: boolean;
	}

	/** File type icon following the `workbench.iconTheme` setting, and the icons set by hand. */
	let { name = '', folder = false, expanded = false, size = 16, icon, collection, lazy = false }: Props = $props();
	const app = getApp();
	const theme = $derived(collection ?? app.settings.get('workbench.iconTheme'));
	const base = $derived(name.split(/[\\/]/).pop() ?? name);
	const light = $derived(app.theme.current.kind === 'light');

	/** Undefined while a collection loads, null when there is no picture. */
	function urlOf(ref: IconRef): string | null | undefined {
		const parsed = parseIconRef(ref);
		if (!parsed) return null;
		if (parsed.from === 'own') return ownIcons(app.storage).url(parsed.id) ?? null;
		if (parsed.from === 'material' || parsed.from === 'material-gray') {
			const material = materialIcons();
			return material && (material.materialIconFile(parsed.id) ?? null);
		}
		const drawn = drawnIcons();
		return drawn && drawn.drawnUrl(parsed.from, parsed.id);
	}

	const chosen = $derived.by(() => {
		if (icon) return icon;
		if (folder || collection) return undefined;
		const icons = app.settings.get('workbench.fileIcons');
		const type = chosenType(base, icons);
		return type && icons[type];
	});
	const chosenUrl = $derived(chosen ? urlOf(chosen) : null);
	const themeUrl = $derived.by(() => {
		if (theme === 'none' || theme === 'minimal') return null;
		if (theme === 'material' || theme === 'material-gray') {
			const material = materialIcons();
			return material && (material.materialIconUrl({ name: base, folder, expanded, light }) ?? null);
		}
		const drawn = drawnIcons();
		return drawn && drawn.drawnUrl(theme as 'pages', drawn.drawnId({ name: base, folder, expanded }));
	});
	const url = $derived(chosenUrl === null ? themeUrl : chosenUrl);
	const gray = $derived(chosenUrl ? chosen!.startsWith('material-gray:') : theme === 'material-gray');
	const Icon = $derived(folder ? folderIcon(expanded) : fileIcon(base));
</script>

{#if url}
	<img class="file-icon" class:gray src={url} alt="" width={size} height={size} loading={lazy ? 'lazy' : undefined} draggable="false" />
{:else if url === undefined || theme === 'none'}
	<span class="spacer" style:width="{size}px" aria-hidden="true"></span>
{:else}
	<Icon {size} class="file-icon" aria-hidden="true" />
{/if}

<style>
	.file-icon,
	.spacer {
		flex: none;
	}
	img {
		display: block;
		object-fit: contain;
	}
	.gray {
		filter: grayscale(1);
	}
</style>
