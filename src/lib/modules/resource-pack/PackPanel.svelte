<script lang="ts">
	import CircleX from '@lucide/svelte/icons/circle-x';
	import Info from '@lucide/svelte/icons/info';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import type { Issue } from './check';
	import { rangeLabel, VERSIONS } from './formats';
	import { packState } from './pack.svelte';

	let {}: PanelProps = $props();
	const app = getApp();
	const packs = $derived(packState.packs);
	const report = $derived(packs?.report);
	const meta = $derived(packs?.meta);
	const LIMIT = 300;
	let shown = $state<Issue['level'] | undefined>();
	const issues = $derived((report?.issues ?? []).filter((i) => !shown || i.level === shown));
	const LEVELS = [
		{ level: 'error', icon: CircleX, one: 'problem', many: 'problems' },
		{ level: 'warning', icon: TriangleAlert, one: 'warning', many: 'warnings' },
		{ level: 'info', icon: Info, one: 'note', many: 'notes' }
	] as const;
	const count = (level: Issue['level']) => report?.issues.filter((i) => i.level === level).length ?? 0;

	$effect(() => {
		// The first look, when the panel opens; later ones follow changes of files.
		if (packs && app.project.root && packs.looked !== app.project.root) void packs.refresh();
	});
</script>

{#if !app.project.root}
	<EmptyState title="No folder open">Open a folder with a Minecraft resource pack.</EmptyState>
{:else if packs && !packs.root}
	<EmptyState title={packs.busy ? 'Looking for packs…' : 'No resource pack here'}>
		{#if !packs.busy}
			<p>A resource pack has a pack.mcmeta file.</p>
			<Button variant="primary" onclick={() => app.run('resourcePack.new')}>New Resource Pack</Button>
		{/if}
	</EmptyState>
{:else if packs}
	<div class="pack">
		<div class="head">
			{#if packs.roots.length > 1}
				<select
					aria-label="Resource pack"
					value={packs.root}
					onchange={(e) => {
						packs.root = e.currentTarget.value;
						void packs.refresh();
					}}
				>
					{#each packs.roots as root (root)}<option value={root}>{app.project.relative(root) || root}</option>{/each}
				</select>
			{:else}
				<strong>{app.project.relative(packs.root!) || app.project.root.split(/[\\/]/).at(-1)}</strong>
			{/if}
			<IconButton icon={RefreshCw} size={14} label="Check Again" disabled={packs.busy} onclick={() => void packs.refresh()} />
		</div>
		{#if meta}
			{#if typeof meta.description === 'string'}
				<label>Description <input value={meta.description} onchange={(e) => void packs.setMeta({ description: e.currentTarget.value })} /></label>
			{/if}
			{#each [['from', 'From version'], ['to', 'To version']] as const as [key, label] (key)}
				<label>
					{label}
					<select
						value={meta[key]}
						onchange={(e) => {
							const value = Number(e.currentTarget.value);
							void packs.setMeta(key === 'from' ? { from: value, to: Math.max(value, meta.to) } : { to: value, from: Math.min(value, meta.from) });
						}}
					>
						{#if !VERSIONS.some((v) => v.format === meta[key])}<option value={meta[key]}>Format {meta[key]}</option>{/if}
						{#each VERSIONS.toReversed() as v (v.format)}<option value={v.format}>{v.label} ({v.format})</option>{/each}
					</select>
				</label>
			{/each}
			<p>Works in {rangeLabel(meta.from, meta.to)}.</p>
		{/if}
		<div class="buttons">
			<Button size="sm" onclick={() => app.run('resourcePack.texts')}>Languages and Sounds</Button>
			<Button size="sm" variant="primary" onclick={() => void packs.export()}>Export Zip</Button>
		</div>
		{#if report}
			<p>{report.counts.textures} textures, {report.counts.models} models, {report.counts.sounds} sounds, {report.counts.languages} languages.{report.fromGame ? ` Uses ${report.fromGame} files of the game itself, which cannot be checked here.` : ''}</p>
			<div class="levels">
				{#each LEVELS as l (l.level)}
					<button type="button" class={l.level} aria-pressed={shown === l.level} disabled={!count(l.level)} onclick={() => (shown = shown === l.level ? undefined : l.level)}><l.icon size={13} />{count(l.level)} {count(l.level) === 1 ? l.one : l.many}</button>
				{/each}
			</div>
			<ul>
				{#each issues.slice(0, LIMIT) as issue, i (i)}
					{@const Icon = LEVELS.find((l) => l.level === issue.level)!.icon}
					<li>
						<button type="button" title={issue.path} onclick={() => app.run('file.openPath', packs.path(issue.path))}>
							<span class={issue.level}><Icon size={13} /></span>
							<span>{issue.message}<small>{issue.path}</small></span>
						</button>
					</li>
				{:else}
					<li class="fine">{shown ? '' : 'Nothing wrong was found.'}</li>
				{/each}
				{#if issues.length > LIMIT}<li class="fine">And {issues.length - LIMIT} more.</li>{/if}
			</ul>
		{:else if packs.busy}
			<p>Checking…</p>
		{/if}
	</div>
{/if}

<style>
	.pack {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
		height: 100%;
		box-sizing: border-box;
		padding: var(--cc-space-3);
		overflow: auto;
		font-size: var(--cc-font-size-sm);
	}
	.head,
	label,
	.buttons,
	.levels {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	.head strong,
	.head select {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	label {
		justify-content: space-between;
	}
	label input,
	label select {
		width: 60%;
	}
	input,
	select {
		box-sizing: border-box;
		min-width: 0;
		height: 26px;
		padding: 0 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	p {
		margin: 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.levels {
		flex-wrap: wrap;
		padding-top: var(--cc-space-2);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.levels button {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: 999px;
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}
	.levels button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.levels button[aria-pressed='true'] {
		border-color: var(--cc-accent);
	}
	.error :global(svg) {
		color: #e5484d;
	}
	.warning :global(svg) {
		color: #e5a13a;
	}
	.info :global(svg) {
		color: var(--cc-fg-subtle);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li button {
		display: flex;
		gap: var(--cc-space-2);
		width: 100%;
		padding: var(--cc-space-1);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
		overflow-wrap: anywhere;
	}
	li button:hover {
		background: var(--cc-bg-hover);
	}
	li button > span:first-child {
		flex: none;
		padding-top: 2px;
	}
	small {
		display: block;
		color: var(--cc-fg-subtle);
	}
	.fine {
		padding: var(--cc-space-2) 0;
		color: var(--cc-fg-muted);
	}
</style>
