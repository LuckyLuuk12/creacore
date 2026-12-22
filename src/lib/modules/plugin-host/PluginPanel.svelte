<script lang="ts">
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import PluginTree from './PluginTree.svelte';
	import { pluginState } from './service.svelte';

	let { panel }: PanelProps = $props();
	// plugin.<id>.<panel>
	const parts = $derived(panel.id.split('.'));
	const runtime = $derived(pluginState.service?.running.get(parts[1]!));
	const shown = $derived(runtime?.panels.get(parts[2]!));
</script>

{#if shown?.tree && runtime}
	<div><PluginTree node={shown.tree} use={(call, value) => void runtime.use(call, value)} /></div>
{:else}
	<EmptyState title={runtime ? 'Nothing to show yet' : 'Starting…'}></EmptyState>
{/if}

<style>
	div {
		box-sizing: border-box;
		height: 100%;
		padding: var(--cc-space-3);
		overflow: auto;
		font-size: var(--cc-font-size-sm);
	}
</style>
