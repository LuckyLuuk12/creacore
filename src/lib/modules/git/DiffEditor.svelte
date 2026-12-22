<script lang="ts">
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { getApp } from '#lib/app/app-context.ts';
	import { git, nativeErrorMessage } from '#lib/app/native-project.ts';
	import DiffView from '#lib/components/diff/DiffView.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { DiffModel } from './state.svelte';

	/** Read-only unified diff of one file (working tree or staged). */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as DiffModel);
	let text = $state<string | undefined>(undefined);
	let error = $state<string | undefined>(undefined);

	async function load() {
		error = undefined;
		try {
			text = await git.diff(model.root, model.path, model.staged);
		} catch (e) {
			error = nativeErrorMessage(e);
		}
	}

	$effect(() => {
		void model.path;
		void load();
	});

	// Refresh when files change on disk.
	$effect(() => {
		const sub = app.project.onDidChangeFiles(() => void load());
		return () => sub.dispose();
	});
</script>

<div class="diff">
	<header>
		<span class="path" title={model.path}>{app.project.relative(model.path)}</span>
		<span class="kind">{model.staged ? 'Staged changes' : 'Working tree changes'}</span>
		<IconButton icon={RefreshCw} size={14} label="Refresh" onclick={load} />
	</header>
	{#if error}
		<p class="message">{error}</p>
	{:else if text === undefined}
		<p class="message">Loading…</p>
	{:else}
		<DiffView {text} path={model.path} />
	{/if}
</div>

<style>
	.diff {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
		height: 30px;
		flex: none;
		padding: 0 var(--cc-space-2) 0 var(--cc-space-4);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.kind {
		flex: 1;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.message {
		padding: var(--cc-space-4);
		color: var(--cc-fg-muted);
	}
</style>
