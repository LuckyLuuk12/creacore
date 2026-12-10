<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Folder from '@lucide/svelte/icons/folder';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import ListMusic from '@lucide/svelte/icons/list-music';
	import Lock from '@lucide/svelte/icons/lock';
	import LogIn from '@lucide/svelte/icons/log-in';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Play from '@lucide/svelte/icons/play';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Shuffle from '@lucide/svelte/icons/shuffle';
	import Trash from '@lucide/svelte/icons/trash';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import type { LibraryPlaylist } from './service.svelte';
	import { playlistDocument, spotifyState } from './state.svelte';

	let {}: PanelProps = $props();
	const app = getApp();
	const service = $derived(spotifyState.service);
	let query = $state('');
	let dropTarget = $state<string | undefined>(undefined);

	const matches = (p: LibraryPlaylist) => {
		const q = query.trim().toLowerCase();
		return !q || p.name.toLowerCase().includes(q) || p.owner.name.toLowerCase().includes(q);
	};
	const visible = $derived((service?.playlists ?? []).filter(matches));
	const inFolder = (folder: string | undefined) => visible.filter((p) => (service?.placement[p.id] ?? undefined) === folder || (!folder && !service?.folders.some((f) => f.id === service?.placement[p.id])));

	function open(p: LibraryPlaylist) {
		app.editorArea.open(playlistDocument({ playlist: p.id, name: p.name }));
	}

	async function renameFolder(id: string, name: string) {
		const next = await app.dialogs.prompt({ title: 'Rename Folder', value: name, okLabel: 'Rename' });
		if (next?.trim()) service?.renameFolder(id, next.trim());
	}

	async function moveTo(p: LibraryPlaylist) {
		if (!service) return;
		const picked = await app.quickInput.show({
			placeholder: `Move "${p.name}" to…`,
			items: [
				{ id: '', label: 'No folder' },
				...service.folders.map((f) => ({ id: f.id, label: f.name, icon: Folder })),
				{ id: '+new', label: 'New folder…', icon: FolderPlus }
			]
		});
		if (!picked) return;
		let folder: string | undefined = picked.id || undefined;
		if (picked.id === '+new') {
			const name = await app.dialogs.prompt({ title: 'New Playlist Folder', placeholder: 'Folder name', okLabel: 'Create' });
			if (!name?.trim()) return;
			folder = service.createFolder(name.trim()).id;
		}
		service.moveToFolder(p.id, folder);
	}

	function drop(event: DragEvent, folder: string | undefined) {
		event.preventDefault();
		dropTarget = undefined;
		const id = event.dataTransfer?.getData('application/x-spotify-playlist');
		if (id) service?.moveToFolder(id, folder);
	}
	function over(event: DragEvent, key: string) {
		if (!event.dataTransfer?.types.includes('application/x-spotify-playlist')) return;
		event.preventDefault();
		dropTarget = key;
	}
</script>

