<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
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
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import UploadCloud from '@lucide/svelte/icons/cloud-upload';
	import { getApp } from '#lib/app/app-context.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { basename, dirname, relative, samePath } from '#lib/core/paths/paths.ts';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { describeLetter, sorted, type ChangeGroup, type ChangeItem, type Repository } from './git-model.svelte';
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

	/** With one repository that is the open folder itself, a list says nothing new. */
	const listed = $derived(!!model && (model.repositories.length > 1 || (!!model.root && !!app.project.root && !samePath(model.root, app.project.root) && app.project.contains(model.root))));
	let listOpen = $state(true);
	let filter = $state('');
	const long = $derived((model?.repositories.length ?? 0) > 8);
	const shown = $derived(!model ? [] : long ? sorted(model.repositories, filter) : model.repositories);
	/** The name, or the path when another repository has the same name. */
	const labelOf = (repo: Repository) => (model?.repositories.some((r) => r !== repo && r.name === repo.name) ? app.project.relative(repo.root) : repo.name);
	const pushes = $derived(desktop && app.settings.get('git.commitButton') === 'commitPush');
	const commit = () => model?.commit({ push: pushes });

	const relDir = (item: ChangeItem) => (model?.root && relative(model.root, dirname(item.change.path))) || '';

	function onMessageKey(event: KeyboardEvent) {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void commit();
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
	{:else if !model.root && model.problem}
		<div class="message">
			<p>There is a Git repository here, but Git cannot use it:</p>
			<p class="problem">{model.problem}</p>
			<button type="button" disabled={!!model.busy} onclick={() => void model?.reload()}>Try Again</button>
		</div>
	{:else if !model.root}
		<div class="message">
			<p>There is no Git repository in this folder{app.settings.get('git.searchDepth') ? ' or its subfolders' : ''}.</p>
			<button type="button" class="primary" disabled={!!model.busy} onclick={() => model?.init()}>Initialize Repository</button>
		</div>
	{:else}
		{#if listed}
			<div class="group-header">
				<button type="button" class="group-toggle" aria-expanded={listOpen} onclick={() => (listOpen = !listOpen)}>
					<span class="twisty" class:open={listOpen}><ChevronRight size={14} aria-hidden="true" /></span>
					Repositories
					<span class="count">{model.repositories.length}</span>
				</button>
			</div>
			{#if listOpen}
				{#if long}<div class="filter"><SearchInput bind:value={filter} placeholder="Filter repositories" label="Filter repositories" /></div>{/if}
				<div class="repositories" role="listbox" aria-label="Repositories">
					{#each shown as repo (repo.root)}
						{@const s = repo.status}
						<div class="repository" class:chosen={repo === model.active}>
							<button type="button" role="option" aria-selected={repo === model.active} title={repo.root} onclick={() => model?.select(repo)}>
								<span class="name">{labelOf(repo)}</span>
								<span class="dir">{repo.branch ?? ''}</span>
								{#if s && (s.ahead || s.behind)}<span class="sync">{s.behind}&#8595; {s.ahead}&#8593;</span>{/if}
								{#if repo.changed}<span class="count" title="{repo.changed} changed {repo.changed === 1 ? 'file' : 'files'}">{repo.changed}</span>{/if}
							</button>
							{#if desktop && s?.upstream && (s.ahead || s.behind)}
								<IconButton icon={Repeat} size={13} label="Sync {repo.name} (pull, then push)" class={repo.busy ? 'spin' : ''} disabled={!!repo.busy} onclick={() => model?.sync(repo)} />
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		{/if}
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
						<IconButton icon={RefreshCw} size={14} label="Refresh" class={model.busy ? 'spin' : ''} onclick={() => app.run('git.refresh')} />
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
			<div class="split">
				<button type="button" class="primary" disabled={!!model.busy || !items.length} onclick={commit}>
					<Check size={14} aria-hidden="true" />
					{model.busy ? `${model.busy}…` : `${hasStaged ? 'Commit' : 'Commit All'}${pushes ? ' & Push' : ''}`}
				</button>
				{#if desktop}
					<DropdownMenu.Root>
						<DropdownMenu.Trigger class="more" title="What this button does" aria-label="What the Commit button does"><ChevronDown size={14} aria-hidden="true" /></DropdownMenu.Trigger>
						<DropdownMenu.Portal>
							<DropdownMenu.Content class="cc-menu-content" align="end" sideOffset={2}>
								<DropdownMenu.RadioGroup value={pushes ? 'commitPush' : 'commit'} onValueChange={(value) => app.settings.set('git.commitButton', value === 'commitPush' ? 'commitPush' : 'commit')}>
									{#each [['commit', 'Commit'], ['commitPush', 'Commit & Push']] as [value, label] (value)}
										<DropdownMenu.RadioItem class="cc-menu-item" value={value!}>
											{#snippet children({ checked })}
												<span class="cc-menu-check">{#if checked}<Check size={14} aria-hidden="true" />{/if}</span>
												<span class="cc-menu-label">{label}</span>
											{/snippet}
										</DropdownMenu.RadioItem>
									{/each}
								</DropdownMenu.RadioGroup>
							</DropdownMenu.Content>
						</DropdownMenu.Portal>
					</DropdownMenu.Root>
				{/if}
			</div>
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
							<IconButton icon={Minus} size={14} label="Unstage All" onclick={() => model?.unstage(group.items)} />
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
									<IconButton icon={Minus} size={13} label="Unstage" onclick={() => model?.unstage([item])} />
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
	.message .problem {
		color: var(--cc-fg);
		overflow-wrap: anywhere;
		white-space: pre-wrap;
		user-select: text;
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
	.filter {
		padding: 0 var(--cc-space-3) var(--cc-space-1);
	}
	.repositories {
		flex: none;
		max-height: 176px;
		overflow: auto;
		padding-bottom: var(--cc-space-1);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.repository {
		display: flex;
		align-items: center;
		height: 22px;
		padding-right: var(--cc-space-2);
	}
	.repository:hover {
		background: var(--cc-bg-hover);
	}
	.repository.chosen {
		background: var(--cc-bg-active);
	}
	.repository > button:first-child {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
		height: 100%;
		padding: 0 var(--cc-space-1) 0 24px;
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
	}
	.repository .name {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.repository .dir {
		flex: 1;
	}
	.repository .count {
		background: var(--cc-bg-hover);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.repository :global(.cc-icon-button) {
		width: 20px;
		height: 20px;
	}
	.repository :global(.spin svg) {
		animation: spin 1s linear infinite;
	}
	.split {
		display: flex;
		gap: 1px;
	}
	.split .primary {
		flex: 1;
	}
	.split .primary:not(:last-child) {
		border-top-right-radius: 0;
		border-bottom-right-radius: 0;
	}
	.split :global(.more) {
		display: grid;
		flex: none;
		place-items: center;
		width: 26px;
		padding: 0;
		border: none;
		border-radius: 0 var(--cc-radius-sm) var(--cc-radius-sm) 0;
		background: var(--cc-accent);
		color: #fff;
	}
	.split :global(.more:hover) {
		filter: brightness(1.1);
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
