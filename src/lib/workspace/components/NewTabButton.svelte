<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import { getApp } from '#lib/app/app-context.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';

	/** The "+" after an editor group's tabs: opens a New Tab page in that group. */
	const app = getApp();
	const label = $derived(app.keybindings.labelFor('workbench.newTab'));
</script>

{#if app.commands.isAvailable('workbench.newTab')}
	<Hideable id="editor.newTab" label="New Tab Button">
		<button type="button" class="new-tab" title={label ? `New Tab (${label})` : 'New Tab'} aria-label="New Tab" onclick={() => app.run('workbench.newTab')}>
			<Plus size={15} aria-hidden="true" />
		</button>
	</Hideable>
{/if}

<style>
	.new-tab {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 100%;
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-fg-muted);
		cursor: pointer;
	}
	.new-tab:hover {
		color: var(--cc-fg);
		background: var(--cc-bg-hover);
	}
	.new-tab:focus-visible {
		outline: 1px solid var(--cc-focus);
		outline-offset: -1px;
	}
</style>
