<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import { getApp } from '#lib/app/app-context.ts';

	/** The "..." menu at the right end of an editor group's tab strip. */
	let { groupId }: { groupId: string } = $props();
	const app = getApp();
	const area = app.editorArea;

	let open = $state(false);
	// Read when the menu opens, so the counts are current.
	const group = $derived(open ? area.api.getGroup(groupId) : undefined);
	const views = $derived(group?.panels.map((p) => p.id) ?? []);
	const saved = $derived(views.filter((id) => !area.documentOfView(id)?.dirty).length);
	const groups = $derived(open ? area.api.groups.length : 1);
	const active = $derived(group?.activePanel?.id);

	const items = $derived([
		{ label: 'Close All', run: () => area.closeGroup(groupId), disabled: !views.length },
		{ label: 'Close Saved', run: () => area.closeSaved(groupId), disabled: !saved },
		'separator',
		{ label: 'Close All Editors', run: () => area.closeAll(), disabled: groups < 2, hidden: groups < 2 },
		{ label: 'Split Right', run: () => app.run('editor.splitRight', active), disabled: !active },
		{ label: 'Split Down', run: () => app.run('editor.splitDown', active), disabled: !active },
		'separator',
		{ label: 'Move Editor into New Window', run: () => app.run('editor.moveToNewWindow', active), disabled: !active }
	] as const);
</script>

<div class="group-menu">
	<DropdownMenu.Root bind:open>
		<DropdownMenu.Trigger class="group-menu-trigger" title="More Actions…" aria-label="Editor group actions">
			<Ellipsis size={15} aria-hidden="true" />
		</DropdownMenu.Trigger>
		<DropdownMenu.Portal>
			<DropdownMenu.Content class="cc-menu-content" align="end" sideOffset={2}>
				{#each items as item, i (i)}
					{#if item === 'separator'}
						<DropdownMenu.Separator class="cc-menu-separator" />
					{:else if !('hidden' in item && item.hidden)}
						<DropdownMenu.Item class="cc-menu-item" disabled={item.disabled} onSelect={() => void item.run()}>
							<span class="cc-menu-check"></span>
							<span class="cc-menu-label">{item.label}</span>
						</DropdownMenu.Item>
					{/if}
				{/each}
			</DropdownMenu.Content>
		</DropdownMenu.Portal>
	</DropdownMenu.Root>
</div>

<style>
	.group-menu {
		display: flex;
		align-items: center;
		height: 100%;
		padding: 0 var(--cc-space-1);
	}
	.group-menu :global(.group-menu-trigger) {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		cursor: pointer;
	}
	.group-menu :global(.group-menu-trigger:hover),
	.group-menu :global(.group-menu-trigger[data-state='open']) {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
</style>
