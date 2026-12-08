<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Check from '@lucide/svelte/icons/check';
	import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
	import { getApp } from '#lib/app/app-context.ts';
	import { getToolbarOrientation } from './toolbar-context';

	const app = getApp();
	const orientation = getToolbarOrientation();
	const compact = $derived(orientation() === 'vertical');
	const active = $derived(app.workspaces.get(app.workbench.activeWorkspaceId));
	const builtin = $derived(app.workspaces.all().filter((w) => !w.custom));
	const custom = $derived(app.workspaces.all().filter((w) => w.custom));
	const ActiveIcon = $derived(active?.icon ?? LayoutDashboard);
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger class={['workspace-trigger', compact && 'compact']} aria-label="Layout" title="Layout: {active?.label ?? ''}">
		<ActiveIcon size={compact ? 20 : 15} aria-hidden="true" />
		{#if !compact}
			<span>{active?.label ?? 'Layout'}</span>
			<ChevronDown size={13} aria-hidden="true" />
		{/if}
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal>
		<DropdownMenu.Content class="cc-menu-content" side={compact ? 'right' : 'bottom'} align="start" sideOffset={4}>
			<DropdownMenu.Group>
				<DropdownMenu.GroupHeading class="workspace-heading">Layouts</DropdownMenu.GroupHeading>
				{#each builtin as workspace (workspace.id)}
					{@const Icon = workspace.icon ?? LayoutDashboard}
					<DropdownMenu.Item class="cc-menu-item" onSelect={() => app.workbench.switchWorkspace(workspace.id)}>
						<span class="cc-menu-check">
							{#if workspace.id === active?.id}<Check size={14} aria-label="current" />{:else}<Icon size={14} aria-hidden="true" />{/if}
						</span>
						<span class="cc-menu-label">{workspace.label}</span>
					</DropdownMenu.Item>
				{/each}
			</DropdownMenu.Group>
			{#if custom.length}
				<DropdownMenu.Separator class="cc-menu-separator" />
				<DropdownMenu.Group>
					<DropdownMenu.GroupHeading class="workspace-heading">Custom</DropdownMenu.GroupHeading>
					{#each custom as workspace (workspace.id)}
						<DropdownMenu.Item class="cc-menu-item" onSelect={() => app.workbench.switchWorkspace(workspace.id)}>
							<span class="cc-menu-check">{#if workspace.id === active?.id}<Check size={14} aria-label="current" />{/if}</span>
							<span class="cc-menu-label">{workspace.label}</span>
						</DropdownMenu.Item>
					{/each}
				</DropdownMenu.Group>
			{/if}
			<DropdownMenu.Separator class="cc-menu-separator" />
			<DropdownMenu.Item class="cc-menu-item" onSelect={() => app.run('workbench.saveLayoutAs')}>
				<span class="cc-menu-check"></span><span class="cc-menu-label">Save Current Layout As…</span>
			</DropdownMenu.Item>
			<DropdownMenu.Item class="cc-menu-item" onSelect={() => app.run('workbench.resetLayout')}>
				<span class="cc-menu-check"></span><span class="cc-menu-label">Reset Layout</span>
			</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>

<style>
	:global(.workspace-trigger) {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: var(--cc-size-control);
		padding: 0 var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-panel);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
	}
	:global(.workspace-trigger.compact) {
		justify-content: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border-color: transparent;
		border-radius: var(--cc-radius-md);
		background: var(--cc-accent-muted);
		color: var(--cc-accent);
	}
	:global(.workspace-trigger:hover),
	:global(.workspace-trigger[data-state='open']) {
		background: var(--cc-bg-hover);
	}
	:global(.workspace-heading) {
		padding: var(--cc-space-1) var(--cc-space-3);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
</style>
