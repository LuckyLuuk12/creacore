<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ContextMenu } from 'bits-ui';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ButtonStyleMenu from './ButtonStyleMenu.svelte';
	import TutorialItem from './TutorialItem.svelte';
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
		spaces = false,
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
		/** Whether empty spaces can be put between the items. */
		spaces?: boolean;
		class?: string;
	} = $props();

	const app = getApp();
	let targetId = $state<string | undefined>();

	const allItems = $derived(arrangement.flatMap((a) => [...a.visible, ...a.unused, ...a.hidden].map((item) => ({ item, zone: a.zone }))));
	const target = $derived(allItems.find((e) => e.item.id === targetId));
	const targetIndex = $derived(target ? arrangement.find((a) => a.zone.id === target.zone.id)!.visible.findIndex((i) => i.id === targetId) : -1);
	const targetCount = $derived(target ? arrangement.find((a) => a.zone.id === target.zone.id)!.visible.length : 0);
	const vertical = $derived((orientation ?? target?.zone.orientation) === 'vertical');

	const hidden = $derived(arrangement.flatMap((a) => a.hidden));
	const few = $derived(hidden.length <= 4 ? hidden : []);

	const SIZES = [
		{ label: 'Small', size: 8 },
		{ label: 'Medium', size: 16 },
		{ label: 'Large', size: 40 }
	];
	/** The zone that was clicked in when no item was. */
	let zoneId = $state<string>();
	function addSpace(after: boolean) {
		const ids = target ? arrangement.find((a) => a.zone.id === target.zone.id)!.visible.map((i) => i.id) : [];
		const zone = target?.zone.id ?? zoneId ?? arrangement[0]?.zone.id;
		if (zone) app.customization.addSpace(zone, target ? (after ? ids[targetIndex + 1] : target.item.id) : undefined);
	}

	function onContextMenu(event: MouseEvent) {
		zoneId = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-zone]')?.dataset.zone;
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
				{#if target.item.space}
					{@const { id, space } = target.item}
					<ContextMenu.Item class="cc-menu-item" onSelect={() => app.customization.removeSpace(id)}>
						<span class="cc-menu-check"></span>
						<span class="cc-menu-label">Remove Space</span>
					</ContextMenu.Item>
					{#each SIZES as s (s.size)}
						<ContextMenu.CheckboxItem class="cc-menu-item" checked={space.size === s.size} onCheckedChange={() => app.customization.changeSpace(id, { size: s.size })}>
							<span class="cc-menu-check">{#if space.size === s.size}<Check size={14} aria-hidden="true" />{/if}</span>
							<span class="cc-menu-label">{s.label} Space</span>
						</ContextMenu.CheckboxItem>
					{/each}
					<ContextMenu.CheckboxItem class="cc-menu-item" checked={space.line} onCheckedChange={(line) => app.customization.changeSpace(id, { line })}>
						<span class="cc-menu-check">{#if space.line}<Check size={14} aria-hidden="true" />{/if}</span>
						<span class="cc-menu-label">Line in the Space</span>
					</ContextMenu.CheckboxItem>
				{:else}
					<ContextMenu.Item class="cc-menu-item" disabled={target.item.locked} onSelect={() => app.customization.setHidden(target.item.id, true)}>
						<span class="cc-menu-check"></span>
						<span class="cc-menu-label">Hide "{target.item.label}"</span>
					</ContextMenu.Item>
				{/if}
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
			{#if spaces}
				{#if target}
					<ContextMenu.Item class="cc-menu-item" onSelect={() => addSpace(false)}>
						<span class="cc-menu-check"></span>
						<span class="cc-menu-label">Add Space {vertical ? 'Above' : 'Before'}</span>
					</ContextMenu.Item>
				{/if}
				<ContextMenu.Item class="cc-menu-item" onSelect={() => addSpace(true)}>
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Add Space{target ? (vertical ? ' Below' : ' After') : ''}</span>
				</ContextMenu.Item>
			{/if}
			<ButtonStyleMenu target={target?.item.space ? undefined : target?.item} ids={arrangement.flatMap((a) => a.visible.filter((i) => !i.space).map((i) => i.id))} {label} />
			{#if target && !target.item.space}<TutorialItem id={target.item.id} />{/if}
			{#if target}<ContextMenu.Separator class="cc-menu-separator" />{/if}
			<ContextMenu.Sub>
				<ContextMenu.SubTrigger class="cc-menu-item">
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Show in {label}</span>
					<ChevronRight size={14} class="cc-menu-chevron" aria-hidden="true" />
				</ContextMenu.SubTrigger>
				<ContextMenu.SubContent class="cc-menu-content" sideOffset={2} align="start" alignOffset={-5}>
					{#each allItems.filter((e) => !e.item.space) as { item } (item.id)}
						<ContextMenu.CheckboxItem
							class="cc-menu-item"
							checked={!app.customization.isHidden(item.id) || !!item.locked}
							disabled={item.locked}
							closeOnSelect={false}
							onCheckedChange={(checked) => app.customization.setHidden(item.id, !checked)}
						>
							{#snippet children({ checked })}
								<span class="cc-menu-check">{#if checked}<Check size={14} aria-hidden="true" />{/if}</span>
								<span class="cc-menu-label">{item.label}{#if item.unused && !app.customization.isAlways(item.id)}<small> ({item.unused})</small>{/if}</span>
							{/snippet}
						</ContextMenu.CheckboxItem>
					{/each}
				</ContextMenu.SubContent>
			</ContextMenu.Sub>
			{#if arrangement.some((a) => a.unused.length) || (target && app.customization.isAlways(target.item.id))}
				<ContextMenu.Sub>
					<ContextMenu.SubTrigger class="cc-menu-item">
						<span class="cc-menu-check"></span>
						<span class="cc-menu-label">Always Show</span>
						<ChevronRight size={14} class="cc-menu-chevron" aria-hidden="true" />
					</ContextMenu.SubTrigger>
					<ContextMenu.SubContent class="cc-menu-content" sideOffset={2} align="start" alignOffset={-5}>
						{#each allItems.filter((e) => app.customization.isAlways(e.item.id) || arrangement.some((a) => a.unused.includes(e.item))) as { item } (item.id)}
							<ContextMenu.CheckboxItem class="cc-menu-item" checked={app.customization.isAlways(item.id)} closeOnSelect={false} onCheckedChange={(always) => app.customization.setAlways(item.id, always)}>
								{#snippet children({ checked })}
									<span class="cc-menu-check">{#if checked}<Check size={14} aria-hidden="true" />{/if}</span>
									<span class="cc-menu-label">{item.label}{#if item.unused}<small> ({item.unused})</small>{/if}</span>
								{/snippet}
							</ContextMenu.CheckboxItem>
						{/each}
					</ContextMenu.SubContent>
				</ContextMenu.Sub>
			{/if}
			<!-- A few at hand; more of them are in "Show in" only. -->
			{#each few as hidden (hidden.id)}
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
	small {
		margin-left: 6px;
		color: var(--cc-fg-subtle);
	}
</style>
