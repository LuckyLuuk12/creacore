<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { getApp } from '#lib/app/app-context.ts';
	import { evaluateWhen } from '#lib/core/context/when.ts';
	import { isSubmenu, type MenuEntry } from '#lib/core/menus/menu-registry.ts';
	import MenuEntries from './MenuEntries.svelte';

	/**
	 * Renders the items of a registered menu (recursively for submenus). Uses
	 * the shared Bits UI menu primitives, so it works inside both the menubar
	 * and dropdown menus.
	 */
	let { menu }: { menu: string } = $props();
	const app = getApp();

	const visible = (entry: MenuEntry) =>
		evaluateWhen(entry.when, app.context) && (isSubmenu(entry) ? hasVisibleItems(entry.submenu) : app.commands.isAvailable(entry.command));

	function hasVisibleItems(menuId: string): boolean {
		return app.menus.groupedItems(menuId).some((group) => group.some(visible));
	}

	const groups = $derived(app.menus.groupedItems(menu).map((g) => g.filter(visible)).filter((g) => g.length));
</script>

{#each groups as group, groupIndex (groupIndex)}
	{#if groupIndex > 0}<DropdownMenu.Separator class="cc-menu-separator" />{/if}
	{#each group as entry (isSubmenu(entry) ? `sub:${entry.submenu}` : `cmd:${entry.command}:${entry.title ?? ''}`)}
		{#if isSubmenu(entry)}
			<DropdownMenu.Sub>
				<DropdownMenu.SubTrigger class="cc-menu-item">
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">{entry.title}</span>
					<ChevronRight size={14} class="cc-menu-chevron" aria-hidden="true" />
				</DropdownMenu.SubTrigger>
				<DropdownMenu.SubContent class="cc-menu-content" sideOffset={2} align="start" alignOffset={-5}>
					<MenuEntries menu={entry.submenu} />
				</DropdownMenu.SubContent>
			</DropdownMenu.Sub>
		{:else}
			{@const command = app.commands.get(entry.command)}
			{@const toggled = entry.toggled ? evaluateWhen(entry.toggled, app.context) : undefined}
			<DropdownMenu.Item
				class="cc-menu-item"
				disabled={!app.commands.isEnabled(entry.command)}
				onSelect={() => app.run(entry.command, ...(entry.args ?? []))}
			>
				<span class="cc-menu-check">
					{#if toggled}<Check size={14} aria-label="checked" />{/if}
				</span>
				<span class="cc-menu-label">{entry.title ?? command?.title ?? entry.command}</span>
				{#if app.keybindings.labelFor(entry.command)}
					<span class="cc-menu-shortcut">{app.keybindings.labelFor(entry.command)}</span>
				{/if}
			</DropdownMenu.Item>
		{/if}
	{/each}
{/each}
