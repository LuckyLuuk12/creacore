<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { getApp } from '#lib/app/app-context.ts';
	import { evaluateWhen } from '#lib/core/context/when.ts';
	import { isSubmenu, type MenuEntry } from '#lib/core/menus/menu-registry.ts';
	import ContextMenuEntries from './ContextMenuEntries.svelte';

	/**
	 * Items of a registered menu inside a right-click menu. `args` are passed
	 * to every command before the item's own arguments, so contributed
	 * commands learn what was right-clicked (for example a file path).
	 */
	let { menu, args = [] }: { menu: string; args?: unknown[] } = $props();
	const app = getApp();

	const visible = (entry: MenuEntry) =>
		evaluateWhen(entry.when, app.context) && (isSubmenu(entry) ? hasVisibleItems(entry.submenu) : app.commands.isAvailable(entry.command));

	function hasVisibleItems(menuId: string): boolean {
		return app.menus.groupedItems(menuId).some((group) => group.some(visible));
	}

	const groups = $derived(app.menus.groupedItems(menu).map((g) => g.filter(visible)).filter((g) => g.length));
</script>

{#each groups as group, groupIndex (groupIndex)}
	{#if groupIndex > 0}<ContextMenu.Separator class="cc-menu-separator" />{/if}
	{#each group as entry (isSubmenu(entry) ? `sub:${entry.submenu}` : `cmd:${entry.command}:${entry.title ?? ''}`)}
		{#if isSubmenu(entry)}
			<ContextMenu.Sub>
				<ContextMenu.SubTrigger class="cc-menu-item">
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">{entry.title}</span>
					<ChevronRight size={14} class="cc-menu-chevron" aria-hidden="true" />
				</ContextMenu.SubTrigger>
				<ContextMenu.SubContent class="cc-menu-content" sideOffset={2} align="start" alignOffset={-5}>
					<ContextMenuEntries menu={entry.submenu} {args} />
				</ContextMenu.SubContent>
			</ContextMenu.Sub>
		{:else}
			{@const command = app.commands.get(entry.command)}
			<ContextMenu.Item
				class="cc-menu-item"
				disabled={!app.commands.isEnabled(entry.command)}
				onSelect={() => app.run(entry.command, ...args, ...(entry.args ?? []))}
			>
				<span class="cc-menu-check"></span>
				<span class="cc-menu-label">{entry.title ?? command?.title ?? entry.command}</span>
				{#if app.keybindings.labelFor(entry.command)}
					<span class="cc-menu-shortcut">{app.keybindings.labelFor(entry.command)}</span>
				{/if}
			</ContextMenu.Item>
		{/if}
	{/each}
{/each}
