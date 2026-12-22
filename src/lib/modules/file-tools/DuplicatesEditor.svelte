<script lang="ts">
	import { untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
	import { formatSize } from '#lib/modules/files/folder-path.ts';
	import Thumb from '#lib/modules/files/Thumb.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { findDuplicates, type DuplicateGroup, type ScanProgress } from './scan';

	/** Files with the same contents, and removing the extra ones. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const root = $derived((editor.document.model as { root: string }).root);
	let groups = $state.raw<DuplicateGroup[]>();
	let progress = $state<ScanProgress>();
	let error = $state<string>();
	let stopped = $state(false);
	let minSize = $state(1024);
	let limit = $state(100);
	const marked = new SvelteSet<string>();
	const forever = isMobile || !isTauri();
	const wasted = $derived((groups ?? []).reduce((n, g) => n + g.size * (g.files.length - 1), 0));
	const freed = $derived((groups ?? []).reduce((n, g) => n + g.size * g.files.filter((f) => marked.has(f.path)).length, 0));
	let run: AbortController | undefined;

	async function scan(folder: string, smallest: number) {
		run?.abort();
		const mine = (run = new AbortController());
		marked.clear();
		groups = undefined;
		error = undefined;
		stopped = false;
		progress = { files: 0 };
		try {
			const result = await findDuplicates(folder, { minSize: smallest }, mine.signal, (p) => run === mine && (progress = p));
			if (run !== mine) return;
			groups = result.groups;
			stopped = result.cancelled;
		} catch (e) {
			if (run === mine) error = nativeErrorMessage(e);
		}
		if (run === mine) progress = undefined;
	}
	$effect(() => {
		const [folder, smallest] = [root, minSize];
		untrack(() => void scan(folder, smallest));
		return () => run?.abort();
	});

	/** Marks all but one file of each group: the oldest is most likely the original. */
	function markCopies() {
		marked.clear();
		for (const g of groups ?? []) {
			const keep = [...g.files].sort((a, b) => (a.modified ?? 0) - (b.modified ?? 0) || a.path.length - b.path.length)[0]!;
			for (const f of g.files) if (f !== keep) marked.add(f.path);
		}
	}
	const toggle = (path: string, on: boolean) => void (on ? marked.add(path) : marked.delete(path));

	async function remove() {
		const paths = [...marked];
		const all = (groups ?? []).filter((g) => g.files.every((f) => marked.has(f.path))).length;
		const answer = await app.dialogs.confirm({
			title: forever ? `Delete ${paths.length} files permanently?` : `Move ${paths.length} files to the trash?`,
			message: [all ? `Of ${all} ${all === 1 ? 'group' : 'groups'} every copy is marked, so nothing of it stays.` : 'One copy of each stays.', forever ? 'This cannot be undone.' : ''].join(' ').trim(),
			buttons: [{ id: 'delete', label: 'Delete', kind: 'danger' }, { id: 'cancel', label: 'Cancel' }],
			cancelId: 'cancel'
		});
		if (answer !== 'delete') return;
		try {
			await app.files.delete(paths, forever);
			const gone = new Set(paths);
			groups = groups?.map((g) => ({ ...g, files: g.files.filter((f) => !gone.has(f.path)) })).filter((g) => g.files.length > 1);
			marked.clear();
		} catch (e) {
			app.notifications.error('Could not delete the files', nativeErrorMessage(e));
			void scan(root, minSize);
		}
	}
	const relative = (path: string) => (path.startsWith(root) ? path.slice(root.length).replace(/^[\\/]/, '') : path);
</script>

<div class="duplicates">
	<header>
		<span class="grow" title={root}>
			{#if progress}{progress.fraction === undefined ? `Looking at files: ${progress.files}` : `Comparing: ${Math.round(progress.fraction * 100)}%`}
			{:else if groups}{groups.length ? `${groups.length} ${groups.length === 1 ? 'group' : 'groups'}, ${formatSize(wasted)} too much` : 'No duplicates'}{stopped ? ' (stopped early)' : ''}{/if}
		</span>
		<label>From
			<select bind:value={minSize}><option value={1}>any size</option><option value={1024}>1 KB</option><option value={102400}>100 KB</option><option value={1048576}>1 MB</option><option value={10485760}>10 MB</option></select>
		</label>
		{#if progress}<Button size="sm" onclick={() => run?.abort()}>Stop</Button>{:else}<Button size="sm" onclick={() => scan(root, minSize)}>Search Again</Button>{/if}
		<Button size="sm" disabled={!groups?.length} onclick={markCopies}>Mark Copies</Button>
		<Button size="sm" variant="danger" disabled={!marked.size} onclick={remove}>Delete Marked{freed ? ` (${formatSize(freed)})` : ''}</Button>
	</header>
	{#if error}<EmptyState title="Could not search">{error}</EmptyState>{/if}
	<div class="list">
		{#each groups?.slice(0, limit) ?? [] as g (g.files[0]!.path)}
			<section>
				<h4><Thumb name={basename(g.files[0]!.path)} path={g.files[0]!.path} folder={false} size={40} /> {basename(g.files[0]!.path)} <small>{g.files.length} times {formatSize(g.size)}</small></h4>
				{#each g.files as f (f.path)}
					<div class="file" class:marked={marked.has(f.path)}>
						<input type="checkbox" aria-label="Mark {relative(f.path)}" checked={marked.has(f.path)} onchange={(e) => toggle(f.path, e.currentTarget.checked)} />
						<button type="button" title={f.path} onclick={() => app.run('file.openPath', f.path)}>{relative(f.path)}</button>
						<small>{f.modified ? new Date(f.modified).toLocaleDateString() : ''}</small>
					</div>
				{/each}
			</section>
		{/each}
		{#if (groups?.length ?? 0) > limit}<Button onclick={() => (limit += 200)}>Show More</Button>{/if}
	</div>
</div>

<style>
	.duplicates {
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
	.grow {
		flex: 1 1 160px;
	}
	label {
		color: var(--cc-fg-muted);
	}
	select {
		height: 26px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	.list {
		flex: 1;
		padding: var(--cc-space-2) var(--cc-space-3);
		overflow: auto;
	}
	section {
		margin-bottom: var(--cc-space-3);
	}
	h4 {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		margin: 0;
		overflow-wrap: anywhere;
	}
	small {
		flex: none;
		color: var(--cc-fg-subtle);
		font-weight: normal;
	}
	.file {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 2px 0;
	}
	.file button {
		flex: 1;
		padding: 2px 0;
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.file.marked button {
		color: var(--cc-fg-subtle);
		text-decoration: line-through;
	}
</style>
