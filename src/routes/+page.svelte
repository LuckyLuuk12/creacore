<script lang="ts">
	import { onMount } from 'svelte';
	import { Application } from '#lib/app/application.svelte.ts';
	import { provideApp } from '#lib/app/app-context.ts';
	import { builtinModules } from '#lib/app/modules.ts';
	import { windowInfo } from '#lib/app/native.ts';
	import AppShell from '#lib/shell/AppShell.svelte';

	const app = new Application({ modules: builtinModules, window: windowInfo() });
	provideApp(app);

	onMount(() => {
		app.start().catch(() => {
			// Already recorded in app.startupError and the log.
		});
		return () => app.dispose();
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