{#snippet row(p: LibraryPlaylist, nested: boolean)}
	<div
		class="row"
		class:nested
		class:busy={!!service?.operations[p.id]}
		role="treeitem"
		aria-selected="false"
		tabindex="-1"
		draggable="true"
		ondragstart={(e) => e.dataTransfer?.setData('application/x-spotify-playlist', p.id)}
	>
		<button class="main" title={`${p.name}\n${p.total} songs, by ${p.owner.name}${p.editable ? '' : '\nRead-only: Spotify only lets apps read and reorder playlists you own or collaborate on'}`} onclick={() => open(p)}>
			{#if p.image}<img class="cover" src={p.image} alt="" loading="lazy" />{:else}<span class="cover blank"><ListMusic size={14} /></span>{/if}
			<span class="text">
				<span class="name">{p.name}</span>
				<span class="meta">
					{#if service?.operations[p.id]}{service.operations[p.id]!.progress.message}{:else}{p.total} songs{#if service && service.accounts.length > 1}, {service.accountName(p.account)}{:else if p.owner.id !== p.account}, {p.owner.name}{/if}{/if}
				</span>
			</span>
			{#if !p.editable}<span class="lock" title="Read-only"><Lock size={12} /></span>{/if}
		</button>
		<span class="actions">
			{#if p.editable}<IconButton icon={Shuffle} label="Shuffle (truly random)…" size={14} onclick={() => app.run('spotify.shufflePlaylist', p.id)} />{/if}
			<IconButton icon={Play} label="Play in Order" size={14} onclick={() => service?.play(p.id)} />
			<IconButton icon={Folder} label="Move to Folder…" size={14} onclick={() => moveTo(p)} />
		</span>
	</div>
{/snippet}

<div class="spotify">
	{#if !service}
		<EmptyState title="Starting Spotify…" />
	{:else if !service.accounts.length}
		<EmptyState title="Not signed in to Spotify">
			<p>Sign in to shuffle, sort and group your playlists. You can add several accounts; their playlists show together.</p>
			<Button variant="primary" onclick={() => service?.signIn()}>{service.signingIn ? 'Cancel Sign-In' : 'Sign In to Spotify'}</Button>
		</EmptyState>
	{:else}
		<div class="bar">
			<div class="search"><SearchInput bind:value={query} placeholder="Filter playlists" /></div>
			<IconButton icon={FolderPlus} label="New Folder…" onclick={() => app.run('spotify.newFolder')} />
			<IconButton icon={LogIn} label="Add a Spotify Account…" onclick={() => service?.signIn()} />
			<IconButton icon={RefreshCw} label="Refresh" onclick={() => service?.refresh()} />
		</div>
		{#if service.error}<div class="error">{service.error}</div>{/if}
		<div class="scroll" role="tree" aria-label="Spotify playlists">
			{#if service.loading && !service.playlists.length}
				<EmptyState title="Loading playlists…" />
			{/if}
			{#each service.folders as folder (folder.id)}
				{@const list = inFolder(folder.id)}
				{#if !query.trim() || list.length}
					<div
						class="folder"
						class:drop={dropTarget === folder.id}
						role="treeitem"
						aria-selected="false"
						aria-expanded={!folder.collapsed}
						tabindex="-1"
						ondragover={(e) => over(e, folder.id)}
						ondragleave={() => (dropTarget = undefined)}
						ondrop={(e) => drop(e, folder.id)}
					>
						<button class="main" onclick={() => service?.toggleFolder(folder.id)}>
							{#if folder.collapsed && !query.trim()}<ChevronRight size={14} />{:else}<ChevronDown size={14} />{/if}
							<Folder size={14} />
							<span class="name">{folder.name}</span>
							<span class="count">{list.length}</span>
						</button>
						<span class="actions">
							<IconButton icon={Pencil} label="Rename Folder…" size={14} onclick={() => renameFolder(folder.id, folder.name)} />
							<IconButton icon={Trash} label="Remove Folder (its playlists stay)" size={14} onclick={() => service?.deleteFolder(folder.id)} />
						</span>
					</div>
					{#if !folder.collapsed || query.trim()}
						{#each list as p (p.id)}{@render row(p, true)}{/each}
					{/if}
				{/if}
			{/each}
			<div
				class="top"
				class:drop={dropTarget === ''}
				role="group"
				ondragover={(e) => over(e, '')}
				ondragleave={() => (dropTarget = undefined)}
				ondrop={(e) => drop(e, undefined)}
			>
				{#each inFolder(undefined) as p (p.id)}{@render row(p, false)}{/each}
			</div>
			{#if !service.loading && !visible.length}
				<EmptyState title={query.trim() ? 'No playlist matches' : 'No playlists'} />
			{/if}
			{#if service.folders.length === 0 && service.playlists.length > 0}
				<p class="hint">Folders here are CreaCore's own: Spotify does not let apps see its folders. Drag playlists onto a folder to sort them.</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.spotify {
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
	.error {
		margin: 0 var(--cc-space-2) var(--cc-space-2);
		font-size: 12px;
		color: var(--cc-danger);
	}
	.scroll {
		flex: 1;
		overflow: auto;
		padding-bottom: var(--cc-space-3);
	}
	.top {
		min-height: 24px;
	}
	.row,
	.folder {
		display: flex;
		align-items: center;
		gap: var(--cc-space-1);
		padding: 2px var(--cc-space-2);
	}
	.row.nested {
		padding-left: 22px;
	}
	.row:hover,
	.folder:hover {
		background: var(--cc-bg-hover);
	}
	.drop {
		outline: 1px dashed var(--cc-accent);
		outline-offset: -1px;
	}
	.busy {
		opacity: 0.75;
	}
	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 2px 0;
		border: 0;
		background: none;
		color: inherit;
		text-align: left;
		cursor: pointer;
		font: inherit;
	}
	.cover {
		width: 32px;
		height: 32px;
		border-radius: 3px;
		flex-shrink: 0;
		object-fit: cover;
	}
	.cover.blank {
		display: grid;
		place-items: center;
		background: var(--cc-bg-input);
		color: var(--cc-fg-subtle);
	}
	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
	.name {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.folder .name {
		flex: 1;
		font-weight: 600;
	}
	.meta,
	.count {
		font-size: 11px;
		color: var(--cc-fg-subtle);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lock {
		color: var(--cc-fg-subtle);
		display: inline-flex;
	}
	.actions {
		display: none;
		flex-shrink: 0;
	}
	.row:hover .actions,
	.folder:hover .actions,
	.row:focus-within .actions,
	.folder:focus-within .actions {
		display: flex;
	}
	.hint {
		margin: var(--cc-space-3);
		font-size: 11px;
		color: var(--cc-fg-subtle);
	}
	p {
		margin: var(--cc-space-2) 0 var(--cc-space-3);
	}
</style>
