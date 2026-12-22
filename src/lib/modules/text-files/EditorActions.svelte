<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { evaluateWhen } from '#lib/core/context/when.ts';
	import { isSubmenu, type MenuItem } from '#lib/core/menus/menu-registry.ts';

	/** Buttons other modules and extensions add for the open file (the `editor/title` menu). */
	let { viewId }: { viewId: string } = $props();
	const app = getApp();
	const items = $derived(
		app.menus
			.groupedItems('editor/title')
			.flat()
			.filter((e): e is MenuItem => !isSubmenu(e) && evaluateWhen(e.when, app.context) && app.commands.isAvailable(e.command))
			// Extensions often add one command to both the title and its run menu, which are one bar here.
			.filter((e, i, all) => all.findIndex((other) => other.command === e.command) === i)
	);
</script>

{#each items as item (item.command)}
	{@const command = app.commands.get(item.command)}
	{@const Icon = command?.icon}
	{@const title = item.title ?? command?.title ?? item.command}
	<button type="button" class="action" {title} aria-label={title} disabled={!app.commands.isEnabled(item.command)} onclick={() => app.run(item.command, ...(item.args ?? [viewId]))}>
		{#if Icon}<Icon size={13} aria-hidden="true" />{:else}{title}{/if}
	</button>
{/each}

<style>
	.action {
		display: inline-flex;
		align-items: center;
		max-width: 180px;
		padding: 0 2px;
		overflow: hidden;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: inherit;
		font: inherit;
		white-space: nowrap;
		text-overflow: ellipsis;
		cursor: pointer;
	}
	.action:hover:not(:disabled) {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.action:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>
