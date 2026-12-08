<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { isMacPlatform } from '#lib/app/native.ts';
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
</script>

<header class="titlebar" class:custom class:mac={desktop && custom && mac} data-tauri-drag-region={custom || undefined}>
	<MenuBar />
	<div class="title" data-tauri-drag-region={custom || undefined} title={activeDocument?.resource}>
		{#if custom}
			<span class="document" data-tauri-drag-region>{activeDocument ? `${activeDocument.title}${activeDocument.dirty ? ' •' : ''}` : 'CreaCore'}</span>
			{#if folder}<span class="workspace" data-tauri-drag-region title={app.project.root}>{folder}</span>{/if}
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
		background: var(--cc-bg-chrome);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		user-select: none;
	}
	.titlebar :global(.menubar-area) {
		grid-column: 1;
		min-width: 0;
	}
	.titlebar.mac {
		padding-left: 72px;
	}
	.title {
		grid-column: 2;
		display: flex;
		align-items: baseline;
		justify-content: center;
		gap: var(--cc-space-3);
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
	.workspace {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.titlebar > :global(.window-controls) {
		grid-column: 4;
	}
</style>
