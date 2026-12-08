<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { materialIconUrl } from '#lib/core/icons/material-icons.ts';
	import { fileIcon, folderIcon } from '#lib/core/icons/minimal-icons.ts';

	interface Props {
		/** File or folder name (a path also works; only the last part is used). */
		name: string;
		folder?: boolean;
		expanded?: boolean;
		size?: number;
	}

	/** File type icon following the `workbench.iconTheme` setting. */
	let { name, folder = false, expanded = false, size = 16 }: Props = $props();
	const app = getApp();
	const theme = $derived(app.settings.get('workbench.iconTheme'));
	const base = $derived(name.split(/[\\/]/).pop() ?? name);
	const url = $derived(
		theme === 'material' ? materialIconUrl({ name: base, folder, expanded, light: app.theme.current.kind === 'light' }) : undefined
	);
	const Icon = $derived(folder ? folderIcon(expanded) : fileIcon(base));
</script>

{#if theme === 'none'}
	<span class="spacer" style:width="{size}px" aria-hidden="true"></span>
{:else if url}
	<img class="file-icon" src={url} alt="" width={size} height={size} draggable="false" />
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
</style>
