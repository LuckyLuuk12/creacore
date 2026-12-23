<script lang="ts">
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import PluginTree from './PluginTree.svelte';
	import { pluginState } from './service.svelte';
	import type { Node } from './tree';

	/** A file as a plugin draws it. */
	let { editor }: EditorProps = $props();
	const parts = $derived(editor.document.typeId.split('.'));
	const runtime = $derived(pluginState.service?.running.get(parts[1]!));
	let tree = $state.raw<Node>();
	let error = $state<string>();

	$effect(() => {
		const [running, path, viewer] = [runtime, editor.document.resource, parts[2]!];
		if (!running || !path) return;
		let close: (() => void) | undefined;
		let gone = false;
		error = undefined;
		tree = undefined;
		running.view(viewer, path).then(
			(shown) => {
				if (gone) return shown.close();
				tree = shown.tree;
				close = shown.close;
			},
			(e) => gone || (error = e instanceof Error ? e.message : String(e))
		);
		return () => {
			gone = true;
			close?.();
		};
	});
</script>

{#if error}
	<EmptyState title="The plugin could not show this file">{error}</EmptyState>
{:else if tree && runtime}
	<div><PluginTree node={tree} use={(call, value) => void runtime.use(call, value)} /></div>
{:else}
	<EmptyState title="Opening…"></EmptyState>
{/if}

<style>
	div {
		box-sizing: border-box;
		height: 100%;
		padding: var(--cc-space-4);
		overflow: auto;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
</style>
