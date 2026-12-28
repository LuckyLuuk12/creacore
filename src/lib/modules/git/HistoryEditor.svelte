<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import { getApp } from '#lib/app/app-context.ts';
	import { git, nativeErrorMessage, type GitFileCommit } from '#lib/app/native-project.ts';
	import DiffView from '#lib/components/diff/DiffView.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { FileHistoryModel } from './state.svelte';

	/** The commits that changed one file, with what each changed. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as FileHistoryModel);
	let commits = $state.raw<GitFileCommit[]>();
	let selected = $state<string>();
	let diff = $state<string>();
	let error = $state<string>();
	let limit = $state(200);
	const current = $derived(commits?.find((c) => c.hash === selected));

	$effect(() => {
		const { root, path, hash } = model;
		git
			.fileLog(root, path, limit)
			.then((list) => {
				commits = list;
				if (!list.some((c) => c.hash === selected)) selected = list.find((c) => hash && c.hash.startsWith(hash))?.hash ?? list[0]?.hash;
			})
			.catch((e) => (error = nativeErrorMessage(e)));
	});
	$effect(() => {
		const commit = current;
		diff = undefined;
		if (!commit) return;
		let stale = false;
		git
			.commitDiff(model.root, commit.hash, commit.path)
			.then((text) => !stale && (diff = text))
			.catch((e) => !stale && (error = nativeErrorMessage(e)));
		return () => void (stale = true);
	});
	const date = (t: number) => new Date(t * 1000).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
</script>

{#if error}
	<EmptyState title="No history">{error}</EmptyState>
{:else if commits && !commits.length}
	<EmptyState title="Not committed yet">No commit has changed {app.project.relative(model.path)}.</EmptyState>
{:else}
	<div class="history">
		<ul>
			{#each commits ?? [] as c (c.hash)}
				<li><button type="button" aria-pressed={selected === c.hash} onclick={() => (selected = c.hash)}>{c.subject}<small>{c.author}, {date(c.date)}</small></button></li>
			{/each}
			{#if commits && commits.length >= limit}<li><button type="button" onclick={() => (limit += 500)}>Show older…</button></li>{/if}
		</ul>
		<div class="change">
			{#if current}<header><code>{current.hash.slice(0, 8)}</code> {current.path !== commits?.[0]?.path ? current.path : ''}</header>{/if}
			{#if diff !== undefined}<DiffView text={diff} path={model.path} empty="No change in the text (a rename, a merge or a binary file)." />{/if}
		</div>
	</div>
{/if}

<style>
	.history {
		display: flex;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	ul {
		flex: 0 0 clamp(160px, 30%, 320px);
		margin: 0;
		padding: 0;
		overflow: auto;
		border-right: var(--cc-border-width) solid var(--cc-border);
		list-style: none;
	}
	li button {
		width: 100%;
		padding: var(--cc-space-2) var(--cc-space-3);
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	li button:hover,
	li button[aria-pressed='true'] {
		background: var(--cc-bg-hover);
	}
	li button[aria-pressed='true'] {
		box-shadow: inset 2px 0 0 var(--cc-accent);
	}
	small {
		display: block;
		color: var(--cc-fg-subtle);
	}
	.change {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
	}
	header {
		flex: none;
		padding: var(--cc-space-1) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
	}
</style>
