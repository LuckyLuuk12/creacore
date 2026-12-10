<script lang="ts">
	import Download from '@lucide/svelte/icons/download';
	import PackagePlus from '@lucide/svelte/icons/package-plus';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { openExtensionDetails } from './index';
	import ExtensionIcon from './ExtensionIcon.svelte';
	import { compatibility } from './manifest';
	import { nodeAvailable } from './host/node.svelte';
	import * as registry from './registry';
	import type { RegistryExtension, SortBy } from './registry';
	import { extensionHost } from './state.svelte';

	let {}: PanelProps = $props();
	const app = getApp();
	const service = $derived(extensionHost.current);

	let query = $state('');
	let sort = $state<SortBy>('relevance');
	let results = $state<RegistryExtension[]>([]);
	let total = $state(0);
	let searching = $state(false);
	let error = $state<string | undefined>();
	let installing = $state<Record<string, boolean>>({});

	const PAGE = 30;
	let token = 0;

	async function load(append: boolean) {
		const mine = ++token;
		searching = true;
		error = undefined;
		try {
			// With no query the marketplace shows what is most used.
			const result = await registry.search(query.trim(), { offset: append ? results.length : 0, size: PAGE, sort: query.trim() ? sort : 'downloads' });
			if (mine !== token) return;
			results = append ? [...results, ...result.extensions] : result.extensions;
			total = result.totalSize;
		} catch (e) {
			if (mine === token) error = nativeErrorMessage(e);
		} finally {
			if (mine === token) searching = false;
		}
	}

	$effect(() => {
		void query;
		void sort;
		const timer = setTimeout(() => void load(false), 300);
		return () => clearTimeout(timer);
	});

	const installedIds = $derived(new Set(service?.installed.map((e) => e.id) ?? []));
	const installedMatches = $derived(
		(service?.installed ?? []).filter((e) => {
			const q = query.trim().toLowerCase();
			return !q || `${e.manifest.displayName ?? ''} ${e.manifest.name} ${e.manifest.publisher} ${e.manifest.description ?? ''}`.toLowerCase().includes(q);
		})
	);

	const keyOf = (e: { namespace: string; name: string }) => `${e.namespace}.${e.name}`.toLowerCase();

	async function install(e: RegistryExtension) {
		if (!service) return;
		const key = keyOf(e);
		installing = { ...installing, [key]: true };
		try {
			await service.install(e.namespace, e.name);
		} catch (err) {
			app.notifications.error(`Could not install ${e.displayName ?? e.name}`, nativeErrorMessage(err));
		} finally {
			installing = { ...installing, [key]: false };
		}
	}

	function count(n: number | undefined): string {
		if (!n) return '0';
		if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
		if (n >= 1000) return `${Math.round(n / 1000)}K`;
		return String(n);
	}

	const STATE_LABEL = { inactive: '', loading: 'Starting', active: 'Running', failed: 'Failed' } as const;
</script>

