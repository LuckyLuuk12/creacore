<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { statPath } from '#lib/app/native-project.ts';
	import { basename } from '#lib/core/paths/paths.ts';
	import { formatSize } from '#lib/modules/files/folder-path.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { versionDocument } from './index';
	import { REASONS, type LocalHistory } from './service.svelte';
	import { historyState, type VersionModel } from './state.svelte';
	import type { DeletedFile, FileVersion } from './store';

	let {}: PanelProps = $props();
	const app = getApp();
	const service = $derived(historyState.service as LocalHistory);

	/** The active editor's file; looking at a version keeps its file here. */
	const path = $derived.by(() => {
		const document = app.editorArea.activeDocument;
		return document?.resource ?? (document?.typeId === 'localHistory.version' ? (document.model as VersionModel).path : undefined);
	});
	let versions = $state.raw<FileVersion[]>([]);
	let deleted = $state.raw<DeletedFile[]>([]);

	$effect(() => {
		void service.revision;
		const file = path;
		let stale = false;
		void (async () => {
			const list = file ? await service.store.versions(file) : [];
			// A file that exists again (git put it back, a new one took its place) is not a deleted one.
			const gone = (await Promise.all((await service.store.deleted()).slice(0, 50).map(async (d) => ((await statPath(d.path).catch(() => null)) ? undefined : d)))).filter((d) => d !== undefined);
			if (stale) return;
			versions = list;
			deleted = gone;
		})();
		return () => {
			stale = true;
		};
	});

	const time = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' });
	const day = new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
	const dayOf = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? 'Today' : day.format(t));

	async function putBack(file: DeletedFile) {
		const [version] = await service.store.versions(file.path);
		if (version && (await service.restore(file.path, version))) await app.run('file.openPath', file.path);
	}

	async function clear() {
		if (!path) return;
		const answer = await app.dialogs.confirm({
			title: `Clear the history of "${basename(path)}"?`,
			message: 'The file itself stays. Its earlier versions are deleted for good.',
			buttons: [
				{ id: 'cancel', label: 'Cancel' },
				{ id: 'clear', label: 'Clear History', kind: 'danger' }
			],
			cancelId: 'cancel'
		});
		if (answer !== 'clear') return;
		await service.store.clear(path);
		service.revision++;
	}
</script>

<div class="history">
	{#if path}
		<header>
			<FileIcon name={basename(path)} size={15} />
			<span class="name" title={path}>{basename(path)}</span>
			<IconButton icon={Trash} size={14} label="Clear the history of this file" disabled={!versions.length} onclick={clear} />
		</header>
		{#each versions as version, i (version.id)}
			{#if i === 0 || dayOf(versions[i - 1]!.time) !== dayOf(version.time)}<h3>{dayOf(version.time)}</h3>{/if}
			<div class="row">
				<button type="button" class="open" title={new Date(version.time).toLocaleString(locale())} onclick={() => app.editorArea.open(versionDocument({ path, version }))}>
					<span class="time">{time.format(version.time)}</span>
					<span class="reason">{REASONS[version.reason]}</span>
					<span class="size">{formatSize(version.size)}</span>
				</button>
				<IconButton icon={RotateCcw} size={14} label="Restore this version" onclick={() => service.restore(path, version)} />
			</div>
		{:else}
			<EmptyState title="No earlier versions yet">Each time you save this file, what it held before is kept here for a month.</EmptyState>
		{/each}
	{:else}
		<EmptyState title="No file open">Open a file to see its earlier versions.</EmptyState>
	{/if}

	{#if deleted.length}
		<h2>Deleted Files</h2>
		{#each deleted as file (file.path)}
			<div class="row">
				<span class="open" title={file.path}>
					<FileIcon name={basename(file.path)} size={15} />
					<span class="reason">{app.project.relative(file.path)}</span>
					<span class="size">{dayOf(file.time)}</span>
				</span>
				<IconButton icon={RotateCcw} size={14} label="Put this file back" onclick={() => putBack(file)} />
			</div>
		{/each}
	{/if}
</div>

<style>
	.history {
		height: 100%;
		overflow: auto;
		padding-bottom: var(--cc-space-4);
		font-size: var(--cc-font-size-sm);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-1) var(--cc-space-2) var(--cc-space-1) var(--cc-space-4);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: var(--cc-font-weight-medium);
	}
	h2,
	h3 {
		margin: 0;
		padding: var(--cc-space-3) var(--cc-space-4) var(--cc-space-1);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-medium);
	}
	h2 {
		margin-top: var(--cc-space-4);
		border-top: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-weight: var(--cc-font-weight-semibold);
	}
	.row {
		display: flex;
		align-items: center;
		padding-right: var(--cc-space-2);
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.open {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-height: var(--cc-size-control);
		padding: 0 var(--cc-space-2) 0 var(--cc-space-4);
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font-size: inherit;
		text-align: left;
	}
	.reason {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--cc-fg-muted);
	}
	.size {
		flex: none;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>
