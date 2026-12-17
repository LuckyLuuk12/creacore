<script lang="ts">
	import EditorWatermark from '#lib/workspace/components/EditorWatermark.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';

	/** A New Tab: the same start page as an empty editor area. Opening something replaces it. */
	let {}: EditorProps = $props();
</script>

<div class="new-tab-page">
	<EditorWatermark />
</div>

<style>
	.new-tab-page {
		height: 100%;
		overflow: auto;
	}
</style>
