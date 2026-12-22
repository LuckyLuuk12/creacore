<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { ContextMenu } from 'bits-ui';
	import { untrack } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { codicon } from './codicons';
	import ExtensionFileIcon from './ExtensionFileIcon.svelte';
	import type { TreeItemData } from './host/protocol';
	import { VIEW_PANEL, type MenuAction } from './host/views.svelte';
	import { extensionHost } from './state.svelte';
	import WebviewFrame from './WebviewFrame.svelte';

	/** A view of an extension: a tree of rows, or a page of its own. */
	let { panel }: PanelProps = $props();
	const app = getApp();
	const id = $derived(panel.id.slice(VIEW_PANEL.length));
	const views = $derived(extensionHost.current?.views);
	const view = $derived(views?.view(id));

	/** Rows by the handle of their parent ('' for the top). */
	const rows = new SvelteMap<string, TreeItemData[]>();
	const open = new SvelteSet<string>();
	const closed = new SvelteSet<string>();
	const checks = new SvelteMap<string, boolean>();
	let selected = $state<string>();
	let phase = $state<'loading' | 'ready' | 'none'>('loading');
	let menuRow = $state<TreeItemData>();

	const isOpen = (row: TreeItemData) => open.has(row.handle) || (row.state === 2 && !closed.has(row.handle));

	/** Asks for rows, and again for those below that were open. */
	async function load(handle = ''): Promise<void> {
		if (!view || !views) return;
		const list = await views.children(view, handle || undefined);
		if (!list) {
			if (!handle) phase = 'none';
			return;
		}
		rows.set(handle, list);
		if (!handle) phase = 'ready';
		await Promise.all(list.filter((r) => r.state && isOpen(r)).map((r) => load(r.handle)));
	}

	$effect(() => {
		const current = view;
		if (!current || !views) return;
		void current.version;
		untrack(() => {
			current.error = undefined;
			const work = current.info.type === 'webview' ? views.openView(current).then((ok) => (phase = ok ? 'ready' : 'none')) : load();
			void work.catch((error: unknown) => {
				current.error = error instanceof Error ? error.message : String(error);
				phase = 'none';
			});
		});
	});

	// Only some rows changed.
	$effect(() => {
		const stale = view?.stale;
		if (!stale?.length || !view) return;
		view.stale = [];
		for (const handle of new Set(stale)) if (rows.has(handle)) void load(handle).catch(() => undefined);
	});

	$effect(() => {
		const wanted = view?.reveal;
		if (!wanted?.handle) return;
		if (wanted.select) selected = wanted.handle;
		if (wanted.expand) untrack(() => void setOpen(wanted.handle!, true));
	});

	$effect(() => {
		const current = view;
		if (!current || !views || current.info.type === 'webview') return;
		void views.tell(current, 'tree.visible', true).catch(() => undefined);
		return () => void views.tell(current, 'tree.visible', false).catch(() => undefined);
	});

	$effect(() => {
		if (view?.title) panel.setTitle(view.title);
	});

	async function setOpen(handle: string, expand: boolean) {
		if (expand) {
			open.add(handle);
			closed.delete(handle);
			if (!rows.has(handle)) await load(handle).catch(() => undefined);
		} else {
			open.delete(handle);
			closed.add(handle);
		}
		if (view) void views?.tell(view, 'tree.expanded', handle, expand);
	}

	function press(row: TreeItemData) {
		selected = row.handle;
		if (!view || !views) return;
		void views.tell(view, 'tree.selected', row.handle);
		if (row.runs) void views.run(view, row.handle);
		else if (row.state) void setOpen(row.handle, !isOpen(row));
	}

	function check(row: TreeItemData, on: boolean) {
		checks.set(row.handle, on);
		if (view) void views?.tell(view, 'tree.checked', row.handle, on);
	}

	const actionsOf = (row: TreeItemData): MenuAction[] => views?.actions('view/item/context', { view: id, viewItem: row.context }) ?? [];
	const titleActions = $derived(views?.actions('view/title', { view: id }) ?? []);
	const menuItems = $derived(menuRow ? actionsOf(menuRow).filter((a) => !a.inline) : []);
	const welcome = $derived(view?.info.welcome.filter((w) => views?.holds(w.when, id)) ?? []);
	const plainText = (markdown: string) => markdown.replace(/[*_`]/g, '');

	function onKey(event: KeyboardEvent, row: TreeItemData) {
		const list = [...((event.currentTarget as HTMLElement).closest('.tree')?.querySelectorAll<HTMLElement>('.row') ?? [])];
		const at = list.indexOf(event.currentTarget as HTMLElement);
		if (event.key === 'ArrowDown') list[at + 1]?.focus();
		else if (event.key === 'ArrowUp') list[at - 1]?.focus();
		else if (event.key === 'ArrowRight' && row.state && !isOpen(row)) void setOpen(row.handle, true);
		else if (event.key === 'ArrowLeft' && row.state && isOpen(row)) void setOpen(row.handle, false);
		else if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) press(row);
		else return;
		event.preventDefault();
	}

	function onLink(event: MouseEvent) {
		const href = (event.target as Element).closest('a')?.getAttribute('href');
		if (!href) return;
		event.preventDefault();
		views?.follow(href);
	}
</script>

{#snippet buttons(actions: MenuAction[], run: (a: MenuAction) => void)}
	{#each actions as action, i (`${action.command}:${i}`)}
		{#if action.icon}
			<IconButton icon={action.icon} size={13} label={action.title} onclick={(e) => (e.stopPropagation(), run(action))} />
		{:else}
			<button type="button" class="text-action" onclick={(e) => (e.stopPropagation(), run(action))}>{action.title}</button>
		{/if}
	{/each}
{/snippet}

{#snippet branch(list: TreeItemData[], depth: number)}
	{#each list as row (row.handle)}
		{@const inline = actionsOf(row).filter((a) => a.inline)}
		{@const Icon = row.icon && 'codicon' in row.icon ? codicon(row.icon.codicon) : undefined}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="row"
			class:selected={selected === row.handle}
			style:padding-left="{4 + depth * 12}px"
			role="treeitem"
			aria-selected={selected === row.handle}
			aria-expanded={row.state ? isOpen(row) : undefined}
			aria-level={depth + 1}
			tabindex="0"
			title={row.tooltip ? plainText(row.tooltip) : row.description ? `${row.label} ${row.description}` : row.label}
			onclick={() => press(row)}
			onkeydown={(e) => onKey(e, row)}
			oncontextmenu={() => (menuRow = row)}
		>
			<button type="button" class="twist" class:open={isOpen(row)} class:hidden={!row.state} tabindex="-1" aria-label={isOpen(row) ? 'Close' : 'Open'} onclick={(e) => (e.stopPropagation(), void setOpen(row.handle, !isOpen(row)))}>
				<ChevronRight size={13} aria-hidden="true" />
			</button>
			{#if row.checked !== undefined}
				<input type="checkbox" checked={checks.get(row.handle) ?? row.checked} aria-label={row.label} onclick={(e) => e.stopPropagation()} onchange={(e) => check(row, e.currentTarget.checked)} />
			{/if}
			{#if Icon}<Icon size={14} aria-hidden="true" />
			{:else if row.icon && 'light' in row.icon && view}<ExtensionFileIcon id={view.info.extension} light={row.icon.light} dark={row.icon.dark} />
			{:else if row.resource}<FileIcon name={row.resource} folder={!!row.state} expanded={isOpen(row)} size={14} />{/if}
			<span class="label">{row.label}</span>
			{#if row.description}<span class="description">{row.description}</span>{/if}
			{#if inline.length}<span class="inline">{@render buttons(inline, (a) => view && void views?.run(view, row.handle, a.command))}</span>{/if}
		</div>
		{#if row.state && isOpen(row)}{@render branch(rows.get(row.handle) ?? [], depth + 1)}{/if}
	{/each}
{/snippet}

<div class="view">
	{#if titleActions.length || view?.description}
		<header>
			<span class="description">{view?.description ?? ''}</span>
			{@render buttons(titleActions, (a) => void views?.runCommand(a.command, []))}
		</header>
	{/if}
	{#if view?.message}<p class="message">{plainText(view.message)}</p>{/if}
	{#if !view || view.error}
		<EmptyState title="This view cannot be shown">{view?.error ?? 'Its extension is not running.'}</EmptyState>
	{:else if view.webview}
		<div class="page"><WebviewFrame webview={view.webview} /></div>
	{:else if rows.get('')?.length}
		<ContextMenu.Root onOpenChange={(o) => !o && (menuRow = undefined)}>
			<ContextMenu.Trigger class="extension-tree" disabled={!menuItems.length && !!menuRow}>
				<div class="tree" role="tree" aria-label={view.info.name}>{@render branch(rows.get('')!, 0)}</div>
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				{#if menuItems.length}
					<ContextMenu.Content class="cc-menu-content">
						{#each menuItems as item, i (item.command)}
							{#if i && menuItems[i - 1]!.group !== item.group}<ContextMenu.Separator class="cc-menu-separator" />{/if}
							<ContextMenu.Item class="cc-menu-item" onSelect={() => menuRow && void views?.run(view, menuRow.handle, item.command)}>
								<span class="cc-menu-check"></span><span class="cc-menu-label">{item.title}</span>
							</ContextMenu.Item>
						{/each}
					</ContextMenu.Content>
				{/if}
			</ContextMenu.Portal>
		</ContextMenu.Root>
	{:else if phase === 'loading'}
		<EmptyState title="Loading…"></EmptyState>
	{:else if welcome.length}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="welcome" onclick={onLink}>
			{#each welcome as w, i (i)}
				<!-- Cleaned by the service: no scripts, frames or pictures. -->
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				{@html views?.renderWelcome(w.contents) ?? ''}
			{/each}
		</div>
	{:else}
		<EmptyState title="Nothing here">The extension has nothing to show in this view.</EmptyState>
	{/if}
</div>

<style>
	.view {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-panel);
		font-size: var(--cc-font-size-sm);
	}
	header {
		display: flex;
		align-items: center;
		min-height: 28px;
		flex: none;
		padding: 0 var(--cc-space-2) 0 var(--cc-space-4);
	}
	header .description {
		flex: 1;
	}
	.message {
		margin: 0;
		padding: var(--cc-space-2) var(--cc-space-4);
		color: var(--cc-fg-muted);
	}
	.page {
		flex: 1;
		min-height: 0;
	}
	:global(.extension-tree) {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 5px;
		height: 22px;
		padding-right: var(--cc-space-2);
		white-space: nowrap;
		cursor: pointer;
		user-select: none;
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row.selected {
		background: var(--cc-bg-selected);
	}
	.row:focus-visible {
		outline: 1px solid var(--cc-focus-ring);
		outline-offset: -1px;
	}
	.row :global(svg) {
		flex: none;
	}
	.twist {
		display: grid;
		flex: none;
		place-items: center;
		width: 16px;
		height: 16px;
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-fg-muted);
		cursor: pointer;
	}
	.twist.open {
		transform: rotate(90deg);
	}
	.twist.hidden {
		visibility: hidden;
	}
	.label,
	.description {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.description {
		flex: 1;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.inline {
		display: flex;
		margin-left: auto;
		opacity: 0;
	}
	.row:hover .inline,
	.row:focus-within .inline,
	.row.selected .inline {
		opacity: 1;
	}
	@media (hover: none) {
		.inline {
			opacity: 1;
		}
	}
	.text-action {
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg-muted);
		font: inherit;
		cursor: pointer;
	}
	.text-action:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.welcome {
		overflow: auto;
		padding: var(--cc-space-3) var(--cc-space-4);
		color: var(--cc-fg-muted);
		line-height: 1.5;
	}
	.welcome :global(a) {
		color: var(--cc-syntax-link);
	}
</style>
