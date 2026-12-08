<script lang="ts">
	import AppWindow from '@lucide/svelte/icons/app-window';
	import Star from '@lucide/svelte/icons/star';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';

	/** One folder in a recent or favourites list: open, star, open in a new window, remove. */
	let { folder, removable = true, height = 30 }: { folder: string; removable?: boolean; height?: number } = $props();
	const app = getApp();

	const current = $derived(!!app.project.root && samePath(app.project.root, folder));
	const starred = $derived(app.project.isFavorite(folder));
</script>

<li class="folder-row" class:current style:height="{height}px">
	<button type="button" class="open" title={current ? `${folder} (open)` : `Open ${folder}`} onclick={() => app.run('workspace.openFolder', folder)}>
		<FileIcon name={basename(folder)} folder size={15} />
		<span class="name">{basename(folder)}</span>
		<span class="path">{dirname(folder)}</span>
	</button>
	<span class="actions" class:pinned={starred}>
		<span class="star" class:on={starred}>
			<IconButton
				icon={Star}
				label={starred ? 'Remove from Favourites' : 'Add to Favourites'}
				size={14}
				active={starred}
				onclick={() => app.project.toggleFavorite(folder)}
			/>
		</span>
		<span class="more">
			<IconButton icon={AppWindow} label="Open in New Window" size={14} onclick={() => app.run('workspace.openFolderInNewWindow', folder)} />
			{#if removable}
				<IconButton icon={X} label="Remove from Recent" size={14} onclick={() => app.project.removeRecent(folder)} />
			{/if}
		</span>
	</span>
</li>

<style>
	.folder-row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
		padding: 0 var(--cc-space-2);
		border-radius: var(--cc-radius-sm);
	}
	.folder-row:hover,
	.folder-row:focus-within {
		background: var(--cc-bg-hover);
	}
	.open {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
		height: 100%;
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-md);
		text-align: left;
	}
	.open:hover .name {
		color: var(--cc-accent);
	}
	.current .name {
		font-weight: var(--cc-font-weight-semibold);
	}
	.name {
		flex-shrink: 0;
		max-width: 60%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.path {
		overflow: hidden;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-sm);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.actions {
		display: flex;
		flex-shrink: 0;
	}
	/* The actions appear on hover; a filled star always shows. */
	.star,
	.more {
		display: flex;
		opacity: 0;
	}
	.star.on {
		opacity: 1;
	}
	.star.on :global(svg) {
		fill: currentColor;
	}
	.folder-row:hover .star,
	.folder-row:hover .more,
	.folder-row:focus-within .star,
	.folder-row:focus-within .more {
		opacity: 1;
	}
</style>
