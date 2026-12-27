<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import { getApp } from '#lib/app/app-context.ts';
	import { evaluateWhen } from '#lib/core/context/when.ts';
	import type { StatusBarItem } from '#lib/core/statusbar/status-bar-registry.ts';
	import ContainerMenu from './customize/ContainerMenu.svelte';
	import CustomizableZone from './customize/CustomizableZone.svelte';

	const app = getApp();

	type Entry = StatusBarItem & { zone: string; label: string };
	const items = $derived(
		(['left', 'right'] as const).flatMap((side) =>
			app.statusBar
				.items(side)
				.filter((item) => evaluateWhen(item.when, app.context))
				.map((item): Entry => ({ ...item, zone: `statusbar.${side}`, label: item.name ?? item.id }))
		)
	);
	const arrangement = $derived(app.customization.arrange('statusbar', items));
	const zone = (id: string) => arrangement.find((a) => a.zone.id === id);
</script>

{#snippet entry(item: Entry)}
	{@const text = item.text()}
	{@const Icon = item.icon}
	{#if (text || Icon) && (item.command || item.run)}
		<button type="button" class="item" title={item.tooltip?.()} onclick={() => (item.run ? item.run() : app.run(item.command!, ...(item.args ?? [])))}>
			{#if Icon}<Icon size={13} aria-hidden="true" />{/if}{#if text}<span>{text}</span>{/if}
		</button>
	{:else if text || Icon}
		<span class="item" title={item.tooltip?.() ?? (text.length > 60 ? text : undefined)}>
			{#if Icon}<Icon size={13} aria-hidden="true" />{/if}{#if text}<span>{text}</span>{/if}
		</span>
	{/if}
{/snippet}

{#snippet hideStatusBar()}
	<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('workbench.toggleStatusBar')}>
		<span class="cc-menu-check"></span>
		<span class="cc-menu-label">Hide Status Bar</span>
	</ContextMenu.Item>
{/snippet}

<ContainerMenu group="statusbar" label="Status Bar" {arrangement} extra={hideStatusBar}>
	<footer class="statusbar" aria-label="Status bar">
		{#each ['statusbar.left', 'statusbar.right'] as id (id)}
			{@const a = zone(id)}
			{#if a}<CustomizableZone zone={id} group="statusbar" items={a.visible as Entry[]} item={entry} class="side" />{/if}
		{/each}
	</footer>
</ContainerMenu>

<style>
	.statusbar {
		display: flex;
		align-items: stretch;
		justify-content: space-between;
		height: 100%;
		padding: 0 var(--cc-space-2);
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-statusbar);
	}
	.statusbar :global(.side) {
		gap: 1px;
		min-width: 0;
	}
	.item {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-1);
		height: 100%;
		padding: 0 var(--cc-space-2);
		border: none;
		background: transparent;
		color: inherit;
		font-size: inherit;
		white-space: nowrap;
	}
	/* A long message is cut off; pointing at it shows the rest. */
	.item span {
		max-width: 60ch;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	button.item:hover {
		background: var(--cc-bg-statusbar-hover);
	}
</style>
