<script lang="ts">
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import GitBranch from '@lucide/svelte/icons/git-branch';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import ArrowDownToLine from '@lucide/svelte/icons/arrow-down-to-line';
	import ArrowUpFromLine from '@lucide/svelte/icons/arrow-up-from-line';
	import Repeat from '@lucide/svelte/icons/repeat-2';
	import Plus from '@lucide/svelte/icons/plus';
	import Minus from '@lucide/svelte/icons/minus';
	import Undo from '@lucide/svelte/icons/undo-2';
	import FileIcon from '@lucide/svelte/icons/file';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import UploadCloud from '@lucide/svelte/icons/cloud-upload';
	import { getApp } from '#lib/app/app-context.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { basename, dirname } from '#lib/core/paths/paths.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { describeLetter, type ChangeGroup, type ChangeItem } from './git-model.svelte';
	import { gitModel } from './state.svelte';

	let { panel: _panel }: PanelProps = $props();
	const app = getApp();
	const model = $derived(gitModel());
	const desktop = isTauri();
	let collapsed = $state<Record<ChangeGroup, boolean>>({ conflicts: false, staged: false, changes: false });

	const items = $derived(model?.items ?? []);
	const groups = $derived(
		(
			[
				['conflicts', 'Merge Conflicts'],
				['staged', 'Staged Changes'],
				['changes', 'Changes']
			] as const
		)
			.map(([id, label]) => ({ id, label, items: items.filter((i) => i.group === id) }))
			.filter((g) => g.items.length > 0)
	);
	const status = $derived(model?.status);
	const hasStaged = $derived(items.some((i) => i.group === 'staged'));

	function relDir(item: ChangeItem): string {
		const rel = model?.root ? app.project.relative(dirname(item.change.path)) : dirname(item.change.path);
		return rel === dirname(item.change.path) && model?.root && rel.length > 40 ? '' : rel;
	}

	function onMessageKey(event: KeyboardEvent) {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void model?.commit();
		}
	}
</script>