<div class="extensions">
	<div class="bar">
		<div class="search"><SearchInput bind:value={query} placeholder="Search Open VSX" label="Search extensions" /></div>
		<IconButton icon={PackagePlus} label="Install From VSIX…" onclick={() => app.run('vscode.installFromVsix')} />
		<IconButton icon={RefreshCw} label="Reload Extensions" onclick={() => app.run('vscode.restartExtensionHost')} />
	</div>

	{#if !service}
		<EmptyState title="Starting extensions…" />
	{:else}
		<div class="scroll">
			{#if installedMatches.length}
				<div class="section">Installed</div>
				{#each installedMatches as ext (ext.id)}
					{@const m = ext.manifest}
					{@const compat = compatibility(m, nodeAvailable())}
					{@const status = service.statusOf(ext.id)}
					{@const enabled = service.isEnabled(ext.id)}
					<div class="row" class:off={!enabled}>
						<button class="main" type="button" onclick={() => openExtensionDetails(app, m.publisher, m.name, m.displayName)} title={compat.summary}>
							<ExtensionIcon installedId={ext.id} path={m.icon} />
							<span class="text">
								<span class="name">{m.displayName ?? m.name}<span class="version">{m.version}</span></span>
								<span class="description">{m.description ?? ''}</span>
								<span class="meta">
									<span class="publisher">{m.publisher}</span>
									<span class={['badge', compat.support]}>{compat.support === 'full' ? 'Works' : compat.support === 'partial' ? 'Partly' : compat.code === 'node' ? 'Needs Node.js' : 'Unsupported'}</span>
									{#if enabled && STATE_LABEL[status.state]}<span class={['state', status.state]} title={status.error}>{STATE_LABEL[status.state]}</span>{/if}
									{#if !enabled}<span class="state">Off</span>{/if}
								</span>
							</span>
						</button>
						<div class="actions">
							<Button size="sm" variant="ghost" onclick={() => service.setEnabled(ext.id, !enabled)}>{enabled ? 'Turn Off' : 'Turn On'}</Button>
						</div>
					</div>
				{/each}
			{/if}

			<div class="section">{query.trim() ? `Open VSX${total ? ` (${total})` : ''}` : 'Popular on Open VSX'}</div>
			{#if query.trim()}
				<label class="sort">
					Sort by
					<select bind:value={sort}>
						<option value="relevance">Relevance</option>
						<option value="downloads">Downloads</option>
						<option value="rating">Rating</option>
						<option value="date">Last updated</option>
					</select>
				</label>
			{/if}
			{#if error}
				<EmptyState title="Open VSX could not be reached">{error}</EmptyState>
			{:else}
				{#each results as ext (keyOf(ext))}
					{@const key = keyOf(ext)}
					<div class="row">
						<button class="main" type="button" onclick={() => openExtensionDetails(app, ext.namespace, ext.name, ext.displayName)}>
							<ExtensionIcon url={ext.files.icon} />
							<span class="text">
								<span class="name">{ext.displayName ?? ext.name}</span>
								<span class="description">{ext.description ?? ''}</span>
								<span class="meta">
									<span class="publisher">{ext.namespace}{#if ext.verified}<span class="verified" title="Verified publisher">✓</span>{/if}</span>
									<span class="downloads"><Download size={11} aria-hidden="true" />{count(ext.downloadCount)}</span>
									{#if ext.averageRating}<span>★ {ext.averageRating.toFixed(1)}</span>{/if}
								</span>
							</span>
						</button>
						<div class="actions">
							{#if installedIds.has(key)}
								<span class="installed">Installed</span>
							{:else}
								<Button size="sm" variant="primary" disabled={installing[key]} onclick={() => install(ext)}>{installing[key] ? 'Installing…' : 'Install'}</Button>
							{/if}
						</div>
					</div>
				{:else}
					{#if !searching}<EmptyState title="No extensions found" />{/if}
				{/each}
				{#if results.length < total}
					<div class="more"><Button size="sm" disabled={searching} onclick={() => load(true)}>{searching ? 'Loading…' : 'Show More'}</Button></div>
				{/if}
			{/if}
			<p class="note">
				From Open VSX, the open registry for VS Code extensions. Themes, commands and extensions with a web version run here; extensions that need Node.js do not yet.
			</p>
		</div>
	{/if}
</div>

<style>
	.extensions {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: var(--cc-space-1);
		padding: var(--cc-space-2);
	}
	.search {
		flex: 1;
		min-width: 0;
	}
	.scroll {
		flex: 1;
		overflow: auto;
		padding-bottom: var(--cc-space-3);
	}
	.section {
		padding: var(--cc-space-2) var(--cc-space-3) var(--cc-space-1);
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--cc-fg-muted);
	}
	.sort {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 0 var(--cc-space-3) var(--cc-space-1);
		font-size: 12px;
		color: var(--cc-fg-muted);
	}
	.sort select {
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm, 4px);
		font: inherit;
	}
	.row {
		display: flex;
		align-items: flex-start;
		gap: var(--cc-space-1);
		padding: var(--cc-space-1) var(--cc-space-2);
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row.off {
		opacity: 0.6;
	}
	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		gap: var(--cc-space-2);
		align-items: flex-start;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		text-align: left;
		cursor: pointer;
		font: inherit;
	}
	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: 1px;
	}
	.name {
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.version {
		margin-left: var(--cc-space-1);
		font-weight: 400;
		font-size: 11px;
		color: var(--cc-fg-subtle);
	}
	.description {
		font-size: 12px;
		color: var(--cc-fg-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.meta {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		font-size: 11px;
		color: var(--cc-fg-subtle);
		min-width: 0;
	}
	.publisher {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.verified {
		margin-left: 2px;
		color: var(--cc-accent);
	}
	.downloads {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.badge,
	.state {
		padding: 0 5px;
		border-radius: 8px;
		border: 1px solid var(--cc-border);
		white-space: nowrap;
	}
	.badge.full {
		color: var(--cc-git-added, var(--cc-fg-muted));
	}
	.badge.partial {
		color: var(--cc-warning);
	}
	.badge.none {
		color: var(--cc-fg-subtle);
	}
	.state.active {
		color: var(--cc-accent);
	}
	.state.failed {
		color: var(--cc-danger);
	}
	.actions {
		flex-shrink: 0;
		padding-top: 2px;
	}
	.installed {
		font-size: 11px;
		color: var(--cc-fg-subtle);
	}
	.more {
		display: flex;
		justify-content: center;
		padding: var(--cc-space-2);
	}
	.note {
		margin: var(--cc-space-3);
		font-size: 11px;
		color: var(--cc-fg-subtle);
	}
</style>
