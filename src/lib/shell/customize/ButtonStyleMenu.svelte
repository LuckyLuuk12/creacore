<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { getApp } from '#lib/app/app-context.ts';
	import type { ButtonDisplay } from '#lib/core/customization/customization-service.ts';

	/** Right-click entries: icon, text or both, for the button under the pointer and for all of them. */
	let { target, ids, label }: { target?: { id: string; label: string }; ids: string[]; label: string } = $props();

	const app = getApp();
	const STYLES: { value: ButtonDisplay; label: string }[] = [
		{ value: 'icon', label: 'Icon Only' },
		{ value: 'both', label: 'Icon and Text' },
		{ value: 'text', label: 'Text Only' }
	];
	const buttons = $derived(ids.filter((id) => app.customization.hasButton(id)));
	const one = $derived(target && app.customization.hasButton(target.id) ? target : undefined);
	/** The style all of them share, if they do. */
	const shared = $derived.by(() => {
		const styles = new Set(buttons.map((id) => app.customization.displayOf(id)));
		return styles.size === 1 ? [...styles][0]! : '';
	});
</script>

{#snippet choices(value: string, pick: (style: ButtonDisplay) => void)}
	<ContextMenu.RadioGroup {value} onValueChange={(v) => pick(v as ButtonDisplay)}>
		{#each STYLES as style (style.value)}
			<ContextMenu.RadioItem class="cc-menu-item" value={style.value} closeOnSelect={false}>
				{#snippet children({ checked })}
					<span class="cc-menu-check">{#if checked}&#8226;{/if}</span>
					<span class="cc-menu-label">{style.label}</span>
				{/snippet}
			</ContextMenu.RadioItem>
		{/each}
	</ContextMenu.RadioGroup>
{/snippet}

{#snippet sub(title: string, value: string, pick: (style: ButtonDisplay) => void)}
	<ContextMenu.Sub>
		<ContextMenu.SubTrigger class="cc-menu-item">
			<span class="cc-menu-check"></span>
			<span class="cc-menu-label">{title}</span>
			<ChevronRight size={14} class="cc-menu-chevron" aria-hidden="true" />
		</ContextMenu.SubTrigger>
		<ContextMenu.SubContent class="cc-menu-content" sideOffset={2} align="start" alignOffset={-5}>
			{@render choices(value, pick)}
		</ContextMenu.SubContent>
	</ContextMenu.Sub>
{/snippet}

{#if one}
	{@render sub(`Show "${one.label}" as`, app.customization.displayOf(one.id), (style) => app.customization.setDisplay([one.id], style))}
{/if}
{#if buttons.length > 1 || (buttons.length && !one)}
	{@render sub(`Show All in ${label} as`, shared, (style) => app.customization.setDisplay(buttons, style))}
{/if}
