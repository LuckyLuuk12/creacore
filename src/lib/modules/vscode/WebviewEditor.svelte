<script lang="ts">
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { extensionHost } from './state.svelte';
	import WebviewFrame from './WebviewFrame.svelte';

	/** A tab an extension opened for a page of its own. */
	let { editor }: EditorProps = $props();
	const webview = $derived(extensionHost.current?.views.webview((editor.document.model as { id: string }).id));
</script>

{#if webview}
	<WebviewFrame {webview} visible={editor.visible} />
{:else}
	<EmptyState title="This page is closed">Its extension stopped. Run its command again to open it.</EmptyState>
{/if}
