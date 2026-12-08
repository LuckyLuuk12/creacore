<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	/** Header actions of a tool-panel group: collapse / expand. */
	let {
		collapsed,
		axis,
		edge,
		onToggle
	}: {
		collapsed: boolean;
		/** 'height' collapses to the tab strip; 'width' collapses to a vertical strip. */
		axis: 'height' | 'width';
		/** Side of the dock the group sits on, used to point the chevron. */
		edge: 'left' | 'right' | 'top' | 'bottom';
		onToggle: () => void;
	} = $props();

	const Icon = $derived.by(() => {
		if (axis === 'height') return (edge === 'top') === collapsed ? ChevronDown : ChevronUp;
		return (edge === 'left') === collapsed ? ChevronRight : ChevronLeft;
	});
</script>

<div class="group-actions" class:vertical={axis === 'width' && collapsed}>
	<button
		type="button"
		class="action"
		title={collapsed ? 'Expand' : 'Collapse'}
		aria-label={collapsed ? 'Expand panel group' : 'Collapse panel group'}
		aria-expanded={!collapsed}
		onclick={onToggle}
	>
		<Icon size={14} aria-hidden="true" />
	</button>
</div>

<style>
	.group-actions {
		display: flex;
		align-items: center;
		height: 100%;
		padding: 0 var(--cc-space-1);
	}
	.group-actions.vertical {
		height: auto;
		padding: var(--cc-space-1) 0;
		justify-content: center;
	}
	.action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 22px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.action:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
</style>
