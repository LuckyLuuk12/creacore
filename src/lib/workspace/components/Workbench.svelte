<script lang="ts">
	import { onMount } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';

	const app = getApp();
	let container: HTMLDivElement;

	onMount(() => {
		const startup = app.settings.get('workbench.startupWorkspace');
		try {
			app.attachWorkbench(container, startup && startup !== 'last' ? startup : undefined);
		} catch (error) {
			app.reportError(error, 'The workbench could not be created');
		}
	});
</script>

<div class="workbench" bind:this={container}></div>

<style>
	.workbench {
		width: 100%;
		height: 100%;
		overflow: hidden;
	}
	.workbench :global(.cc-editor-area-slot),
	.workbench :global(.cc-editor-area) {
		width: 100%;
		height: 100%;
	}
	.workbench :global(.cc-dock-content) {
		width: 100%;
		height: 100%;
		overflow: hidden;
	}
	.workbench :global(.cc-dock-content--error) {
		padding: var(--cc-space-4);
		color: var(--cc-danger);
	}
	.workbench :global(.cc-dock-tab) {
		height: 100%;
	}
</style>
