<script lang="ts">
	import '#lib/styles/tokens.css';
	import '#lib/styles/base.css';
	import '#lib/workspace/dockview/vendor/dockview.css';
	import '#lib/workspace/dockview/dockview-theme.css';
	import '#lib/shell/menu.css';
	import { page } from '$app/state';
	import AppHost from '#lib/app/AppHost.svelte';
	import { isSitePath, restoreAppTitle } from '#lib/site/bridge.ts';

	let { children } = $props();

	/**
	 * The app lives here rather than in a page, so it keeps running while the
	 * website (`/site`) covers it. Opened straight at the website (a link to
	 * the web version's docs), it starts only once the person goes to the app.
	 */
	const onSite = $derived(isSitePath(page.url.pathname));
	let started = $state(!isSitePath(page.url.pathname));
	$effect(() => {
		if (onSite) return;
		started = true;
		restoreAppTitle();
	});
</script>

{#if started}
	<div class="app-host" class:hidden={onSite} inert={onSite} aria-hidden={onSite}>
		<AppHost />
	</div>
{/if}
{@render children()}

<style>
	.app-host {
		display: contents;
	}
	.app-host.hidden {
		display: none;
	}
</style>