<div class="git">
	{#if !app.project.root}
		<div class="message">
			<p>Open a folder to use source control.</p>
			<button type="button" class="primary" onclick={() => app.run('workspace.openFolder')}>Open Folder</button>
		</div>
	{:else if !model || !model.checked}
		<p class="message">Looking for a repository…</p>
	{:else if !model.gitVersion}
		<p class="message">Git was not found. Install Git and make sure it is on your PATH, then reopen the folder.</p>
	{:else if !model.root}
		<div class="message">
			<p>This folder is not a Git repository.</p>
			<button type="button" class="primary" disabled={!!model.busy} onclick={() => model?.remote('init')}>Initialize Repository</button>
		</div>
	{:else}
		<HideableGroup group="git.header" label="Source Control Header">
			<header class="header">
				<Hideable id="git.branch" label="Branch">
					<button type="button" class="branch" title="Switch branch" onclick={() => app.run('git.checkout')}>
						<GitBranch size={14} aria-hidden="true" />
						<span>{model.branch ?? 'no branch'}</span>
						{#if status && (status.ahead || status.behind)}
							<span class="sync">{status.behind}&#8595; {status.ahead}&#8593;</span>
						{/if}
					</button>
				</Hideable>
				<div class="actions">
					<Hideable id="git.refresh" label="Refresh">
						<IconButton icon={RefreshCw} size={14} label="Refresh" class={model.busy ? 'spin' : ''} onclick={() => model?.refresh()} />
					</Hideable>
					{#if desktop}
					<Hideable id="git.pull" label="Pull">
						<IconButton icon={ArrowDownToLine} size={14} label="Pull" disabled={!!model.busy} onclick={() => model?.remote('pull')} />
					</Hideable>
					<Hideable id="git.push" label="Push">
						<IconButton icon={ArrowUpFromLine} size={14} label={!model.remotes.length ? 'Publish Repository' : status?.upstream ? 'Push' : 'Publish Branch'} disabled={!!model.busy} onclick={() => app.run('git.push')} />
					</Hideable>
					<Hideable id="git.sync" label="Sync">
						<IconButton icon={Repeat} size={14} label="Sync (pull, then push)" disabled={!!model.busy} onclick={() => model?.sync()} />
					</Hideable>
					{/if}
				</div>
			</header>
		</HideableGroup>
		<div class="commit">
			<textarea
				rows="3"
				placeholder="Message (Ctrl+Enter to commit on &quot;{model.branch ?? ''}&quot;)"
				aria-label="Commit message"
				bind:value={model.message}
				onkeydown={onMessageKey}
			></textarea>
			<button type="button" class="primary" disabled={!!model.busy || !items.length} onclick={() => model?.commit()}>
				<Check size={14} aria-hidden="true" />
				{model.busy ? `${model.busy}…` : hasStaged ? 'Commit' : 'Commit All'}
			</button>
		</div>
		{#if !desktop}
			<!-- The web version works on this device only (web-git.ts). -->
		{:else if !model.remotes.length && status?.head}
			<div class="publish">
				<button type="button" class="secondary" disabled={!!model.busy} onclick={() => app.run('git.publishRepository')}>
					<UploadCloud size={14} aria-hidden="true" />
					Publish to GitHub or GitLab…
				</button>
			</div>
		{:else if model.remotes.length && status?.branch && !status.upstream}
			<div class="publish">
				<button type="button" class="secondary" disabled={!!model.busy} onclick={() => app.run('git.push')}>
					<UploadCloud size={14} aria-hidden="true" />
					Publish Branch "{status.branch}"
				</button>
			</div>
		{/if}
		<div class="changes" role="tree" aria-label="Changes">
			{#if groups.length === 0}
				<p class="message">No changes.</p>
			{/if}
			{#each groups as group (group.id)}
				<div class="group-header">
					<button type="button" class="group-toggle" onclick={() => (collapsed[group.id] = !collapsed[group.id])}>
						<span class="twisty" class:open={!collapsed[group.id]}><ChevronRight size={14} aria-hidden="true" /></span>
						{group.label}
						<span class="count">{group.items.length}</span>
					</button>
					<div class="group-actions">
						{#if group.id === 'staged'}
							<IconButton icon={Minus} size={14} label="Unstage All" onclick={() => model?.unstage(group.items.map((i) => i.change.path))} />
						{:else}
							<IconButton icon={Undo} size={14} label="Discard All Changes" onclick={() => model?.discard(group.items)} />
							<IconButton icon={Plus} size={14} label="Stage All" onclick={() => model?.stage(group.items.map((i) => i.change.path))} />
						{/if}
					</div>
				</div>
				{#if !collapsed[group.id]}
					{#each group.items as item (`${group.id}:${item.change.path}`)}
						<div class="item" role="treeitem" aria-selected="false" title="{item.change.path}&#10;{describeLetter(item.letter)}">
							<button
								type="button"
								class="item-main"
								onclick={() => (group.id === 'conflicts' ? app.run('git.resolve', item.change.path) : app.run('git.openDiff', item.change.path, group.id === 'staged'))}
							>
								<FileIcon size={14} aria-hidden="true" />
								<span class="name" class:strike={item.letter === 'D'} style:color={item.color}>{basename(item.change.path)}</span>
								<span class="dir">{relDir(item)}</span>
							</button>
							<div class="item-actions">
								{#if item.letter !== 'D'}
									<IconButton icon={FileIcon} size={13} label="Open File" onclick={() => app.run('file.openPath', item.change.path)} />
								{/if}
								{#if group.id === 'staged'}
									<IconButton icon={Minus} size={13} label="Unstage" onclick={() => model?.unstage([item.change.path])} />
								{:else}
									<IconButton icon={Undo} size={13} label="Discard Changes" onclick={() => model?.discard([item])} />
									<IconButton icon={Plus} size={13} label="Stage" onclick={() => model?.stage([item.change.path])} />
								{/if}
							</div>
							<span class="letter" style:color={item.color}>{item.letter}</span>
						</div>
					{/each}
				{/if}
			{/each}
		</div>
	{/if}
</div>

<style>
	.git {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-panel);
		font-size: var(--cc-font-size-sm);
	}
	.message {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-3);
		margin: 0;
		padding: var(--cc-space-4);
		color: var(--cc-fg-muted);
	}
	.message p {
		margin: 0;
	}
	.header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-2) 0 var(--cc-space-3);
	}
	.branch {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
		height: 24px;
		padding: 0 var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		font-weight: var(--cc-font-weight-semibold);
	}
	.branch:hover {
		background: var(--cc-bg-hover);
	}
	.branch span:first-of-type {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sync {
		color: var(--cc-fg-muted);
		font-weight: normal;
		font-size: var(--cc-font-size-xs);
	}
	.actions {
		display: flex;
	}
	.actions :global(.spin svg) {
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.commit {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
	}
	textarea {
		resize: vertical;
		min-height: 48px;
		padding: var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	textarea:focus {
		outline: none;
		border-color: var(--cc-accent);
	}
	.primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-2);
		height: var(--cc-size-control);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: #fff;
		font: inherit;
	}
	.primary:disabled {
		opacity: 0.5;
	}
	.changes {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding-bottom: var(--cc-space-3);
	}
	.group-header {
		display: flex;
		align-items: center;
		height: 24px;
		padding-right: var(--cc-space-2);
	}
	.group-toggle {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--cc-space-1);
		height: 100%;
		padding: 0 var(--cc-space-2);
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.twisty {
		display: grid;
		place-items: center;
		transition: transform 0.1s;
	}
	.twisty.open {
		transform: rotate(90deg);
	}
	.count {
		margin-left: var(--cc-space-1);
		padding: 0 6px;
		border-radius: 8px;
		background: var(--cc-bg-active);
		font-weight: normal;
	}
	.group-actions,
	.item-actions {
		display: flex;
		opacity: 0;
	}
	.group-header:hover .group-actions,
	.item:hover .item-actions,
	.group-actions:focus-within,
	.item-actions:focus-within {
		opacity: 1;
	}
	.item {
		display: flex;
		align-items: center;
		height: 22px;
		padding-right: var(--cc-space-3);
	}
	.item:hover {
		background: var(--cc-bg-hover);
	}
	.item-main {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
		height: 100%;
		padding: 0 0 0 28px;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		text-align: left;
	}
	.name {
		white-space: nowrap;
	}
	.name.strike {
		text-decoration: line-through;
	}
	.dir {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.item-actions :global(.cc-icon-button) {
		width: 20px;
		height: 20px;
	}
	.letter {
		width: 14px;
		margin-left: var(--cc-space-2);
		text-align: center;
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
	}
	.publish {
		padding: 0 var(--cc-space-3) var(--cc-space-2);
	}
	.publish button {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-2);
		width: 100%;
		padding: var(--cc-space-1) var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-sm);
		cursor: pointer;
	}
	.publish button:hover:not(:disabled) {
		background: var(--cc-bg-hover);
	}
</style>
