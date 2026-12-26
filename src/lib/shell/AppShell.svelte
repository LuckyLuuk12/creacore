<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { installBack } from '#lib/core/platform/back.ts';
	import { compactLayout } from '#lib/core/platform/compact.svelte.ts';
	import Workbench from '#lib/workspace/components/Workbench.svelte';
	import TitleBar from './TitleBar.svelte';
	import Toolbar from './Toolbar.svelte';
	import StatusBar from './StatusBar.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import Toasts from './Toasts.svelte';
	import DialogHost from './DialogHost.svelte';
	import Tooltips from './Tooltips.svelte';

	const app = getApp();

	// The phone's back button and the mouse's back button.
	$effect(() => installBack());
	const toolbarVisible = $derived(app.settings.get('workbench.toolbar.visible'));
	/** The phone layout puts the toolbar at the bottom, as a tab bar within thumb reach. */
	const compact = $derived(compactLayout.active);
	const typing = $derived(compact && compactLayout.keyboard);
	const toolbarPosition = $derived(compact ? 'bottom' : app.settings.get('workbench.toolbar.position'));
	/** Phones in "pages" mode: the title bar names the open file, the tab bar goes. */
	const pages = $derived(compact && app.settings.get('workbench.phoneTabs') !== 'tabs');
	const statusBarVisible = $derived(app.settings.get('workbench.statusBar.visible'));
</script>

<!--
	Rows: title bar (with the menu bar), optional horizontal toolbar, the
	body, the status bar. A vertical toolbar is a column of the body, on the
	left (default, like an activity bar) or on the right.
-->
<div class="shell" class:compact class:pages>
	<div class="titlebar-row"><TitleBar /></div>
	{#if toolbarVisible && toolbarPosition === 'top'}
		<div class="toolbar-row"><Toolbar /></div>
	{/if}
	<div class="body" class:toolbar-right={toolbarPosition === 'right'}>
		{#if toolbarVisible && (toolbarPosition === 'left' || toolbarPosition === 'right')}
			<nav class="toolbar-column" aria-label="Toolbar"><Toolbar /></nav>
		{/if}
		<main class="workbench-area">
			<Workbench />
		</main>
	</div>
	{#if toolbarVisible && toolbarPosition === 'bottom' && !typing}
		<nav class="toolbar-row bottom" aria-label="Toolbar"><Toolbar /></nav>
	{/if}
	{#if statusBarVisible && !typing}
		<div class="statusbar-row"><StatusBar /></div>
	{/if}
</div>

<CommandPalette />
<DialogHost />
<Toasts />
<Tooltips />

<style>
	.shell {
		display: flex;
		flex-direction: column;
		height: 100%;
		width: 100%;
		background: var(--cc-bg-app);
	}
	.titlebar-row {
		flex: none;
		height: var(--cc-size-menubar);
	}
	.compact .titlebar-row {
		height: 52px;
	}
	.pages :global(.cc-editor-dock .dv-tabs-and-actions-container) {
		display: none;
	}
	.toolbar-row.bottom {
		height: 52px;
		border-bottom: none;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.toolbar-row {
		flex: none;
		height: var(--cc-size-toolbar);
		background: var(--cc-bg-toolbar);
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
		/* Wider when buttons show their text. */
		min-width: var(--cc-size-activitybar);
		background: var(--cc-bg-toolbar);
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
		background: var(--cc-bg-statusbar);
	}
</style>
