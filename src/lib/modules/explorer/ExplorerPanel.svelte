<script lang="ts">
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import { ContextMenu } from 'bits-ui';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FilePlus from '@lucide/svelte/icons/file-plus';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import ListCollapse from '@lucide/svelte/icons/list-collapse';
	import ListTree from '@lucide/svelte/icons/list-tree';
	import FolderX from '@lucide/svelte/icons/folder-x';
	import { getApp } from '#lib/app/app-context.ts';
	import { copyInto, draggingFiles, droppedItems } from '#lib/app/external-files.ts';
	import { basename, dirname } from '#lib/core/paths/paths.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import ContextMenuEntries from '#lib/shell/ContextMenuEntries.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import type { DisplayRow } from './explorer-model.svelte';
	import type { Row } from './tree';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import { thumbnailKind } from '#lib/app/thumbnails.ts';
	import HoverPreview, { type Hovered } from './HoverPreview.svelte';
	import RowThumbnail from './RowThumbnail.svelte';
	import { explorerModel, EXPLORER_CONTEXT_MENU, refreshSystemClipboard, setExplorerContext } from './index';
	import { keepScroll } from '#lib/shell/keep-scroll.ts';

	let { panel: _panel }: PanelProps = $props();
	const app = getApp();
	const model = $derived(explorerModel());

	const ROW_HEIGHT = 22;
	const OVERSCAN = 8;
	let scroller = $state<HTMLElement>();
	let scrollTop = $state(0);
	let viewportHeight = $state(400);
	let dropTarget = $state<string | undefined>();
	let menuArgs = $state<unknown[]>([]);

	const rows = $derived(model?.rows ?? []);
	const indent = $derived(app.settings.get('explorer.indent'));
	const guides = $derived(app.settings.get('explorer.indentGuides'));
	const first = $derived(Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
	const last = $derived(Math.min(rows.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN));
	const visibleRows = $derived(rows.slice(first, last).map((row, i) => ({ row, index: first + i })));
	const activePath = $derived(app.editorArea.activeDocument?.resource);
	const thumbnails = $derived(app.settings.get('explorer.thumbnails') !== false);
	const hoverPreviews = $derived(app.settings.get('explorer.hoverPreview') !== false);

	// ---- previews of pictures and videos ------------------------------------------

	/** The file a row shows (the first of a group, as its icon does). */
	function fileOf(row: Row): { path: string; name: string; size?: number; modified?: number } | undefined {
		if (row.kind === 'group') {
			const first = row.members![0]!;
			return { path: first.path, name: first.name, size: first.size, modified: first.modified };
		}
		if (row.kind !== 'file') return undefined;
		return { path: row.path, name: row.name, size: row.entry?.size, modified: row.entry?.modified };
	}

	let hovered = $state<Hovered>();
	let hoverTimer: ReturnType<typeof setTimeout> | undefined;

	function hoverStart(event: PointerEvent, row: Row) {
		clearTimeout(hoverTimer);
		hovered = undefined;
		const file = hoverPreviews ? fileOf(row) : undefined;
		const kind = file && thumbnailKind(file.path);
		if (!file || !kind || event.pointerType === 'touch') return;
		const target = event.currentTarget as HTMLElement;
		hoverTimer = setTimeout(() => {
			if (!target.isConnected) return;
			hovered = { path: file.path, kind, label: app.project.relative(file.path), size: file.size, version: file.modified, rect: target.getBoundingClientRect() };
		}, 450);
	}

	function hoverEnd() {
		clearTimeout(hoverTimer);
		hovered = undefined;
	}

	// Expanded folders that are not loaded yet are loaded when they show up.
	$effect(() => {
		for (const row of rows) if (row.kind === 'folder' && row.loading) void model?.load(row.path);
	});

	function scrollIntoView(id: string | undefined) {
		if (!scroller || !id) return;
		const index = rows.findIndex((r) => r.id === id);
		if (index < 0) return;
		const top = index * ROW_HEIGHT;
		if (top < scroller.scrollTop) scroller.scrollTop = top;
		else if (top + ROW_HEIGHT > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + ROW_HEIGHT - scroller.clientHeight;
	}

	$effect(() => {
		const focused = model?.focused;
		queueMicrotask(() => scrollIntoView(focused));
	});

	function open(row: Row) {
		if (row.kind === 'file') void app.run('file.openPath', row.path);
		else model?.toggle(row);
	}

	function onRowClick(event: MouseEvent, row: Row) {
		if (!model) return;
		if (event.ctrlKey || event.metaKey) return model.select(row.id, 'toggle');
		if (event.shiftKey) return model.select(row.id, 'range');
		model.select(row.id);
		if (row.kind !== 'file' || app.settings.get('explorer.openOnSingleClick')) open(row);
	}

	function onKeydown(event: KeyboardEvent) {
		if (!model || model.edit) return;
		const list = rows.filter((r): r is Row => r.kind !== 'input');
		const index = list.findIndex((r) => r.id === model.focused);
		const row = list[index];
		const move = (to: number) => {
			const target = list[Math.max(0, Math.min(list.length - 1, to))];
			if (target) model.select(target.id, event.shiftKey ? 'range' : 'replace');
		};
		switch (event.key) {
			case 'ArrowDown':
				move(index + 1);
				break;
			case 'ArrowUp':
				move(index < 0 ? 0 : index - 1);
				break;
			case 'Home':
				move(0);
				break;
			case 'End':
				move(list.length - 1);
				break;
			case 'ArrowRight':
				if (row && row.kind !== 'file' && !row.expanded) model.setExpanded(row, true);
				else move(index + 1);
				break;
			case 'ArrowLeft':
				if (row && row.kind !== 'file' && row.expanded) model.setExpanded(row, false);
				else if (row) {
					const parent = list.find((r) => r.kind === 'folder' && r.path === row.parent);
					if (parent) model.select(parent.id);
				}
				break;
			case 'Enter':
				if (row) open(row);
				break;
			case ' ':
				if (row?.kind === 'file') void app.run('file.openPath', row.path);
				break;
			default:
				return;
		}
		event.preventDefault();
	}

	function onContextMenu(event: MouseEvent) {
		if (!model) return;
		// Commands such as Rename and Delete apply while the tree has focus.
		scroller?.focus({ preventScroll: true });
		app.context.set('explorerFocus', true);
		const element = (event.target as HTMLElement).closest<HTMLElement>('[data-row-id]');
		const row = element ? model.rowById(element.dataset.rowId) : undefined;
		if (row && !model.selection.has(row.id)) model.select(row.id);
		if (!row) model.selection.clear();
		const paths = row ? model.selectedPaths() : [];
		const target = row ? (row.kind === 'group' ? row.members![0]!.path : row.path) : model.root;
		setExplorerContext(app, row, paths.length);
		menuArgs = [target, paths];
	}

	// ---- drag and drop -------------------------------------------------------------------

	const MIME = 'application/x-creacore-paths';

	function onDragStart(event: DragEvent, row: Row) {
		if (!model || !event.dataTransfer) return;
		if (!model.selection.has(row.id)) model.select(row.id);
		const paths = model.selectedPaths();
		event.dataTransfer.setData(MIME, JSON.stringify(paths));
		event.dataTransfer.setData('text/plain', paths.join('\n'));
		event.dataTransfer.effectAllowed = 'copyMove';
	}

	function dropFolder(row: Row | undefined): string | undefined {
		if (!row) return model?.root;
		return row.kind === 'folder' ? row.path : row.parent;
	}

	/** Files from the file manager are copied in; archives and their contents are read-only. */
	function acceptsFiles(folder: string | undefined): folder is string {
		return !!folder && !!model && !model.inArchive(folder) && !rows.some((r) => r.kind === 'folder' && r.path === folder && r.entry?.archive);
	}

	function onDragOver(event: DragEvent, row?: Row) {
		const external = draggingFiles(event.dataTransfer);
		if (!event.dataTransfer || (!external && !event.dataTransfer.types.includes(MIME))) return;
		const target = dropFolder(row);
		if (external && !acceptsFiles(target)) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = external || event.ctrlKey || event.altKey ? 'copy' : 'move';
		dropTarget = target;
	}

	function onDrop(event: DragEvent, row?: Row) {
		const target = dropFolder(row);
		dropTarget = undefined;
		if (!target || !model) return;
		if (draggingFiles(event.dataTransfer)) {
			if (!acceptsFiles(target)) return;
			event.preventDefault();
			event.stopPropagation();
			const explorer = model;
			void droppedItems(event)
				.then((items) => copyInto(app, items, target))
				.then((written) => (written[0] ? explorer.reveal(written[0]) : undefined));
			return;
		}
		const raw = event.dataTransfer?.getData(MIME);
		if (!raw) return;
		event.preventDefault();
		event.stopPropagation();
		void model.move(JSON.parse(raw) as string[], target, event.ctrlKey || event.altKey);
	}

	// ---- inline input --------------------------------------------------------------------

	function autofocus(node: HTMLInputElement, select: 'stem' | 'all') {
		node.focus();
		const dot = node.value.lastIndexOf('.');
		if (select === 'stem' && dot > 0) node.setSelectionRange(0, dot);
		else node.select();
	}

	function onInputKey(event: KeyboardEvent) {
		event.stopPropagation();
		if (event.key === 'Enter') void model?.commitEdit((event.currentTarget as HTMLInputElement).value);
		else if (event.key === 'Escape') model?.cancelEdit();
	}

	const editError = $derived(model?.edit ? model.validate(model.edit.value) : undefined);

	function rowTitle(row: Row): string {
		if (row.kind === 'group') return row.members!.map((m) => m.name).join('\n');
		const decoration = app.fileDecorations.get(row.path, row.kind === 'folder');
		return [app.project.relative(row.path), decoration?.tooltip].filter(Boolean).join('\n');
	}
</script>

{#snippet guideLines(depth: number)}
	{#if guides !== 'none'}
		{#each { length: depth } as _, level (level)}
			<span class="guide" style:left="{12 + level * indent + 7}px"></span>
		{/each}
	{/if}
{/snippet}

{#snippet nameInput(depth: number, kind: 'newFile' | 'newFolder' | 'rename', row?: Row)}
	<div class="row editing" style:height="{ROW_HEIGHT}px" style:padding-left="{12 + depth * indent}px">
		{@render guideLines(depth)}
		<span class="twisty"></span>
		<span class="icon"><FileIcon name={model?.edit?.value ?? ''} folder={kind === 'newFolder' || row?.kind === 'folder'} size={16} /></span>
		<div class="input-wrap">
			<input
				class:invalid={!!editError}
				value={model?.edit?.value ?? ''}
				aria-label={kind === 'rename' ? 'New name' : kind === 'newFile' ? 'File name' : 'Folder name'}
				spellcheck="false"
				use:autofocus={kind === 'rename' && row?.kind === 'file' ? 'stem' : 'all'}
				oninput={(e) => model?.edit && (model.edit.value = e.currentTarget.value)}
				onkeydown={onInputKey}
				onblur={(e) => {
					if (model?.edit && !model.validate(e.currentTarget.value) && e.currentTarget.value.trim()) void model.commitEdit(e.currentTarget.value);
					else model?.cancelEdit();
				}}
			/>
			{#if editError}<div class="input-error" role="alert">{editError}</div>{/if}
		</div>
	</div>
{/snippet}

{#snippet treeRow(row: Row)}
	{@const decoration = row.kind === 'group' ? undefined : app.fileDecorations.get(row.path, row.kind === 'folder')}
	{@const file = thumbnails ? fileOf(row) : undefined}
	<!-- Keyboard input is handled by the tree (arrow keys, Enter), not per row. -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		class="row"
		class:selected={model?.selection.has(row.id)}
		class:focused={model?.focused === row.id}
		class:active={row.kind === 'file' && activePath === row.path}
		class:cut={model?.clipboard?.cut && model.clipboard.paths.includes(row.path)}
		class:drop={row.kind === 'folder' && dropTarget === row.path}
		class:faded={decoration?.faded}
		style:height="{ROW_HEIGHT}px"
		style:padding-left="{12 + row.depth * indent}px"
		data-row-id={row.id}
		role="treeitem"
		aria-level={row.depth + 1}
		aria-expanded={row.kind === 'file' ? undefined : !!row.expanded}
		aria-selected={model?.selection.has(row.id) ?? false}
		tabindex="-1"
		title={hoverPreviews && fileOf(row) && thumbnailKind(fileOf(row)!.path) ? undefined : rowTitle(row)}
		draggable="true"
		onpointerenter={(e) => hoverStart(e, row)}
		onpointerleave={hoverEnd}
		onpointerdown={hoverEnd}
		onclick={(e) => onRowClick(e, row)}
		ondblclick={() => row.kind === 'file' && app.run('file.openPath', row.path)}
		ondragstart={(e) => (hoverEnd(), onDragStart(e, row))}
		ondragover={(e) => onDragOver(e, row)}
		ondragleave={() => (dropTarget = undefined)}
		ondrop={(e) => onDrop(e, row)}
	>
		{@render guideLines(row.depth)}
		<span class="twisty" class:open={row.expanded}>
			{#if row.kind !== 'file' && !(row.kind === 'folder' && row.empty)}<ChevronRight size={14} aria-hidden="true" />{/if}
		</span>
		<span class={['icon', row.kind]}>
			{#if file && thumbnailKind(file.path)}
				<RowThumbnail path={file.path} name={file.name} version={file.modified} />
			{:else}
				<FileIcon name={row.kind === 'group' ? row.members![0]!.name : row.name} folder={row.kind === 'folder' && !row.entry?.archive} expanded={row.expanded} size={16} />
			{/if}
		</span>
		<span class="name" style:color={decoration?.color} class:strike={decoration?.strikethrough}>
			{#if row.segments}
				{#each row.segments as segment, i (segment.path)}
					{#if i > 0}<span class="sep">/</span>{/if}<span class="segment">{segment.name}</span>
				{/each}
			{:else}
				{row.name}
			{/if}
		</span>
		{#if row.kind === 'group'}
			<span class="suffixes">{row.suffixes?.join(' ')}</span>
		{:else if row.kind === 'folder' && row.empty}
			<span class="suffixes">empty</span>
		{/if}
		{#if decoration?.badge}<span class="badge" style:color={decoration.color}>{decoration.badge}</span>{/if}
	</div>
{/snippet}

<div class="explorer">
	{#if !model}
		<p class="message">The explorer is starting.</p>
	{:else if !model.root}
		<div class="no-folder">
			<p>No folder is open.</p>
			<button type="button" class="primary" onclick={() => app.run('workspace.openFolder')}>Open Folder</button>
			{#if app.project.recent.length}
				<h3>Recent</h3>
				<ul>
					{#each app.project.recent.slice(0, 8) as path (path)}
						<li>
							<button type="button" class="link" title={path} onclick={() => app.run('workspace.openFolder', path)}>
								<span>{basename(path)}</span><span class="dim">{dirname(path)}</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{:else}
		<HideableGroup group="explorer.header" label="Explorer Header">
			<header class="header" title={model.root}>
				<span class="root-name">{app.project.name}</span>
				<div class="actions">
					<Hideable id="explorer.newFile" label="New File">
						<IconButton icon={FilePlus} size={14} label="New File" onclick={() => model.startCreate('newFile')} />
					</Hideable>
					<Hideable id="explorer.newFolder" label="New Folder">
						<IconButton icon={FolderPlus} size={14} label="New Folder" onclick={() => model.startCreate('newFolder')} />
					</Hideable>
					<Hideable id="explorer.refresh" label="Refresh">
						<IconButton icon={RefreshCw} size={14} label="Refresh" onclick={() => model.reload()} />
					</Hideable>
					<Hideable id="explorer.collapseAll" label="Collapse All">
						<IconButton icon={ListCollapse} size={14} label="Collapse All" onclick={() => model.collapseAll()} />
					</Hideable>
					<Hideable id="explorer.expandAll" label="Expand All">
						<IconButton icon={ListTree} size={14} label="Expand All" onclick={() => model.expandAll()} />
					</Hideable>
					<Hideable id="explorer.closeFolder" label="Close Folder">
						<span class="close-folder"><IconButton icon={FolderX} size={14} label="Close Folder" onclick={() => app.run('workspace.closeFolder')} /></span>
					</Hideable>
				</div>
			</header>
		</HideableGroup>
		{#if model.error}
			<p class="message error">{model.error}</p>
		{/if}
		<ContextMenu.Root>
			<ContextMenu.Trigger class="explorer-trigger">
				<div
					class="scroller"
					class:drop-root={dropTarget === model.root}
					bind:this={scroller}
					bind:clientHeight={viewportHeight}
					{@attach keepScroll}
					onscroll={(e) => ((scrollTop = e.currentTarget.scrollTop), hoverEnd())}
					role="tree"
					aria-label="Files of {app.project.name}"
					aria-multiselectable="true"
					tabindex="0"
					onkeydown={onKeydown}
					onfocusin={(e) => {
						app.context.set('explorerFocus', !(e.target instanceof HTMLInputElement));
						void refreshSystemClipboard(app);
					}}
					onfocusout={(e) => {
						const next = e.relatedTarget as HTMLElement | null;
						// Focus moving into the explorer's own context menu keeps its commands available.
						if (e.currentTarget.contains(next) || next?.closest('[role="menu"]')) return;
						app.context.set('explorerFocus', false);
					}}
					oncontextmenu={onContextMenu}
					ondragover={(e) => onDragOver(e)}
					ondrop={(e) => onDrop(e)}
				>
					<div class="spacer" style:height="{rows.length * ROW_HEIGHT}px">
						{#each visibleRows as { row, index } (row.id)}
							<div class="slot" style:top="{index * ROW_HEIGHT}px">
								{#if row.kind === 'input'}
									{@render nameInput(row.depth, model.edit?.kind === 'newFolder' ? 'newFolder' : 'newFile')}
								{:else if model.edit?.kind === 'rename' && model.edit.row?.id === row.id}
									{@render nameInput(row.depth, 'rename', row as Row)}
								{:else}
									{@render treeRow(row as Row)}
								{/if}
							</div>
						{/each}
					</div>
					{#if rows.length === 0 && !model.error}
						<p class="message">This folder is empty.</p>
					{/if}
				</div>
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<!-- Rename and New File/Folder focus an inline input: the closing menu must not take focus back (its blur would commit the input). -->
				<ContextMenu.Content class="cc-menu-content" onCloseAutoFocus={(e) => model?.edit && e.preventDefault()}>
					<ContextMenuEntries menu={EXPLORER_CONTEXT_MENU} args={menuArgs} />
				</ContextMenu.Content>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	{/if}
</div>

{#if hovered}<HoverPreview {hovered} />{/if}

<style>
	.explorer {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-panel);
		font-size: var(--cc-font-size-sm);
	}
	:global(.explorer-trigger) {
		display: contents;
	}
	.header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: 28px;
		flex: none;
		padding: 0 var(--cc-space-2) 0 var(--cc-space-4);
	}
	.root-name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.actions {
		display: flex;
		opacity: 0;
		transition: opacity 0.1s;
	}
	.close-folder {
		display: flex;
		margin-left: var(--cc-space-2);
		padding-left: var(--cc-space-1);
		border-left: var(--cc-border-width) solid var(--cc-border);
	}
	.explorer:hover .actions,
	.actions:focus-within {
		opacity: 1;
	}
	.scroller {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: auto;
		outline: none;
	}
	.scroller.drop-root {
		background: var(--cc-accent-muted);
	}
	.spacer {
		position: relative;
	}
	.slot {
		position: absolute;
		left: 0;
		right: 0;
	}
	.row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 4px;
		padding-right: var(--cc-space-3);
		color: var(--cc-fg);
		cursor: default;
		white-space: nowrap;
		user-select: none;
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row.active .name {
		font-weight: var(--cc-font-weight-semibold);
	}
	.row.selected {
		background: var(--cc-bg-selected);
	}
	.scroller:focus-within .row.focused {
		outline: 1px solid var(--cc-accent);
		outline-offset: -1px;
	}
	.row.cut,
	.row.faded {
		opacity: 0.5;
	}
	.row.drop {
		background: var(--cc-accent-muted);
	}
	.guide {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 1px;
		background: var(--cc-border);
	}
	.twisty {
		display: grid;
		place-items: center;
		width: 14px;
		flex: none;
		color: var(--cc-fg-muted);
		transition: transform 0.1s;
	}
	.twisty.open {
		transform: rotate(90deg);
	}
	.row .icon {
		display: flex;
		flex: none;
		color: var(--cc-fg-muted);
	}
	.row .icon.folder {
		color: var(--cc-accent);
	}
	.name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.name.strike {
		text-decoration: line-through;
	}
	.sep {
		padding: 0 1px;
		color: var(--cc-fg-subtle);
	}
	.suffixes {
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.badge {
		margin-left: auto;
		padding-left: var(--cc-space-2);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
	}
	.input-wrap {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.input-wrap input {
		width: 100%;
		height: 20px;
		padding: 0 4px;
		border: 1px solid var(--cc-accent);
		border-radius: 2px;
		background: var(--cc-bg-input, var(--cc-bg-app));
		color: var(--cc-fg);
		font: inherit;
		outline: none;
	}
	.input-wrap input.invalid {
		border-color: var(--cc-danger, #d14);
	}
	.input-error {
		position: absolute;
		z-index: 2;
		top: 21px;
		left: 0;
		right: 0;
		padding: 3px 6px;
		border: 1px solid var(--cc-danger, #d14);
		background: var(--cc-bg-panel);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-xs);
		white-space: normal;
	}
	.message {
		padding: var(--cc-space-3) var(--cc-space-4);
		color: var(--cc-fg-subtle);
	}
	.message.error {
		color: var(--cc-danger, #d14);
	}
	.no-folder {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-3);
		padding: var(--cc-space-4);
		color: var(--cc-fg-muted);
	}
	.no-folder p {
		margin: 0;
	}
	.primary {
		height: var(--cc-size-control);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: var(--cc-accent-fg, #fff);
		font: inherit;
	}
	h3 {
		margin: var(--cc-space-3) 0 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.link {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		width: 100%;
		padding: var(--cc-space-1) var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-accent);
		font: inherit;
		text-align: left;
	}
	.link:hover {
		background: var(--cc-bg-hover);
	}
	.dim {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		white-space: nowrap;
	}
</style>
