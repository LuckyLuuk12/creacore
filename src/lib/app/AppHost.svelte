<script lang="ts">
	import { onMount } from 'svelte';
	import { Application } from '#lib/app/application.svelte.ts';
	import { provideApp } from '#lib/app/app-context.ts';
	import { builtinModules } from '#lib/app/modules.ts';
	import { showWindow, windowInfo } from '#lib/app/native.ts';
	import { installedPlugins } from '#lib/modules/plugin-host/index.ts';
	import AppShell from '#lib/shell/AppShell.svelte';
	import { setRunningApp } from '#lib/site/bridge.ts';

	/**
	 * The application itself. The root layout keeps it alive while the website
	 * (`/site`) is shown, so open editors and unsaved work are still there on
	 * the way back.
	 */
	const app = new Application({ modules: builtinModules, installed: installedPlugins, window: windowInfo() });
	provideApp(app);

	onMount(() => {
		setRunningApp(app);
		// The window appears once the workbench is drawn; a slow start shows
		// the "Starting" screen after a moment rather than nothing.
		const ready = app.events.on('app:ready', () => showWindow());
		const late = setTimeout(showWindow, 1500);
		app.start().catch(() => {
			// Already recorded in app.startupError and the log; the error needs a visible window.
			showWindow();
		});
		return () => {
			setRunningApp(undefined);
			ready.dispose();
			clearTimeout(late);
			app.dispose();
		};
	});
</script>

{#if app.ready}
	<AppShell />
{:else if app.startupError}
	<div class="startup startup--error" role="alert">
		<h1>CreaCore could not start</h1>
		<pre>{app.startupError}</pre>
	</div>
{:else}
	<div class="startup" aria-busy="true">Starting…</div>
{/if}

<style>
	.startup {
		display: grid;
		place-items: center;
		height: 100vh;
		color: var(--cc-fg-subtle);
	}
	.startup--error {
		place-items: center;
		align-content: center;
		color: var(--cc-fg);
	}
	.startup--error pre {
		color: var(--cc-danger);
		user-select: text;
		-webkit-user-select: text;
	}
</style>
