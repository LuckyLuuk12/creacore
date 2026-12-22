<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import Grid2x2 from '@lucide/svelte/icons/grid-2x2';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import List from '@lucide/svelte/icons/list';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import Rows3 from '@lucide/svelte/icons/rows-3';
	import { ContextMenu } from 'bits-ui';
	import { tick } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { revealInFileManager } from '#lib/app/native.ts';
	import { createPath, deletePaths, nativeErrorMessage, renamePath, type FsEntry } from '#lib/app/native-project.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import { join, samePath } from '#lib/core/paths/paths.ts';
	import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
	import { onBack } from '#lib/core/platform/back.ts';
	import { compactLayout } from '#lib/core/platform/compact.svelte.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { FolderBrowser, FolderSort, FolderView } from './folder-browser.svelte';
	import { crumbs, formatSize, typeLabel } from './folder-path';
	import { openFolderWindow, PLACES_PANEL } from './index';
	import { androidStorage } from './places';
	import { filesState } from './state.svelte';
	import Thumb from './Thumb.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as FolderBrowser);

	$effect(() => {
		editor.document.title = model.title || model.path;
	});
	$effect(() => {
		if (editor.visible) filesState.active = model;
	});
	// The phone's back button: first leave selection mode, then go back a folder.
	$effect(() => {
		if (!editor.visible) return;
		return onBack(() => {
			if (selecting) {
				model.clearSelection();
				return true;
			}
			return model.stepBack();
		});
	});

	// Files changed from elsewhere in the app (Rename Several, an export).
	$effect(() => {
		const sub = app.project.onDidChangeFiles((folders) => {
			if (folders.some((f) => samePath(f, model.path))) void model.refresh();
		});
		return () => sub.dispose();
	});

	const rows = $derived(model.rows);
	const view = $derived(model.view);
	const path = $derived(crumbs(model.path));
	const selectedCount = $derived(model.selection.size);
	const selectedSize = $derived(
		rows.filter((r) => !r.isDir && model.selection.has(r.path)).reduce((sum, r) => sum + r.size, 0)
	);
	const storage = androidStorage();
	/**
	 * Without Android's "All files access" shared folders list as empty rather
	 * than failing, so the window asks for it up front. Coming back from the
	 * settings page rechecks and reloads.
	 */
	let granted = $state(storage?.granted() ?? true);
	$effect(() => {
		if (!storage) return;
		const recheck = () => {
			const now = storage.granted();
			if (now && !granted) void model.refresh();
			granted = now;
		};
		document.addEventListener('visibilitychange', recheck);
		window.addEventListener('focus', recheck);
		return () => {
			document.removeEventListener('visibilitychange', recheck);
			window.removeEventListener('focus', recheck);
		};
	});

	const views: { value: FolderView; label: string; icon: typeof List }[] = [
		{ value: 'details', label: 'Details', icon: Rows3 },
		{ value: 'list', label: 'List', icon: List },
		{ value: 'medium', label: 'Medium icons', icon: LayoutGrid },
		{ value: 'large', label: 'Large icons', icon: Grid2x2 }
	];
	const sorts: { value: FolderSort; label: string }[] = [
		{ value: 'name', label: 'Name' },
		{ value: 'modified', label: 'Date modified' },
		{ value: 'type', label: 'Type' },
		{ value: 'size', label: 'Size' }
	];

	const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
	const date = (ms?: number) => (ms ? dateFormat.format(ms) : '');

	// ---- address bar -------------------------------------------------------

	/** Long paths show their last folders: the crumbs scroll to the end whenever the path changes. */
	const toEnd = (_path: string) => (node: HTMLElement) => {
		node.scrollLeft = node.scrollWidth;
	};

	let editingAddress = $state(false);
	let address = $state('');
	let addressInput = $state<HTMLInputElement>();

	async function editAddress() {
		address = model.path;
		editingAddress = true;
		await tick();
		addressInput?.select();
	}

	function commitAddress() {
		editingAddress = false;
		const target = address.trim();
		if (target && target !== model.path) void model.navigate(target);
	}

	// ---- opening and selecting -----------------------------------------------

	let content = $state<HTMLElement>();
	/** How the last press happened: touch taps open entries directly. */
	let pointer = isMobile ? 'touch' : 'mouse';
	/**
	 * Touch selection mode, entered by a long press: taps then add or remove
	 * entries instead of opening them. A selection made any other way (such
	 * as the folder just left being highlighted) leaves taps opening.
	 */
	let selecting = $state(false);
	$effect(() => {
		if (!model.selection.size) selecting = false;
	});

	function open(entry: FsEntry, newTab = false) {
		if (entry.isDir) {
			if (newTab) openFolderWindow(app, entry.path, true);
			else void model.navigate(entry.path);
		} else void app.run('file.openPath', entry.path);
	}

	function openSelection() {
		const selected = model.selectedEntries();
		const folders = selected.filter((e) => e.isDir);
		for (const file of selected.filter((e) => !e.isDir)) open(file);
		if (folders.length === 1 && folders.length === selected.length) open(folders[0]!);
		else for (const f of folders) open(f, true);
	}

	function onEntryClick(event: MouseEvent, entry: FsEntry) {
		event.stopPropagation();
		if (pointer === 'touch' && app.settings.get('files.openOnSingleTap')) {
			if (!selecting) return open(entry);
			return model.select(entry.path, 'toggle');
		}
		model.select(entry.path, event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'replace');
	}

	function scrollToFocused() {
		const focused = model.focused;
		if (!focused || !content) return;
		content.querySelector(`[data-path="${CSS.escape(focused)}"]`)?.scrollIntoView({ block: 'nearest' });
	}

	/** Entries per row of the icon grid (1 in the details view). */
	function columns(): number {
		const grid = content?.querySelector<HTMLElement>('.grid');
		if (!grid) return 1;
		return Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.target instanceof HTMLInputElement) return;
		const mod = event.ctrlKey || event.metaKey;
		const perRow = view === 'details' || view === 'list' ? 1 : columns();
		const step = (delta: number) => {
			model.move(delta, event.shiftKey);
			void tick().then(scrollToFocused);
		};
		if (event.altKey && event.key === 'ArrowLeft') void model.goBack();
		else if (event.altKey && event.key === 'ArrowRight') void model.goForward();
		else if (event.altKey && event.key === 'ArrowUp') void model.goUp();
		else if (event.key === 'Backspace') void model.goBack();
		else if (event.key === 'ArrowDown') step(perRow);
		else if (event.key === 'ArrowUp') step(-perRow);
		else if (event.key === 'ArrowRight' && perRow > 1) step(1);
		else if (event.key === 'ArrowLeft' && perRow > 1) step(-1);
		else if (event.key === 'Home') step(-rows.length);
		else if (event.key === 'End') step(rows.length);
		else if (event.key === 'Enter') openSelection();
		else if (event.key === 'F5') void model.refresh();
		else if (event.key === 'F2') void rename();
		else if (event.key === 'Delete') void remove(event.shiftKey);
		else if (mod && event.key.toLowerCase() === 'a') model.selectAll();
		else if (event.key === 'Escape') model.clearSelection();
		else return;
		event.preventDefault();
	}

	// ---- file operations -----------------------------------------------------

	const fail = (title: string, error: unknown) => app.notifications.error(title, nativeErrorMessage(error));

	async function newFolder() {
		const name = await app.dialogs.prompt({ title: 'New Folder', value: 'New folder', okLabel: 'Create', validate: validName });
		if (!name) return;
		const target = join(model.path, name);
		try {
			await createPath(target, true);
			await model.refresh();
			model.select(target);
		} catch (error) {
			fail('Could not create the folder', error);
		}
	}

	function validName(name: string): string | undefined {
		if (!name.trim()) return 'Enter a name.';
		if (/[\\/:*?"<>|]/.test(name)) return 'A name cannot contain \\ / : * ? " < > |';
		return undefined;
	}

	async function rename() {
		const [entry] = model.selectedEntries();
		if (!entry) return;
		const name = await app.dialogs.prompt({ title: 'Rename', value: entry.name, okLabel: 'Rename', validate: validName });
		if (!name || name === entry.name) return;
		const target = join(model.path, name);
		try {
			await renamePath(entry.path, target);
			await model.refresh();
			model.select(target);
		} catch (error) {
			fail('Could not rename', error);
		}
	}

	async function remove(permanent = false) {
		const entries = model.selectedEntries();
		if (!entries.length) return;
		const what = entries.length === 1 ? `"${entries[0]!.name}"` : `${entries.length} items`;
		// Phones and browsers have no trash: deleting is always permanent there.
		const forever = permanent || isMobile || !isTauri();
		const answer = await app.dialogs.confirm({
			title: forever ? `Delete ${what} permanently?` : `Move ${what} to the trash?`,
			message: forever ? 'This cannot be undone.' : undefined,
			buttons: [
				{ id: 'delete', label: 'Delete', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (answer !== 'delete') return;
		try {
			await deletePaths(
				entries.map((e) => e.path),
				forever
			);
		} catch (error) {
			fail('Could not delete', error);
		}
		await model.refresh();
	}

	async function copyPaths() {
		const entries = model.selectedEntries();
		await navigator.clipboard.writeText(entries.length ? entries.map((e) => e.path).join('\n') : model.path);
	}

	/** Right-click on an entry selects it unless it is part of the selection. */
	function onContextMenu(event: MouseEvent) {
		const target = (event.target as HTMLElement).closest<HTMLElement>('[data-path]');
		const path = target?.dataset.path;
		if (!path) model.clearSelection();
		else if (!model.selection.has(path)) model.select(path);
		if (path && pointer === 'touch') selecting = true;
	}

	const menuEntries = $derived(model.selectedEntries());
	const single = $derived(menuEntries.length === 1 ? menuEntries[0] : undefined);
</script>

{#snippet sortArrow(by: FolderSort)}
	{#if model.sortBy === by}<span class="arrow" aria-hidden="true">{model.descending ? '▾' : '▴'}</span>{/if}
{/snippet}

<div class="folder-window" class:compact={view === 'details' || view === 'list'}>
	<header class="bar">
		<div class="nav">
			{#if compactLayout.active}
				<IconButton icon={HardDrive} label="Places" onclick={() => app.workbench.showPanel(PLACES_PANEL)} />
			{/if}
			<IconButton icon={ArrowLeft} label="Back" shortcut="Alt+Left" disabled={!model.back.length} onclick={() => model.goBack()} />
			<IconButton icon={ArrowRight} label="Forward" shortcut="Alt+Right" disabled={!model.forward.length} onclick={() => model.goForward()} />
			<IconButton icon={ArrowUp} label="Up" shortcut="Alt+Up" disabled={!model.canUp} onclick={() => model.goUp()} />
			<IconButton icon={RotateCw} label="Refresh" shortcut="F5" onclick={() => model.refresh()} />
		</div>
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="address" onclick={(e) => e.target === e.currentTarget && editAddress()}>
			{#if editingAddress}
				<input
					bind:this={addressInput}
					bind:value={address}
					aria-label="Folder path"
					spellcheck="false"
					autocapitalize="off"
					onblur={commitAddress}
					onkeydown={(e) => {
						if (e.key === 'Enter') commitAddress();
						else if (e.key === 'Escape') editingAddress = false;
					}}
				/>
			{:else}
				<nav class="crumbs" aria-label="Folder path" {@attach toEnd(model.path)}>
					{#each path as crumb, i (crumb.path)}
						{#if i > 0}<ChevronRight size={12} aria-hidden="true" />{/if}
						<button type="button" class="crumb" title={crumb.path} onclick={() => model.navigate(crumb.path)}>{crumb.label}</button>
					{/each}
				</nav>
				<button type="button" class="edit-address" aria-label="Edit path" onclick={editAddress}></button>
			{/if}
		</div>
		<div class="search"><SearchInput bind:value={model.filter} placeholder="Filter {model.title || 'folder'}" /></div>
	</header>
	<div class="commands">
		<IconButton icon={FolderPlus} label="New Folder" onclick={newFolder} />
		<span class="spacer"></span>
		{#if view !== 'details'}
			<label class="sort">
				<span>Sort</span>
				<select value={model.sortBy} onchange={(e) => model.setSort(e.currentTarget.value as FolderSort)}>
					{#each sorts as s (s.value)}<option value={s.value}>{s.label}</option>{/each}
				</select>
			</label>
		{/if}
		<div class="views" role="radiogroup" aria-label="View">
			{#each views as v (v.value)}
				<IconButton icon={v.icon} label={v.label} active={view === v.value} role="radio" aria-checked={view === v.value} onclick={() => (model.view = v.value)} />
			{/each}
		</div>
	</div>

	{#if storage && !granted}
		<div class="access" role="alert">
			<span>CreaCore needs access to your files to show what is in your folders.</span>
			<button type="button" class="allow" onclick={() => storage.request()}>Allow access</button>
		</div>
	{/if}

	<ContextMenu.Root>
		<ContextMenu.Trigger class="folder-trigger">
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				class="content"
				bind:this={content}
				role="listbox"
				aria-label="Contents of {model.title}"
				aria-multiselectable="true"
				tabindex="0"
				onkeydown={onKeydown}
				onpointerdown={(e) => (pointer = e.pointerType)}
				onclick={() => model.clearSelection()}
				oncontextmenu={onContextMenu}
				onmouseup={(e) => {
					// Mouse back and forward buttons act on the folder under the pointer.
					if (e.button !== 3 && e.button !== 4) return;
					e.stopPropagation();
					e.preventDefault();
					if (e.button === 3) model.stepBack();
					else void model.goForward();
				}}
			>
				{#if model.error}
					<div class="message">
						<p>{model.error}</p>
					</div>
				{:else if !rows.length && !model.loading}
					<p class="message">{model.filter ? 'No items match the filter.' : 'This folder is empty.'}</p>
				{:else if view === 'details'}
					<div class="details" role="presentation">
						<div class="head" role="row">
							<button type="button" class="col name" onclick={() => model.setSort('name')}>Name {@render sortArrow('name')}</button>
							<button type="button" class="col date" onclick={() => model.setSort('modified')}>Date modified {@render sortArrow('modified')}</button>
							<button type="button" class="col type" onclick={() => model.setSort('type')}>Type {@render sortArrow('type')}</button>
							<button type="button" class="col size" onclick={() => model.setSort('size')}>Size {@render sortArrow('size')}</button>
						</div>
						{#each rows as entry (entry.path)}
							<!-- svelte-ignore a11y_click_events_have_key_events -->
							<div
								class="row"
								role="option"
								tabindex="-1"
								aria-selected={model.selection.has(entry.path)}
								class:selected={model.selection.has(entry.path)}
								class:focused={model.focused === entry.path}
								data-path={entry.path}
								title={entry.name}
								onclick={(e) => onEntryClick(e, entry)}
								ondblclick={() => open(entry)}
							>
								<span class="col name">
									<FileIcon name={entry.name} folder={entry.isDir} size={16} />
									<span class="label">{entry.name}</span>
								</span>
								<span class="col date">{date(entry.modified)}</span>
								<span class="col type">{typeLabel(entry.name, entry.isDir)}</span>
								<span class="col size">{entry.isDir ? '' : formatSize(entry.size)}</span>
							</div>
						{/each}
					</div>
				{:else}
					<div class="grid {view}" role="presentation">
						{#each rows as entry (entry.path)}
							<!-- svelte-ignore a11y_click_events_have_key_events -->
							<div
								class="tile"
								role="option"
								tabindex="-1"
								aria-selected={model.selection.has(entry.path)}
								class:selected={model.selection.has(entry.path)}
								class:focused={model.focused === entry.path}
								data-path={entry.path}
								title="{entry.name}{entry.isDir ? '' : `\n${formatSize(entry.size)}`}{entry.modified ? `\n${date(entry.modified)}` : ''}"
								onclick={(e) => onEntryClick(e, entry)}
								ondblclick={() => open(entry)}
							>
								{#if view === 'list'}
									<FileIcon name={entry.name} folder={entry.isDir} size={16} />
								{:else}
									<Thumb name={entry.name} path={entry.path} folder={entry.isDir} size={view === 'large' ? 96 : 48} version={entry.modified} />
								{/if}
								<span class="label">{entry.name}</span>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</ContextMenu.Trigger>
		<ContextMenu.Portal>
			<ContextMenu.Content class="cc-menu-content">
				{#if menuEntries.length}
					<ContextMenu.Item class="cc-menu-item" onSelect={openSelection}><span class="cc-menu-label">Open</span></ContextMenu.Item>
					{#if single?.isDir}
						<ContextMenu.Item class="cc-menu-item" onSelect={() => open(single, true)}><span class="cc-menu-label">Open in New Tab</span></ContextMenu.Item>
						<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('workspace.openFolder', single.path)}><span class="cc-menu-label">Open as Project</span></ContextMenu.Item>
					{:else if single}
						<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('file.openWith', single.path)}><span class="cc-menu-label">Open With…</span></ContextMenu.Item>
					{/if}
					<ContextMenu.Separator class="cc-menu-separator" />
					<ContextMenu.Item class="cc-menu-item" onSelect={copyPaths}><span class="cc-menu-label">Copy Path</span></ContextMenu.Item>
					{#if single && !isMobile}
						<ContextMenu.Item class="cc-menu-item" onSelect={() => revealInFileManager(single.path)}><span class="cc-menu-label">Reveal in System File Manager</span></ContextMenu.Item>
					{/if}
					<ContextMenu.Separator class="cc-menu-separator" />
					{#if single}
						<ContextMenu.Item class="cc-menu-item" onSelect={rename}><span class="cc-menu-label">Rename…</span><span class="cc-menu-shortcut">F2</span></ContextMenu.Item>
					{:else}
						<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('fileTools.rename', undefined, menuEntries.map((e) => e.path))}><span class="cc-menu-label">Rename Several…</span></ContextMenu.Item>
					{/if}
					{#if app.context.get('syncEnabled') && menuEntries.some((e) => !e.isDir)}
						<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('sync.send', undefined, menuEntries.map((e) => e.path))}><span class="cc-menu-label">Send to Device…</span></ContextMenu.Item>
					{/if}
					<ContextMenu.Item class="cc-menu-item" onSelect={() => remove()}><span class="cc-menu-label">Delete</span><span class="cc-menu-shortcut">Del</span></ContextMenu.Item>
				{:else}
					<ContextMenu.Item class="cc-menu-item" onSelect={newFolder}><span class="cc-menu-label">New Folder…</span></ContextMenu.Item>
					<ContextMenu.Item class="cc-menu-item" onSelect={() => model.refresh()}><span class="cc-menu-label">Refresh</span><span class="cc-menu-shortcut">F5</span></ContextMenu.Item>
					<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('fileTools.usage', model.path)}><span class="cc-menu-label">Disk Usage</span></ContextMenu.Item>
					<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('fileTools.duplicates', model.path)}><span class="cc-menu-label">Find Duplicates</span></ContextMenu.Item>
					<ContextMenu.Separator class="cc-menu-separator" />
					<ContextMenu.RadioGroup value={view} onValueChange={(v) => (model.view = v as FolderView)}>
						{#each views as v (v.value)}
							<ContextMenu.RadioItem class="cc-menu-item" value={v.value}>
								{#snippet children({ checked })}
									<span class="cc-menu-check">{#if checked}&#8226;{/if}</span>
									<span class="cc-menu-label">{v.label}</span>
								{/snippet}
							</ContextMenu.RadioItem>
						{/each}
					</ContextMenu.RadioGroup>
					<ContextMenu.Separator class="cc-menu-separator" />
					<ContextMenu.CheckboxItem
						class="cc-menu-item"
						checked={app.settings.get('files.showHidden')}
						onCheckedChange={async (v) => {
							await app.settings.set('files.showHidden', v);
							await model.refresh();
						}}
					>
						{#snippet children({ checked })}
							<span class="cc-menu-check">{#if checked}&#10003;{/if}</span>
							<span class="cc-menu-label">Show Hidden Files</span>
						{/snippet}
					</ContextMenu.CheckboxItem>
					<ContextMenu.Separator class="cc-menu-separator" />
					<ContextMenu.Item class="cc-menu-item" onSelect={copyPaths}><span class="cc-menu-label">Copy Path</span></ContextMenu.Item>
					<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('workspace.openFolder', model.path)}><span class="cc-menu-label">Open as Project</span></ContextMenu.Item>
					{#if !isMobile}
						<ContextMenu.Item class="cc-menu-item" onSelect={() => revealInFileManager(model.path)}><span class="cc-menu-label">Open in System File Manager</span></ContextMenu.Item>
					{/if}
				{/if}
			</ContextMenu.Content>
		</ContextMenu.Portal>
	</ContextMenu.Root>

	<footer class="status">
		<span>{rows.length} {rows.length === 1 ? 'item' : 'items'}</span>
		{#if selectedCount}
			<span>{selectedCount} selected{selectedSize ? `, ${formatSize(selectedSize)}` : ''}</span>
		{/if}
		{#if model.loading}<span class="loading">Loading…</span>{/if}
	</footer>
</div>

<style>
	.folder-window {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-width: 0;
		background: var(--cc-bg-panel);
		container-type: inline-size;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.nav {
		display: flex;
		gap: 2px;
		flex: none;
	}
	.address {
		position: relative;
		display: flex;
		align-items: center;
		flex: 1;
		min-width: 0;
		height: 28px;
		padding: 0 4px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-input);
		cursor: text;
	}
	.address input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: none;
		background: none;
		color: var(--cc-fg);
		outline: none;
		font-family: var(--cc-font-mono, inherit);
	}
	.crumbs {
		display: flex;
		align-items: center;
		min-width: 0;
		overflow-x: auto;
		white-space: nowrap;
		scrollbar-width: none;
	}
	.crumbs > :global(*) {
		flex: none;
	}
	.crumbs :global(svg) {
		color: var(--cc-fg-muted);
	}
	.crumb {
		padding: 2px 5px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg);
		cursor: pointer;
	}
	.crumb:hover {
		background: var(--cc-bg-hover);
	}
	.edit-address {
		flex: 1;
		align-self: stretch;
		min-width: 24px;
		border: none;
		background: none;
		cursor: text;
	}
	.search {
		flex: 0 1 220px;
		min-width: 120px;
	}
	.commands {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 2px var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.spacer {
		flex: 1;
	}
	.views {
		display: flex;
		gap: 2px;
	}
	.sort {
		display: flex;
		align-items: center;
		gap: 4px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.sort select {
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
	}
	:global(.folder-trigger) {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.content {
		flex: 1;
		min-height: 0;
		overflow: auto;
		outline: none;
		padding-bottom: var(--cc-space-4, 16px);
	}
	.message {
		margin: var(--cc-space-4, 16px);
		color: var(--cc-fg-muted);
	}
	.message p {
		margin: 0 0 var(--cc-space-2);
	}
	.access {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-hover);
		font-size: var(--cc-font-size-sm);
	}
	.access span {
		flex: 1;
	}
	.allow {
		padding: 6px 12px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
		cursor: pointer;
	}

	/* ---- details ---- */
	.details {
		display: grid;
		grid-template-columns: minmax(160px, 1fr) 150px 120px 90px;
		min-width: min-content;
	}
	.head,
	.row {
		display: contents;
	}
	.head .col {
		position: sticky;
		top: 0;
		z-index: 1;
		padding: 4px 8px;
		border: none;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		text-align: left;
		cursor: pointer;
	}
	.head .col:hover {
		color: var(--cc-fg);
	}
	.head .col.size,
	.row .col.size {
		text-align: right;
	}
	.arrow {
		margin-left: 2px;
	}
	.row .col {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		height: 26px;
		padding: 0 8px;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: var(--cc-fg-muted);
	}
	.row .col.size {
		justify-content: flex-end;
	}
	.row .col.name {
		color: var(--cc-fg);
	}
	.label {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.row:hover .col,
	.tile:hover {
		background: var(--cc-bg-hover);
	}
	.row.selected .col,
	.tile.selected {
		background: var(--cc-bg-selected);
	}
	.row.focused .col.name,
	.tile.focused {
		outline: 1px solid var(--cc-focus-ring);
		outline-offset: -1px;
	}

	/* ---- list and icons ---- */
	.grid {
		display: grid;
		gap: 2px;
		padding: var(--cc-space-2);
	}
	.grid.list {
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
	}
	.grid.medium {
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
	}
	.grid.large {
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
	}
	.tile {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		padding: 3px 6px;
		border-radius: var(--cc-radius-sm);
		cursor: default;
	}
	.grid.list .tile .label {
		white-space: nowrap;
	}
	.grid.medium .tile,
	.grid.large .tile {
		flex-direction: column;
		justify-content: flex-start;
		padding: 6px 4px;
		text-align: center;
	}
	.grid.medium .tile .label,
	.grid.large .tile .label {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		word-break: break-word;
		font-size: var(--cc-font-size-sm);
	}
	.grid.large .tile :global(.thumb) {
		height: 104px !important;
	}

	.status {
		display: flex;
		gap: var(--cc-space-4, 16px);
		padding: 3px var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.loading {
		margin-left: auto;
	}

	/* ---- narrow windows and phones ---- */
	@container (max-width: 640px) {
		.bar {
			flex-wrap: wrap;
		}
		.address {
			order: 3;
			flex-basis: 100%;
		}
		.search {
			flex: 1;
		}
		.details {
			grid-template-columns: minmax(0, 1fr) 80px;
			min-width: 0;
		}
		.col.date,
		.col.type {
			display: none !important;
		}
		.grid.large {
			grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
		}
	}
	@media (pointer: coarse) {
		.row .col {
			height: 44px;
		}
		.grid.list .tile {
			min-height: 44px;
		}
	}
</style>
