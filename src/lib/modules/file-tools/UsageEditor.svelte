<script lang="ts">
	import { untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { listDir, nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import { basename, join } from '#lib/core/paths/paths.ts';
	import { formatSize } from '#lib/modules/files/folder-path.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { measure, type FolderSize, type ScanProgress, type Usage } from './scan';

	/** What takes the space in a folder: subfolders by size, and the largest files. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const root = $derived((editor.document.model as { root: string }).root);
	let usage = $state.raw<Usage>();
	let progress = $state<ScanProgress>();
	let error = $state<string>();
	let trail = $state.raw<FolderSize[]>([]);
	let tab = $state<'folders' | 'files'>('folders');
	let files = $state.raw<{ name: string; path: string; size: number }[]>([]);
	const here = $derived(trail.at(-1));
	const path = $derived(trail.slice(1).reduce((p, f) => join(p, f.name), root));
	const rows = $derived(
		here ? [...here.folders.map((f) => ({ name: f.name, size: f.size, files: f.files, folder: f as FolderSize | undefined, path: '' })), ...files.map((f) => ({ ...f, files: 1, folder: undefined }))].sort((a, b) => b.size - a.size).slice(0, 500) : []
	);
	let run: AbortController | undefined;

	async function scan(folder: string) {
		run?.abort();
		const mine = (run = new AbortController());
		error = undefined;
		progress = { files: 0 };
		try {
			const result = await measure(folder, mine.signal, (p) => run === mine && (progress = p));
			if (run !== mine) return;
			usage = result;
			trail = [result.tree];
		} catch (e) {
			if (run === mine) error = nativeErrorMessage(e);
		}
		if (run === mine) progress = undefined;
	}
	$effect(() => {
		const folder = root;
		untrack(() => void scan(folder));
		return () => run?.abort();
	});
	$effect(() => {
		const folder = path;
		files = [];
		if (!here) return;
		let stale = false;
		listDir(folder, { showHidden: true })
			.then((list) => !stale && (files = list.filter((e) => !e.isDir && !e.isSymlink)))
			.catch(() => undefined);
		return () => void (stale = true);
	});
	const share = (size: number, of: number) => (of ? (size / of) * 100 : 0);
</script>

{#snippet bar(size: number, of: number)}
	<span class="size">{formatSize(size)}</span>
	<span class="bar" aria-hidden="true"><span style:width="{share(size, of)}%"></span></span>
	<span class="part">{share(size, of) >= 1 ? `${Math.round(share(size, of))}%` : ''}</span>
{/snippet}

<div class="usage">
	<header>
		<nav aria-label="Folder">
			{#each trail as f, i (i)}{#if i}<span aria-hidden="true">›</span>{/if}<button type="button" onclick={() => (trail = trail.slice(0, i + 1))}>{i ? f.name : basename(root) || root}</button>{/each}
		</nav>
		<span class="grow">{#if progress}{progress.files} files so far{:else if here}{formatSize(here.size)} in {here.files} files{usage?.cancelled ? ' (stopped early)' : ''}{usage?.unreadable ? `, ${usage.unreadable} folders could not be read` : ''}{/if}</span>
		<Button size="sm" variant={tab === 'folders' ? 'primary' : 'secondary'} aria-pressed={tab === 'folders'} onclick={() => (tab = 'folders')}>By Folder</Button>
		<Button size="sm" variant={tab === 'files' ? 'primary' : 'secondary'} aria-pressed={tab === 'files'} onclick={() => (tab = 'files')}>Largest Files</Button>
		{#if progress}<Button size="sm" onclick={() => run?.abort()}>Stop</Button>{:else}<Button size="sm" onclick={() => scan(root)}>Measure Again</Button>{/if}
	</header>
	{#if error}<EmptyState title="Could not measure">{error}</EmptyState>{/if}
	<ul>
		{#if tab === 'folders' && here}
			{#each rows as r (r.folder ? `/${r.name}` : r.path)}
				<li><button type="button" onclick={() => (r.folder ? (trail = [...trail, r.folder]) : void app.run('file.openPath', r.path))}><FileIcon name={r.name} folder={!!r.folder} size={16} /><span class="name">{r.name}</span>{@render bar(r.size, here.size)}</button></li>
			{/each}
		{:else if tab === 'files' && usage}
			{#each usage.largest as f (f.path)}
				<li><button type="button" title={f.path} onclick={() => app.run('file.openPath', f.path)}><FileIcon name={basename(f.path)} folder={false} size={16} /><span class="name">{basename(f.path)} <small>{f.path.slice(root.length + 1, -basename(f.path).length)}</small></span>{@render bar(f.size, usage.tree.size)}</button></li>
			{/each}
		{/if}
	</ul>
</div>

<style>
	.usage {
		container-type: inline-size;
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	nav button {
		padding: 2px 4px;
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		cursor: pointer;
	}
	.grow {
		flex: 1;
		color: var(--cc-fg-muted);
	}
	ul {
		flex: 1;
		margin: 0;
		padding: var(--cc-space-1) 0;
		overflow: auto;
		list-style: none;
	}
	li button {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		width: 100%;
		padding: 4px var(--cc-space-3);
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	li button:hover {
		background: var(--cc-bg-hover);
	}
	.name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	small,
	.part {
		color: var(--cc-fg-subtle);
	}
	.size {
		flex: none;
		width: 80px;
		text-align: right;
	}
	.bar {
		flex: 0 1 160px;
		height: 8px;
		border-radius: 4px;
		background: var(--cc-bg-panel);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: 4px;
		background: var(--cc-accent);
	}
	.part {
		flex: none;
		width: 36px;
		text-align: right;
	}
	@container (max-width: 480px) {
		.bar {
			display: none;
		}
	}
</style>
