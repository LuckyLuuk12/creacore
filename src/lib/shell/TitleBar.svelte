<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { compactLayout } from '#lib/core/platform/compact.svelte.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { isMacPlatform, revealInFileManager } from '#lib/app/native.ts';
	import { basename, dirname } from '#lib/core/paths/paths.ts';
	import Copy from '@lucide/svelte/icons/copy';
	import Check from '@lucide/svelte/icons/check';
	import MenuBar from './MenuBar.svelte';
	import WindowControls from './WindowControls.svelte';

	/**
	 * Top row of the window. With the custom title bar (the default) the menu
	 * bar is merged into the window frame: the empty space drags the window,
	 * double-clicking it maximizes, and the window controls sit on the right
	 * (macOS keeps its own traffic lights on the left).
	 */
	const app = getApp();
	const custom = $derived(app.settings.get('window.titleBar') !== 'native');
	const desktop = isTauri();
	const mac = isMacPlatform();
	const activeDocument = $derived(app.editorArea.activeDocument);
	const folder = $derived(app.project.name);
	const path = $derived(activeDocument?.resource);
	const separator = $derived(path?.includes('\\') ? '\\' : '/');

	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	async function copyPath() {
		if (!path) return;
		await navigator.clipboard.writeText(path);
		copied = true;
		clearTimeout(copiedTimer);
		copiedTimer = setTimeout(() => (copied = false), 1200);
	}

	function reveal() {
		if (path) revealInFileManager(path).catch((error: unknown) => app.reportError(error, 'Could not show the file'));
	}
</script>

<header class="titlebar" class:compact={compactLayout.active} class:custom class:mac={desktop && custom && mac} data-tauri-drag-region={custom || undefined}>
	<MenuBar />
	<div class="title" class:hidden={compactLayout.active} data-tauri-drag-region={custom || undefined} title={activeDocument?.resource}>
		{#if custom}
			{#if path}
				<button type="button" class="path" title={desktop ? 'Show in file manager' : path} onclick={reveal}>
					<span class="dir"><bdi dir="ltr">{dirname(path)}{separator}</bdi></span><span class="name">{basename(path)}</span>{#if activeDocument?.dirty}<span class="dirty"> •</span>{/if}
				</button>
				<button type="button" class="copy" title={copied ? 'Copied' : 'Copy path'} aria-label="Copy path" onclick={copyPath}>
					{#if copied}<Check size={13} aria-hidden="true" />{:else}<Copy size={13} aria-hidden="true" />{/if}
				</button>
			{:else}
				<span class="document" data-tauri-drag-region>{activeDocument ? `${activeDocument.title}${activeDocument.dirty ? ' •' : ''}` : 'CreaCore'}</span>
				{#if folder}<span class="workspace" data-tauri-drag-region title={app.project.root}>{folder}</span>{/if}
			{/if}
		{/if}
	</div>
	{#if desktop && custom && !mac}
		<WindowControls />
	{/if}
</header>

<style>
	.titlebar {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(0, 1fr) auto;
		align-items: center;
		height: 100%;
		background: var(--cc-bg-titlebar);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		user-select: none;
	}
	.titlebar :global(.menubar-area) {
		grid-column: 1;
		min-width: 0;
	}
	/* Phones: the logo on the left, the menu button on the right. */
	.titlebar.compact :global(.menubar-area) {
		grid-column: 1 / -1;
	}
	/* Phones: no room for the document title next to the menus. */
	.title.hidden {
		display: none;
	}
	.titlebar.mac {
		padding-left: 72px;
	}
	.title {
		grid-column: 2;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-1);
		min-width: 0;
		padding: 0 var(--cc-space-4);
		overflow: hidden;
		font-size: var(--cc-font-size-sm);
		white-space: nowrap;
	}
	.document {
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--cc-fg);
	}
	.path {
		display: flex;
		min-width: 0;
		padding: 2px 6px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	.path:hover {
		background: var(--cc-bg-hover);
	}
	.path:hover .name {
		text-decoration: underline;
	}
	/* The folder part gives way first, cut from the start so the file name stays. */
	.dir {
		overflow: hidden;
		color: var(--cc-fg-subtle);
		text-overflow: ellipsis;
		direction: rtl;
	}
	.name {
		flex: none;
	}
	.dirty {
		flex: none;
		color: var(--cc-fg-muted);
	}
	.copy {
		display: grid;
		flex: none;
		place-items: center;
		width: 22px;
		height: 22px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-subtle);
		cursor: pointer;
	}
	.copy:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.workspace {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.titlebar > :global(.window-controls) {
		grid-column: 4;
	}
</style>
