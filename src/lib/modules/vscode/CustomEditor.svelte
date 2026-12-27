<script lang="ts">
	import { untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFileWith } from '#lib/app/editor-resolver.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { CustomEditorModel } from './custom-editor.svelte';
	import { extensionHost } from './state.svelte';
	import WebviewFrame from './WebviewFrame.svelte';

	/** A file in an editor an extension draws. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as CustomEditorModel);

	$effect(() => {
		const service = extensionHost.current;
		if (!editor.visible || !service?.loaded || model.page || model.problem || model.opening) return;
		untrack(() => void service.openCustom(editor.document));
	});
</script>

{#if model.page}
	{#key model.page.id}
		<WebviewFrame webview={model.page} visible={editor.visible} />
	{/key}
{:else if model.problem}
	{@const { message, trust } = model.problem}
	<EmptyState title={trust ? `Do you trust "${basename(trust) || trust}"?` : 'This file cannot be shown here'}>
		<p>{message}</p>
		<div class="actions">
			{#if trust}<Button variant="primary" size="sm" onclick={() => extensionHost.current?.trust(trust)}>Trust This Folder</Button>
			{:else}<Button variant="primary" size="sm" onclick={() => (model.problem = undefined)}>Try Again</Button>{/if}
			<Button size="sm" onclick={() => editor.document.resource && openFileWith(app, editor.document.resource)}>Open With…</Button>
		</div>
	</EmptyState>
{:else}
	<EmptyState title="Starting the extension…" />
{/if}

<style>
	p {
		max-width: 60ch;
		margin: 0 auto;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--cc-space-2);
		margin-top: var(--cc-space-3);
	}
</style>
