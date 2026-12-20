<script lang="ts">
	import { Menubar } from 'bits-ui';
	import { getApp } from '#lib/app/app-context.ts';
	import { evaluateWhen } from '#lib/core/context/when.ts';
	import { isSubmenu, type MenuEntry } from '#lib/core/menus/menu-registry.ts';
	import ContainerMenu from './customize/ContainerMenu.svelte';
	import CustomizableZone from './customize/CustomizableZone.svelte';
	import MenuEntries from './MenuEntries.svelte';
	import BrandMenu from './BrandMenu.svelte';
	import { HoverMenus } from './hover-menus.svelte.ts';
	import PhoneMenu from './PhoneMenu.svelte';
	import PhoneTabs from './PhoneTabs.svelte';
	import { compactLayout } from '#lib/core/platform/compact.svelte.ts';

	const app = getApp();
	/** Shared with the CreaCore card, so hovering moves between all title bar menus. */
	const menus = new HoverMenus();
	const barValue = () => (menus.open.startsWith('menu.') ? menus.open : '');

	// A top-level menu is shown only if it has at least one visible item.
	function hasItems(menuId: string): boolean {
		const visible = (entry: MenuEntry): boolean =>
			evaluateWhen(entry.when, app.context) &&
			(isSubmenu(entry) ? hasItems(entry.submenu) : app.commands.isAvailable(entry.command));
		return app.menus.groupedItems(menuId).some((group) => group.some(visible));
	}

	type Entry = { id: string; label: string; zone: string };
	const items = $derived(
		app.menus
			.menus()
			.filter((m) => hasItems(m.id))
			.map((m): Entry => ({ id: `menu.${m.id}`, label: m.title, zone: 'menubar' }))
	);
	const arrangement = $derived(app.customization.arrange('menubar', items));
	const visible = $derived(arrangement[0]?.visible ?? []);
</script>

{#snippet menu(entry: Entry)}
	<Menubar.Menu value={entry.id}>
		<Menubar.Trigger
			class="menubar-trigger"
			onpointerenter={(e: PointerEvent) => e.pointerType === 'mouse' && menus.enter(entry.id)}
			onpointerleave={() => menus.leave()}
			onpointerdowncapture={(e: PointerEvent) => menus.press(entry.id, e)}
			onclickcapture={(e: MouseEvent) => menus.click(e)}>{entry.label}</Menubar.Trigger
		>
		<Menubar.Portal>
			<Menubar.Content class="cc-menu-content" align="start" sideOffset={2}>
				<MenuEntries menu={entry.id.slice('menu.'.length)} />
			</Menubar.Content>
		</Menubar.Portal>
	</Menubar.Menu>
{/snippet}

<ContainerMenu group="menubar" label="Menu Bar" {arrangement}>
	<div class="menubar-area" class:compact={compactLayout.active}>
		<BrandMenu {menus} />
		{#if compactLayout.active}
			<!-- Phones: the open file and how many are open, as in a phone browser; the menus as a full-screen sheet. -->
			<PhoneTabs />
			<PhoneMenu />
		{:else}
			<Menubar.Root class="menubar" aria-label="Application menu" bind:value={barValue, (v) => menus.change(barValue(), v)}>
				<CustomizableZone zone="menubar" group="menubar" items={visible} item={menu} />
			</Menubar.Root>
		{/if}
	</div>
</ContainerMenu>

<style>
	.menubar-area {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: 100%;
		padding: 0 var(--cc-space-2);
	}
	/* Phones: the logo only, the room goes to the open file. */
	.menubar-area.compact :global(.cc-brand-name) {
		display: none;
	}
	:global(.menubar) {
		display: flex;
		align-items: center;
		height: 100%;
	}
	:global(.menubar-trigger) {
		height: 22px;
		padding: 0 var(--cc-space-3);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
	}
	:global(.menubar-trigger:hover),
	:global(.menubar-trigger[data-state='open']) {
		background: var(--cc-bg-active);
	}
</style>
