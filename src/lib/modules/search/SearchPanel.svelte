<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import CaseSensitive from '@lucide/svelte/icons/case-sensitive';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ChevronsDownUp from '@lucide/svelte/icons/chevrons-down-up';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Regex from '@lucide/svelte/icons/regex';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Replace from '@lucide/svelte/icons/replace';
	import ReplaceAll from '@lucide/svelte/icons/replace-all';
	import WholeWord from '@lucide/svelte/icons/whole-word';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import { basename, dirname } from '#lib/core/paths/paths.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import type { TextMatch } from './query';
	import type { SearchModel } from './search-model.svelte';
	import { searchState } from './state.svelte';
	import { keepScroll } from '#lib/shell/keep-scroll.ts';

	let {}: PanelProps = $props();
	const app = getApp();
	const model = $derived(searchState.model as SearchModel);

	const web = !isTauri();
	const touch = matchMedia('(pointer: coarse)').matches || document.documentElement.classList.contains('cc-touch');
	const ROW = touch ? 38 : 22;

	let input = $state<HTMLInputElement>();
	let list = $state<HTMLElement>();
	let scrollTop = $state(0);
	let height = $state(400);

	$effect(() => {
		if (!model.focusRequest) return;
		input?.focus();
		input?.select();
	});

	// Only the rows in view exist, so 10,000 matches scroll smoothly.
	const first = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 10));
	const visible = $derived(model.rows.slice(first, first + Math.ceil(height / ROW) + 20));

	const folderOf = (path: string) => {
		const folder = app.project.relative(dirname(path));
		return folder === dirname(path) ? '' : folder.replace(/\\/g, '/');
	};

	function parts(match: TextMatch) {
		const start = match.start - match.offset;
		const before = match.preview.slice(0, start);
		// Indentation says nothing here, and a long start would push the match out of view.
		const trimmed = before.trimStart();
		return { before: trimmed.length > 26 ? `…${trimmed.slice(-24)}` : trimmed, text: match.preview.slice(start, start + match.text.length), after: match.preview.slice(start + match.text.length) };
	}

	async function replaceAll() {
		const count = model.count;
		const files = model.results.length;
		const answer = await app.dialogs.confirm({
			title: 'Replace in Files',
			message: `Replace ${count} ${count === 1 ? 'match' : 'matches'} in ${files} ${files === 1 ? 'file' : 'files'} with "${model.replacement}"?`,
			buttons: [
				{ id: 'cancel', label: 'Cancel' },
				{ id: 'replace', label: 'Replace', kind: 'primary' }
			],
			cancelId: 'cancel'
		});
		if (answer === 'replace') await model.replace(model.results);
	}

	function toggle(key: 'matchCase' | 'wholeWord' | 'regex') {
		model[key] = !model[key];
		void model.run();
	}
</script>

