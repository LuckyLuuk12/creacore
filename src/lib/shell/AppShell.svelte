<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import Workbench from '#lib/workspace/components/Workbench.svelte';
	import TitleBar from './TitleBar.svelte';
	import Toolbar from './Toolbar.svelte';
	import StatusBar from './StatusBar.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import Toasts from './Toasts.svelte';
	import DialogHost from './DialogHost.svelte';

	const app = getApp();
	const toolbarVisible = $derived(app.settings.get('workbench.toolbar.visible'));
	const toolbarPosition = $derived(app.settings.get('workbench.toolbar.position'));
	const statusBarVisible = $derived(app.settings.get('workbench.statusBar.visible'));
</script>

<!--
	Rows: title bar (with the menu bar), optional horizontal toolbar, the
	body, the status bar. A vertical toolbar is a column of the body, on the
	left (default, like an activity bar) or on the right.
-->
<div class="shell">
	<div class="titlebar-row"><TitleBar /></div>
	{#if toolbarVisible && toolbarPosition === 'top'}
		<div class="toolbar-row"><Toolbar /></div>
	{/if}
	<div class="body" class:toolbar-right={toolbarPosition === 'right'}>
		{#if toolbarVisible && toolbarPosition !== 'top'}
			<nav class="toolbar-column" aria-label="Toolbar"><Toolbar /></nav>
		{/if}
		<main class="workbench-area">
			<Workbench />
		</main>
	</div>
	{#if statusBarVisible}
		<div class="statusbar-row"><StatusBar /></div>
	{/if}
</div>

<CommandPalette />
<DialogHost />
<Toasts />

<style>
	.shell {
		display: flex;
		flex-direction: column;
		height: 100vh;
		width: 100vw;
		background: var(--cc-bg-app);
	}
	.titlebar-row {
		flex: none;
		height: var(--cc-size-menubar);
	}
	.toolbar-row {
		flex: none;
		height: var(--cc-size-toolbar);
		background: var(--cc-bg-chrome);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.body {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.body.toolbar-right {
		flex-direction: row-reverse;
	}
	.toolbar-column {
		flex: none;
		width: var(--cc-size-activitybar);
		background: var(--cc-bg-chrome);
		border-right: var(--cc-border-width) solid var(--cc-border);
	}
	.toolbar-right .toolbar-column {
		border-right: none;
		border-left: var(--cc-border-width) solid var(--cc-border);
	}
	.workbench-area {
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
	}
	.statusbar-row {
		flex: none;
		height: var(--cc-size-statusbar);
		background: var(--cc-bg-chrome);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
</style>
