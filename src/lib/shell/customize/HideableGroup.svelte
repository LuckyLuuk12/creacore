<script lang="ts">
	import type { Snippet } from 'svelte';
	import { untrack } from 'svelte';
	import { ContextMenu } from 'bits-ui';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { getApp } from '#lib/app/app-context.ts';
	import ButtonStyleMenu from './ButtonStyleMenu.svelte';
	import TutorialItem from './TutorialItem.svelte';
	import { setHideableGroup } from './hideable-context';

	/**
	 * A row of buttons or controls whose items (each wrapped in a Hideable)
	 * can be hidden: right-click offers "Hide" for the item under the
	 * pointer, a checklist to show items again, and Reset. Text fields keep
	 * their own right-click menu.
	 */
	let { group, label, children }: { group: string; label: string; children: Snippet } = $props();

	const app = getApp();
	setHideableGroup(untrack(() => group));

	let targetId = $state<string | undefined>();
	let disabled = $state(false);
	const items = $derived(app.customization.hideablesOf(group));
	const target = $derived(items.find((i) => i.id === targetId));

	function onContextMenu(event: MouseEvent) {
		const element = event.target as HTMLElement | null;
		// Fields keep the browser's cut, copy and paste menu; areas with their own right-click opt out.
		disabled = !!element?.closest('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable=true], [data-no-hide-menu]');
		// The item belongs to this group, not to a group nested inside it.
		const item = element?.closest<HTMLElement>('[data-hide-id]');
		targetId = item && item.closest('[data-hide-group]')?.getAttribute('data-hide-group') === group ? item.dataset.hideId : undefined;
	}
</script>

<ContextMenu.Root>
	<ContextMenu.Trigger class="cc-hideable-group" data-hide-group={group} {disabled} oncontextmenucapture={onContextMenu}>
		{@render children()}
	</ContextMenu.Trigger>
	<ContextMenu.Portal>
		<ContextMenu.Content class="cc-menu-content">
			{#if target}
				<ContextMenu.Item class="cc-menu-item" onSelect={() => app.customization.setHidden(target.id, true)}>
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Hide "{target.label}"</span>
				</ContextMenu.Item>
			{/if}
			<ButtonStyleMenu {target} ids={items.filter((i) => !i.hidden).map((i) => i.id)} {label} />
			<TutorialItem id={target?.id ?? group} />
			<ContextMenu.Separator class="cc-menu-separator" />
			<ContextMenu.Sub>
				<ContextMenu.SubTrigger class="cc-menu-item">
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Show in {label}</span>
					<ChevronRight size={14} class="cc-menu-chevron" aria-hidden="true" />
				</ContextMenu.SubTrigger>
				<ContextMenu.SubContent class="cc-menu-content" sideOffset={2} align="start" alignOffset={-5}>
					{#each items as item (item.id)}
						<ContextMenu.CheckboxItem
							class="cc-menu-item"
							checked={!item.hidden}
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
			<ContextMenu.Item class="cc-menu-item" disabled={!app.customization.hideablesCustomized(group)} onSelect={() => app.customization.resetHideables(group)}>
				<span class="cc-menu-check"></span>
				<span class="cc-menu-label">Reset {label}</span>
			</ContextMenu.Item>
		</ContextMenu.Content>
	</ContextMenu.Portal>
</ContextMenu.Root>

<style>
	:global(.cc-hideable-group) {
		display: contents;
	}
</style>