<div class="panel">
	<div class="form">
		<div class="line">
			<IconButton icon={model.replacing ? ChevronDown : ChevronRight} label="Show replace" size={14} onclick={() => (model.replacing = !model.replacing)} />
			<div class="field">
				<input
					bind:this={input}
					bind:value={model.pattern}
					type="text"
					placeholder="Search"
					aria-label="Search"
					spellcheck="false"
					autocomplete="off"
					autocapitalize="off"
					oninput={() => model.schedule()}
					onkeydown={(e) => e.key === 'Enter' && void model.run()}
				/>
				<IconButton icon={CaseSensitive} label="Match case" size={15} active={model.matchCase} onclick={() => toggle('matchCase')} />
				<IconButton icon={WholeWord} label="Whole word" size={15} active={model.wholeWord} onclick={() => toggle('wholeWord')} />
				<IconButton icon={Regex} label="Regular expression" size={15} active={model.regex} onclick={() => toggle('regex')} />
			</div>
		</div>
		{#if model.replacing}
			<div class="line indent">
				<div class="field">
					<input
						bind:value={model.replacement}
						type="text"
						placeholder="Replace"
						aria-label="Replace"
						title={model.regex ? '$1 stands for the first group, $& for the whole match' : undefined}
						spellcheck="false"
						autocomplete="off"
						autocapitalize="off"
					/>
					<IconButton icon={ReplaceAll} label="Replace all" size={15} disabled={!model.count || model.searching} onclick={replaceAll} />
				</div>
			</div>
		{/if}
		{#if model.showFilters}
			<div class="line indent">
				<div class="field"><input bind:value={model.include} type="text" placeholder="Files to include, e.g. *.ts, src" aria-label="Files to include" spellcheck="false" autocapitalize="off" oninput={() => model.schedule()} /></div>
			</div>
			<div class="line indent">
				<div class="field"><input bind:value={model.exclude} type="text" placeholder="Files to exclude" aria-label="Files to exclude" spellcheck="false" autocapitalize="off" oninput={() => model.schedule()} /></div>
			</div>
			{#if !web}
				<label class="check indent"><input type="checkbox" bind:checked={model.useIgnoreFiles} onchange={() => void model.run()} /> Leave out files that .gitignore leaves out</label>
			{/if}
		{/if}
		<div class="status indent">
			<span class="count" aria-live="polite">
				{#if model.searching}Searching… {model.count || ''}
				{:else if model.pattern && !model.error && model.summary}
					{model.count} {model.count === 1 ? 'match' : 'matches'} in {model.results.length} {model.results.length === 1 ? 'file' : 'files'}
				{/if}
			</span>
			{#if model.searching}
				<IconButton icon={X} label="Stop searching" size={14} onclick={() => model.stop()} />
			{:else}
				<IconButton icon={RefreshCw} label="Search again" size={14} disabled={!model.pattern} onclick={() => void model.run()} />
			{/if}
			<IconButton icon={ChevronsDownUp} label="Collapse or expand all" size={14} disabled={!model.results.length} onclick={() => model.collapseAll()} />
			<IconButton icon={Ellipsis} label="Files to include and exclude" size={14} active={model.showFilters} onclick={() => (model.showFilters = !model.showFilters)} />
		</div>
	</div>

	{#if model.error}
		<p class="note error" role="alert">{model.error}</p>
	{:else if model.summary?.limited}
		<p class="note">Only the first {model.count.toLocaleString(locale())} matches are shown. Search for something more specific to see the rest.</p>
	{/if}
	{#if model.summary?.online}
		<div class="note undo">
			<span>Files left out because they are only online: {model.summary.online}</span>
			<Button size="sm" title="Downloads these files" onclick={() => ((model.onlineFiles = true), void model.run())}>Search Them Too</Button>
		</div>
	{/if}
	{#if model.summary?.tooLarge}
		<p class="note">{model.summary.tooLarge} {model.summary.tooLarge === 1 ? 'file' : 'files'} over 5 MB left out.</p>
	{/if}
	{#if model.summary?.timedOut.length}
		<p class="note">Too slow for this expression: {model.summary.timedOut.map((p) => basename(p)).join(', ')}</p>
	{/if}
	{#if model.undoable.length}
		<div class="note undo">
			<span>{model.undoable.length} {model.undoable.length === 1 ? 'file' : 'files'} written by the last replace.</span>
			<Button size="sm" onclick={() => model.undoReplace()}>Undo Replace</Button>
		</div>
	{/if}

	{#if !app.project.root}
		<EmptyState title="No folder open">Open a folder to search its files.</EmptyState>
	{:else if model.summary && !model.results.length}
		<EmptyState title="No matches">Check the options and the files to include and exclude.</EmptyState>
	{/if}

	<div class="results" role="tree" aria-label="Search results" bind:this={list} bind:clientHeight={height} {@attach keepScroll} onscroll={() => (scrollTop = list?.scrollTop ?? 0)}>
		<div class="spacer" style:height="{model.rows.length * ROW}px">
			{#each visible as row, i (first + i)}
				<div class="row" style:top="{(first + i) * ROW}px" style:height="{ROW}px" class:active={row.kind === 'match' && row.match === model.current} role="treeitem" aria-selected={row.kind === 'match' && row.match === model.current} aria-level={row.kind === 'file' ? 1 : 2} aria-expanded={row.kind === 'file' ? !model.collapsed.has(row.file.path) : undefined}>
					{#if row.kind === 'file'}
						<button type="button" class="open" title={row.file.path} onclick={() => model.toggle(row.file.path)}>
							{#if model.collapsed.has(row.file.path)}<ChevronRight size={14} aria-hidden="true" />{:else}<ChevronDown size={14} aria-hidden="true" />{/if}
							<FileIcon name={basename(row.file.path)} size={15} />
							<span class="name">{basename(row.file.path)}</span>
							<span class="folder">{folderOf(row.file.path)}</span>
						</button>
						<span class="badge">{row.file.matches.length}</span>
						{#if model.replacing}<button type="button" class="act" aria-label="Replace in this file" title="Replace in this file" onclick={() => model.replace([row.file])}><ReplaceAll size={13} /></button>{/if}
						<button type="button" class="act" aria-label="Leave out this file" title="Leave out this file" onclick={() => model.dismiss(row.file)}><X size={13} /></button>
					{:else}
						{@const p = parts(row.match)}
						<button type="button" class="open match" title={`Line ${row.match.line + 1}: ${row.match.preview.trim()}`} onclick={() => model.open(row.file, row.match)}>
							<span class="text">{p.before}{#if model.replacing}<del>{p.text}</del><ins>{model.previewReplacement(row.match)}</ins>{:else}<mark>{p.text}</mark>{/if}{p.after}</span>
						</button>
						{#if model.replacing}<button type="button" class="act" aria-label="Replace this match" title="Replace this match" onclick={() => model.replace([{ path: row.file.path, matches: [row.match] }])}><Replace size={13} /></button>{/if}
						<button type="button" class="act" aria-label="Leave out this match" title="Leave out this match" onclick={() => model.dismiss(row.file, row.match)}><X size={13} /></button>
					{/if}
				</div>
			{/each}
		</div>
	</div>
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	.form {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-1);
		padding: var(--cc-space-2) var(--cc-space-3) var(--cc-space-1) var(--cc-space-1);
	}
	.line {
		display: flex;
		align-items: center;
	}
	.line > :global(.cc-icon-button) {
		width: 20px;
	}
	.indent {
		margin-left: 20px;
	}
	.field {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		height: var(--cc-size-control);
		padding-right: 2px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
	}
	.field:focus-within {
		border-color: var(--cc-focus-ring);
	}
	.field input {
		flex: 1;
		min-width: 0;
		height: 100%;
		padding: 0 var(--cc-space-3);
		border: none;
		outline: none;
		background: transparent;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
	}
	.field :global(.cc-icon-button) {
		width: 22px;
		height: calc(100% - 4px);
	}
	.field :global(.cc-icon-button.active) {
		background: var(--cc-accent-muted);
		color: var(--cc-accent);
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.status {
		display: flex;
		align-items: center;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.count {
		flex: 1;
	}
	.status :global(.cc-icon-button) {
		width: 24px;
		height: 22px;
	}
	:global(.cc-touch) .status :global(.cc-icon-button) {
		width: 38px;
		height: 38px;
	}
	.note {
		margin: 0;
		padding: var(--cc-space-1) var(--cc-space-3) var(--cc-space-1) 24px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.error {
		color: var(--cc-danger);
	}
	.undo {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--cc-space-2);
	}
	.results {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}
	.spacer {
		position: relative;
	}
	.row {
		position: absolute;
		left: 0;
		right: 0;
		display: flex;
		align-items: center;
		padding-right: var(--cc-space-2);
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row.active {
		background: var(--cc-bg-selected);
	}
	.open {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--cc-space-1);
		height: 100%;
		padding: 0 0 0 var(--cc-space-1);
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
		text-align: left;
	}
	.open :global(svg),
	.open :global(img) {
		flex: none;
	}
	.match {
		padding-left: 40px;
	}
	.name {
		white-space: nowrap;
	}
	.folder {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: pre;
	}
	mark {
		border-radius: 2px;
		background: var(--cc-editor-match);
		color: inherit;
	}
	del {
		background: color-mix(in srgb, var(--cc-danger) 25%, transparent);
	}
	ins {
		background: color-mix(in srgb, var(--cc-success) 25%, transparent);
		text-decoration: none;
	}
	.badge {
		flex: none;
		min-width: 18px;
		padding: 0 5px;
		border-radius: 9px;
		background: var(--cc-bg-active);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		line-height: 16px;
		text-align: center;
	}
	.act {
		flex: none;
		display: none;
		place-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.row:hover .act,
	.row:focus-within .act,
	:global(.cc-touch) .act {
		display: grid;
	}
	.act:hover {
		background: var(--cc-bg-active);
		color: var(--cc-fg);
	}
</style>
