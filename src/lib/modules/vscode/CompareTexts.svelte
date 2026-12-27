<script lang="ts">
	import DiffView from '#lib/components/diff/DiffView.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';

	/** Two texts an extension compares. */
	let { editor }: EditorProps = $props();
	const model = $derived(editor.document.model as { path: string; text: string });
</script>

<div class="compare"><DiffView text={model.text} path={model.path} empty="No differences." /></div>

<style>
	.compare {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
</style>
