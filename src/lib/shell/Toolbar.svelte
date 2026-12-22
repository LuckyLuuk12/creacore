<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import Command from '@lucide/svelte/icons/command';
	import { ContextMenu } from 'bits-ui';
	import { getApp } from '#lib/app/app-context.ts';
	import { compactLayout } from '#lib/core/platform/compact.svelte.ts';
	import { ContextKeys } from '#lib/core/context/context-key-service.ts';
	import { evaluateWhen } from '#lib/core/context/when.ts';
	import type { ToolbarItem } from '#lib/core/toolbar/toolbar-registry.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import ButtonPlace from './customize/ButtonPlace.svelte';
	import ContainerMenu from './customize/ContainerMenu.svelte';
	import CustomizableZone from './customize/CustomizableZone.svelte';
	import { setToolbarOrientation } from './toolbar-context';

	const app = getApp();

	const position = $derived(app.settings.get('workbench.toolbar.position'));
	// The phone layout shows the toolbar as a tab bar at the bottom.
	const orientation = $derived(position === 'top' || compactLayout.active ? 'horizontal' : 'vertical');
	setToolbarOrientation(() => orientation);

	/** Why there is no use for a button here now; one whose panel is open stays. */
	const unused = (i: ToolbarItem) =>
		i.needs && app.settings.get('workbench.toolbar.hideUnused') && !evaluateWhen(i.needs, app.context) && !(i.toggled && evaluateWhen(i.toggled, app.context)) ? (i.needsText ?? 'no use here') : undefined;
	const items = $derived(
		app.toolbar
			.items()
			// The phone's simple mode keeps only the file explorer, viewer and app essentials.
			.filter((i) => (i.simple || app.context.get(ContextKeys.simpleMode) !== true) && evaluateWhen(i.when, app.context) && (!i.command || app.commands.isAvailable(i.command)))
			.map((i) => ({ ...i, unused: unused(i) }))
	);
	/** First the buttons that are always of use, then a space, then those for what is in this folder. */
	const arrangement = $derived(
		app.customization.arrange(
			'toolbar',
			compactLayout.active
				? items
				: [
						...items.filter((i) => !i.situational),
						app.customization.builtinSpace('space.situational', 'toolbar', 'toolbar.start', 16),
						...items.filter((i) => i.situational),
						...app.customization.spacesOf('toolbar')
					]
		)
	);
	const zone = (id: string) => arrangement.find((a) => a.zone.id === id);

	const positions = [
		{ value: 'left', label: 'Left' },
		{ value: 'right', label: 'Right' },
		{ value: 'top', label: 'Top' }
	] as const;
</script>

{#snippet render(entry: ToolbarItem)}
	<ButtonPlace id={entry.id} label={entry.label}>
		{#if entry.component}
			{@const Widget = entry.component}
			<Widget />
		{:else if entry.command}
			{@const command = app.commands.get(entry.command)}
			<IconButton
				icon={entry.icon ?? command?.icon ?? Command}
				label={entry.label}
				size={orientation === 'vertical' ? 20 : 16}
				active={!!entry.toggled && evaluateWhen(entry.toggled, app.context)}
				shortcut={app.keybindings.labelFor(entry.command)}
				disabled={!app.commands.isEnabled(entry.command)}
				onclick={() => app.run(entry.command!, ...(entry.args ?? []))}
			/>
		{/if}
	</ButtonPlace>
{/snippet}

{#snippet toolbarActions()}
	<ContextMenu.RadioGroup value={position} onValueChange={(v) => app.settings.set('workbench.toolbar.position', v as typeof position)}>
		{#each positions as p (p.value)}
			<ContextMenu.RadioItem class="cc-menu-item" value={p.value}>
				{#snippet children({ checked })}
					<span class="cc-menu-check">{#if checked}&#8226;{/if}</span>
					<span class="cc-menu-label">Toolbar on the {p.label}</span>
				{/snippet}
			</ContextMenu.RadioItem>
		{/each}
	</ContextMenu.RadioGroup>
	<ContextMenu.CheckboxItem class="cc-menu-item" checked={app.settings.get('workbench.toolbar.hideUnused')} onCheckedChange={(on) => app.settings.set('workbench.toolbar.hideUnused', on)}>
		{#snippet children({ checked })}
			<span class="cc-menu-check">{#if checked}<Check size={14} aria-hidden="true" />{/if}</span>
			<span class="cc-menu-label">Leave Out Buttons Without Use Here</span>
		{/snippet}
	</ContextMenu.CheckboxItem>
	<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('workbench.toggleToolbar')}>
		<span class="cc-menu-check"></span>
		<span class="cc-menu-label">Hide Toolbar</span>
	</ContextMenu.Item>
	<ContextMenu.Separator class="cc-menu-separator" />
{/snippet}

<ContainerMenu group="toolbar" label="Toolbar" {arrangement} {orientation} spaces={!compactLayout.active} extra={toolbarActions}>
	<div class="toolbar" class:vertical={orientation === 'vertical'} role="toolbar" aria-label="Global toolbar" aria-orientation={orientation}>
		{#each ['toolbar.start', 'toolbar.center', 'toolbar.end'] as id (id)}
			{@const a = zone(id)}
			{#if a}
				<CustomizableZone
					zone={id}
					group="toolbar"
					{orientation}
					items={a.visible as ToolbarItem[]}
					item={render}
					class="zone-{id.split('.')[1]}"
				/>
			{/if}
		{/each}
	</div>
</ContainerMenu>

<style>
	.toolbar {
		display: flex;
		align-items: stretch;
		gap: var(--cc-space-3);
		height: 100%;
		padding: 3px var(--cc-space-3);
	}
	.toolbar :global(.zone-start),
	.toolbar :global(.zone-end) {
		flex: 0 0 auto;
	}
	.toolbar :global(.zone-center) {
		flex: 1;
		justify-content: center;
		min-width: 0;
		overflow: hidden;
	}
	/* Phone tab bar: big, evenly spread buttons. */
	:global(.shell.compact) .toolbar {
		gap: var(--cc-space-2);
		padding: 4px var(--cc-space-2);
		overflow-x: auto;
		scrollbar-width: none;
	}
	:global(.shell.compact) .toolbar :global(.zone-center) {
		flex: 1 0 0;
	}
	:global(.shell.compact) .toolbar :global(.cc-icon-button) {
		width: 44px;
		height: 44px;
		border-radius: var(--cc-radius-md);
	}
	.toolbar.vertical {
		flex-direction: column;
		width: 100%;
		padding: var(--cc-space-2) 0;
	}
	.toolbar.vertical :global(.cc-zone) {
		min-height: 8px;
		align-items: center;
	}
	.toolbar.vertical :global(.zone-center) {
		justify-content: flex-start;
		min-height: 0;
	}
	.toolbar.vertical :global(.cc-zone-item) {
		justify-content: center;
	}
	.toolbar.vertical :global(.cc-icon-button) {
		width: 36px;
		height: 36px;
		border-radius: var(--cc-radius-md);
	}
	/* With text the buttons are rows of one width. */
	.toolbar.vertical :global(.cc-zone-item:has(.with-text)) {
		align-self: stretch;
		padding: 0 4px;
	}
	.toolbar.vertical :global(.cc-icon-button.with-text) {
		flex: 1;
		justify-content: flex-start;
	}
</style>
