<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ContextMenu } from 'bits-ui';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ButtonStyleMenu from './ButtonStyleMenu.svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import type { CustomizableItem, ZoneArrangement } from '#lib/core/customization/customization-service.ts';

	/**
	 * Right-click menu of a customizable container. Offers actions for the
	 * item under the pointer (hide, move) and a checklist of every item of
	 * the container, so hidden items can always be shown again.
	 */
	let {
		group,
		label,
		arrangement,
		children,
		extra,
		orientation,
		class: className = ''
	}: {
		group: string;
		label: string;
		arrangement: ZoneArrangement<CustomizableItem>[];
		children: Snippet;
		/** Additional container-level items rendered before "Reset". */
		extra?: Snippet;
		/** Overrides the zones' axis, for containers that can change it. */
		orientation?: 'horizontal' | 'vertical';
		class?: string;
	} = $props();

	const app = getApp();
	let targetId = $state<string | undefined>();

	const allItems = $derived(arrangement.flatMap((a) => [...a.visible, ...a.hidden].map((item) => ({ item, zone: a.zone }))));
	const target = $derived(allItems.find((e) => e.item.id === targetId));
	const targetIndex = $derived(target ? arrangement.find((a) => a.zone.id === target.zone.id)!.visible.findIndex((i) => i.id === targetId) : -1);
	const targetCount = $derived(target ? arrangement.find((a) => a.zone.id === target.zone.id)!.visible.length : 0);
	const vertical = $derived((orientation ?? target?.zone.orientation) === 'vertical');

	function onContextMenu(event: MouseEvent) {
		const element = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-item-id]');
		targetId = element?.dataset.itemId;
	}
</script>

<ContextMenu.Root>
	<ContextMenu.Trigger class="cc-container-trigger {className}" oncontextmenu={onContextMenu}>
		{@render children()}
	</ContextMenu.Trigger>
	<ContextMenu.Portal>
		<ContextMenu.Content class="cc-menu-content">
			{#if target}
				<ContextMenu.Item class="cc-menu-item" disabled={target.item.locked} onSelect={() => app.customization.setHidden(target.item.id, true)}>
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Hide "{target.item.label}"</span>
				</ContextMenu.Item>
				<ContextMenu.Item
					class="cc-menu-item"
					disabled={targetIndex <= 0}
					onSelect={() => app.customization.moveBy(target.item.id, target.zone.id, -1)}
				>
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">{vertical ? 'Move Up' : 'Move Left'}</span>
				</ContextMenu.Item>
				<ContextMenu.Item
					class="cc-menu-item"
					disabled={targetIndex < 0 || targetIndex >= targetCount - 1}
					onSelect={() => app.customization.moveBy(target.item.id, target.zone.id, 1)}
				>
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">{vertical ? 'Move Down' : 'Move Right'}</span>
				</ContextMenu.Item>
				{#each arrangement.filter((a) => a.zone.id !== target.zone.id) as other (other.zone.id)}
					<ContextMenu.Item class="cc-menu-item" onSelect={() => app.customization.move(target.item.id, other.zone.id)}>
						<span class="cc-menu-check"></span>
						<span class="cc-menu-label">Move to {other.zone.label}</span>
					</ContextMenu.Item>
				{/each}
			{/if}
			<ButtonStyleMenu target={target?.item} ids={arrangement.flatMap((a) => a.visible.map((i) => i.id))} {label} />
			{#if target}<ContextMenu.Separator class="cc-menu-separator" />{/if}
			<ContextMenu.Sub>
				<ContextMenu.SubTrigger class="cc-menu-item">
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Show in {label}</span>
					<ChevronRight size={14} class="cc-menu-chevron" aria-hidden="true" />
				</ContextMenu.SubTrigger>
				<ContextMenu.SubContent class="cc-menu-content" sideOffset={2} align="start" alignOffset={-5}>
					{#each allItems as { item } (item.id)}
						<ContextMenu.CheckboxItem
							class="cc-menu-item"
							checked={!app.customization.isHidden(item.id) || !!item.locked}
							disabled={item.locked}
							closeOnSelect={false}
							onCheckedChange={(checked) => app.customization.setHidden(item.id, !checked)}
						>
							{#snippet children({ checked })}
								<span class="cc-menu-check">{#if checked}<Check size={14} aria-hidden="true" />{/if}</span>
								<span class="cc-menu-label">{item.label}</span>
							{/snippet}
						</ContextMenu.CheckboxItem>
					{/each}
				</ContextMenu.SubContent>
			</ContextMenu.Sub>
			{#each arrangement.flatMap((a) => a.hidden) as hidden (hidden.id)}
				<ContextMenu.Item class="cc-menu-item" onSelect={() => app.customization.setHidden(hidden.id, false)}>
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Show "{hidden.label}"</span>
				</ContextMenu.Item>
			{/each}
			<ContextMenu.Separator class="cc-menu-separator" />
			{#if extra}{@render extra()}{/if}
			<ContextMenu.Item class="cc-menu-item" disabled={!app.customization.isCustomized(group)} onSelect={() => app.customization.reset(group)}>
				<span class="cc-menu-check"></span>
				<span class="cc-menu-label">Reset {label}</span>
			</ContextMenu.Item>
		</ContextMenu.Content>
	</ContextMenu.Portal>
</ContextMenu.Root>

<style>
	:global(.cc-container-trigger) {
		display: contents;
	}
</style>
