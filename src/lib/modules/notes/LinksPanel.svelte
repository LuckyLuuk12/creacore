<script lang="ts">
	import { untrack } from 'svelte';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import { compactLayout } from '#lib/core/platform/compact.svelte.ts';
	import { openLocation } from '#lib/modules/text-files/code/commands.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { linksPanel, noteIndex } from './note-index.svelte';

	/** What links to the open note, what it links to, and all tags. */
	let { panel }: PanelProps = $props();
	const app = getApp();
	const index = noteIndex(app);
	$effect(() => index.use());

	const file = $derived(index.fileOf(app.editorArea.activeDocument?.resource));
	const title = (f: string) => basename(f).replace(/\.(md|markdown|mdown|mkd)$/i, '');
	const incoming = $derived(Map.groupBy(file ? (index.backlinks.get(file) ?? []) : [], (b) => b.from));
	const outgoing = $derived(file ? [...new Map((index.links.get(file) ?? []).map((l) => [l.to, l])).values()] : []);
	let tag = $state<string>();
	const tagged = $derived(tag ? [...(index.tags.get(tag) ?? [])] : []);

	const something = $derived(index.ready && (incoming.size > 0 || outgoing.length > 0 || index.tags.size > 0));
	const nothing = $derived(!app.project.root || (index.ready && !something));
	const shown = $derived(!!app.context.get(`panelShown.${panel.id}`));
	/** What is open. A panel that was opened while empty stays until this changes. */
	const place = $derived(`${app.project.root}|${app.editorArea.activeDocument?.id}`);
	let openedAt: string | undefined;
	let wasShown = false;
	/** Closed by itself, so it comes back by itself. */
	let resting = false;

	function close() {
		// With tabs on side panels, folding would leave its tab.
		if (app.settings.get('workbench.sidePanelTabs') && !compactLayout.active) panel.close();
		else if (shown) app.workbench.togglePanel(panel.id);
	}

	$effect(() => {
		const now = { shown, nothing, something, place, on: app.settings.get('notes.linksAutoHide') && !compactLayout.active };
		untrack(() => {
			if (now.shown && !wasShown) {
				resting = false;
				openedAt = linksPanel.restored ? undefined : now.place;
				linksPanel.restored = false;
			}
			wasShown = now.shown;
			if (!now.on) return;
			if (now.shown && now.nothing && now.place !== openedAt) {
				resting = true;
				app.workbench.togglePanel(panel.id);
			} else if (!now.shown && resting && now.something) {
				const focused = document.activeElement;
				app.workbench.showPanel(panel.id);
				if (focused instanceof HTMLElement && document.activeElement !== focused) focused.focus();
			}
		});
	});

	const go = (f: string, line: number) => openLocation(app, { path: index.path(f), range: [line, 0, line, 0] });
	const open = (f: string) => app.run('file.openPath', index.path(f));
</script>

<div class="panel">
	<div class="bar">
		<span>Links and Tags</span>
		<IconButton icon={X} label="Close" display="icon" size={14} onclick={close} />
	</div>
	{#if !app.project.root}
		<EmptyState title="No folder open">Open a folder with notes.</EmptyState>
	{:else}
		<div class="links">
			<h3>Links to this note</h3>
			{#if !file}
				<p>{index.busy ? 'Reading the notes…' : 'Open a saved note of this folder.'}</p>
			{:else}
				{#each incoming as [from, places] (from)}
					<button type="button" class="note" title={from} onclick={() => open(from)}>{title(from)}</button>
					{#each places as p (p.line)}
						<button type="button" class="place" onclick={() => go(from, p.line)}>{p.text}</button>
					{/each}
				{:else}
					<p>No other note links here.</p>
				{/each}
				<h3>Links in this note</h3>
				{#each outgoing as l (l.to)}
					<button type="button" class="note" class:gone={!l.exists} title={l.exists ? l.to : 'This note does not exist yet'} onclick={() => (l.exists ? open(l.to) : go(file, l.line))}>{title(l.to)}</button>
				{:else}
					<p>None.</p>
				{/each}
			{/if}
			<h3>Tags</h3>
			<div class="tags">
				{#each index.tags as [name, notes] (name)}
					<button type="button" aria-pressed={tag === name} onclick={() => (tag = tag === name ? undefined : name)}>#{name} <small>{notes.size}</small></button>
				{:else}
					<p>No tags yet. Write #something in a note.</p>
				{/each}
			</div>
			{#each tagged as [f, line] (f)}
				<button type="button" class="note" title={f} onclick={() => go(f, line)}>{title(f)}</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.bar {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: space-between;
		padding: var(--cc-space-1) var(--cc-space-1) 0 var(--cc-space-3);
		font-size: var(--cc-font-size-sm);
		font-weight: 600;
	}
	.links {
		flex: 1;
		min-height: 0;
		box-sizing: border-box;
		padding: 0 var(--cc-space-2) var(--cc-space-3);
		overflow: auto;
		font-size: var(--cc-font-size-sm);
	}
	h3 {
		margin: var(--cc-space-3) var(--cc-space-1) var(--cc-space-1);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	p {
		margin: 0 var(--cc-space-1);
		color: var(--cc-fg-subtle);
	}
	.note,
	.place {
		display: block;
		width: 100%;
		padding: 3px var(--cc-space-1);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.place {
		padding-left: var(--cc-space-3);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		overflow: hidden;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	.note:hover,
	.place:hover {
		background: var(--cc-bg-hover);
	}
	.gone {
		color: var(--cc-fg-subtle);
		font-style: italic;
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding-bottom: var(--cc-space-2);
	}
	.tags button {
		padding: 1px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: 999px;
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}
	.tags button[aria-pressed='true'] {
		border-color: var(--cc-accent);
	}
	small {
		color: var(--cc-fg-subtle);
	}
</style>
