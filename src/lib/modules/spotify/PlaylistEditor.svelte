<script lang="ts">
	import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
	import Play from '@lucide/svelte/icons/play';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import RotateCcwClock from '@lucide/svelte/icons/rotate-ccw-clock';
	import Shuffle from '@lucide/svelte/icons/shuffle';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { listItems } from './api';
	import { arrange, groupNames, PROPERTIES, type Arrangement, type PlaylistItem, type Property } from './arrange';
	import type { SavedOrder } from './service.svelte';
	import { spotifyState, type PlaylistModel } from './state.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as PlaylistModel);
	const service = $derived(spotifyState.service);
	const playlist = $derived(service?.playlist(model.playlist));
	const operation = $derived(service?.operations[model.playlist]);

	let items = $state<PlaylistItem[]>([]);
	let loaded = $state(false);
	let loading = $state(false);
	let error = $state<string | undefined>(undefined);
	let proposal = $state<{ label: string; items: PlaylistItem[]; groupBy?: Property } | undefined>(undefined);
	let history = $state<SavedOrder[]>([]);
	let showHistory = $state(false);
	let interrupted = $state<ReturnType<NonNullable<typeof service>['interrupted']>>(undefined);

	let sortBy = $state<Property | 'random'>('random');
	let direction = $state<1 | -1>(1);
	let groupBy = $state<Property | ''>('');
	let groupOrder = $state<'name' | 'size' | 'random'>('name');
	let preparing = $state<string | false>(false);

	/** Properties Spotify gives for these songs (it stopped giving popularity and, to newer apps, audio features). */
	const sortable = $derived(
		(Object.keys(PROPERTIES) as Property[]).filter(
			(p) => !(PROPERTIES[p].needs === 'features' && service?.featuresUnavailable) && !(p === 'popularity' && loaded && !items.some((i) => i.popularity !== null))
		)
	);
	const groupable = $derived(sortable.filter((p) => PROPERTIES[p].groups));

	async function load() {
		if (!playlist) return;
		loading = true;
		error = undefined;
		try {
			const result = await listItems(playlist.account, playlist.id);
			items = result.items;
			loaded = true;
			history = (await service?.history(playlist.id)) ?? [];
			interrupted = service?.interrupted(playlist.id);
		} catch (e) {
			error = nativeErrorMessage(e);
		} finally {
			loading = false;
		}
	}

	// Load once the library knows the playlist (at startup it may still be loading).
	let loadedFor = '';
	$effect(() => {
		if (playlist && loadedFor !== playlist.id) {
			loadedFor = playlist.id;
			void load();
		}
	});
	// Reload when a reorder of this playlist ends (also one started from a notification).
	let wasBusy = false;
	$effect(() => {
		const busy = !!operation;
		if (wasBusy && !busy) void load();
		wasBusy = busy;
	});
	$effect(() => {
		if (playlist && playlist.name !== editor.document.title) editor.document.title = playlist.name;
	});

	/** Fetches genres or audio features the arrangement needs. */
	async function prepare(properties: (Property | '' | undefined)[]): Promise<boolean> {
		if (!service || !playlist) return false;
		const needs = new Set(properties.flatMap((p) => (p ? [PROPERTIES[p].needs] : [])));
		preparing = 'Reading song details…';
		try {
			if (needs.has('genres')) await service.loadGenres(playlist.account, items, (done, total) => (preparing = `Reading artists' genres: ${done} of ${total}…`));
			if (needs.has('features') && !(await service.loadFeatures(playlist.account, items))) {
				app.notifications.info('Spotify does not give audio features to this app', 'Spotify stopped offering tempo, energy and the like to apps registered since late 2024.');
				return false;
			}
			return true;
		} catch (e) {
			app.notifications.error('Could not read song details from Spotify', nativeErrorMessage(e));
			return false;
		} finally {
			preparing = false;
		}
	}

	async function propose(arrangement: Arrangement, label: string) {
		if (!service) return;
		if (!(await prepare([arrangement.by, arrangement.groupBy]))) return;
		const next = arrange(items, arrangement, { genres: service.genres, features: service.features });
		proposal = { label, items: next, groupBy: arrangement.groupBy };
	}

	const grouping = $derived(groupBy ? { groupBy, groupOrder } : {});
	const groupLabel = $derived(groupBy ? `, grouped by ${PROPERTIES[groupBy].label.toLowerCase()}` : '');
	const sort = () =>
		sortBy === 'random'
			? propose({ mode: 'shuffle', ...grouping }, groupBy ? `Shuffle within ${PROPERTIES[groupBy].label.toLowerCase()} groups` : 'Shuffle')
			: propose({ mode: 'sort', by: sortBy, direction, ...grouping }, `Sort by ${PROPERTIES[sortBy].label.toLowerCase()}${direction < 0 ? ', descending' : ''}${groupLabel}`);
	const reverse = () => propose({ mode: 'reverse' }, 'Reverse');

	async function applyProposal(play = false) {
		if (!service || !proposal) return;
		const { label, items: next } = proposal;
		const ok = await service.apply(model.playlist, next.map((i) => i.key), label);
		if (ok) proposal = undefined;
		if (ok && play) await service.play(model.playlist);
	}

	async function restore(order: SavedOrder) {
		if (!service) return;
		showHistory = false;
		await service.restore(model.playlist, order);
	}

	async function addMissing(order: SavedOrder) {
		const uris = service?.missingFrom(order, items) ?? [];
		if (!uris.length) return;
		const choice = await app.dialogs.confirm({
			title: `Add ${uris.length} song${uris.length === 1 ? '' : 's'} back?`,
			message: `${uris.length === 1 ? 'This song was' : 'These songs were'} in the playlist in that order and ${uris.length === 1 ? 'is' : 'are'} not now. ${uris.length === 1 ? 'It goes' : 'They go'} to the end; nothing is removed.`,
			buttons: [
				{ id: 'add', label: 'Add Back', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'add') return;
		await service?.addBack(model.playlist, uris);
		await load();
	}

	async function toggleHistory() {
		showHistory = !showHistory;
		if (showHistory && service) history = await service.history(model.playlist);
	}

	const shown = $derived(proposal?.items ?? items);
	const groups = $derived(proposal?.groupBy && service ? groupNames(shown, proposal.groupBy, { genres: service.genres, features: service.features }) : undefined);
	const totalMs = $derived(items.reduce((sum, i) => sum + i.durationMs, 0));
	const moved = $derived(proposal ? proposal.items.filter((item, i) => items[i]?.key !== item.key).length : 0);

	const time = (ms: number) => {
		const s = Math.round(ms / 1000);
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
	};
	const hours = (ms: number) => {
		const m = Math.round(ms / 60000);
		return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
	};
	const date = (iso: string) => (iso ? new Date(iso).toLocaleDateString() : '');
</script>

<div class="playlist">
	{#if !service}
		<EmptyState title="Starting Spotify…" />
	{:else if !playlist}
		<EmptyState title={service.loading || !service.accounts.length ? 'Loading…' : 'This playlist is not in the library of a signed-in Spotify account'}>
			{#if !service.loading && service.accounts.length}<Button onclick={() => service?.refresh()}>Refresh</Button>{/if}
		</EmptyState>
	{:else}
		<header>
			{#if playlist.image}<img class="cover" src={playlist.image} alt="" />{/if}
			<div class="title">
				<h1>{playlist.name}</h1>
				<div class="sub">
					{playlist.owner.name} · {items.length || playlist.total} songs{#if totalMs}, {hours(totalMs)}{/if}
					{#if service.accounts.length > 1} · via {service.accountName(playlist.account)}{/if}
					{#if !playlist.editable} · <strong>read-only</strong> (Spotify only lets apps change playlists you own or collaborate on){/if}
				</div>
			</div>
			<div class="head-actions">
				{#if playlist.editable}
					<Button variant="primary" onclick={() => app.run('spotify.shufflePlaylist', playlist.id)} disabled={!!operation} title="Put the whole playlist in a truly random order on Spotify, to play it in order"><Shuffle size={14} /> Shuffle Playlist</Button>
				{/if}
				<Button onclick={() => service?.play(playlist.id)}><Play size={14} /> Play in Order</Button>
				<IconButton icon={RotateCcwClock} label="Earlier Orders" active={showHistory} onclick={toggleHistory} />
				<IconButton icon={RefreshCw} label="Reload from Spotify" onclick={load} disabled={loading} />
			</div>
		</header>

		{#if interrupted && !operation}
			<div class="banner warn">
				<span>"{interrupted.label}" did not finish. Every song is still in the playlist, partly in the new order.</span>
				<Button variant="primary" onclick={() => service?.resume(model.playlist)}>Continue</Button>
				<Button onclick={() => service?.undoInterrupted(model.playlist)}>Undo</Button>
				<Button onclick={async () => { await service?.dismissInterrupted(model.playlist); interrupted = undefined; }}>Leave as It Is</Button>
			</div>
		{/if}

		{#if operation}
			<div class="banner">
				<span>{operation.label}: {operation.progress.message}</span>
				{#if operation.progress.total}<progress max={operation.progress.total} value={operation.progress.done}></progress>{/if}
				<Button onclick={() => service?.cancel(model.playlist)}>Stop</Button>
			</div>
		{:else if proposal}
			<div class="banner proposal">
				<span><strong>{proposal.label}</strong>: a preview, Spotify is not changed yet. {moved} of {items.length} songs change place.</span>
				<Button variant="primary" onclick={() => applyProposal()} disabled={!playlist.editable}>Apply to Spotify</Button>
				<Button onclick={() => applyProposal(true)} disabled={!playlist.editable}>Apply and Play</Button>
				<Button onclick={() => (proposal = undefined)}>Discard</Button>
			</div>
		{:else if playlist.editable}
			<div class="tools">
				<label>Order
					<select bind:value={sortBy}>
						<option value="random">Random (shuffle)</option>
						{#each sortable as p (p)}<option value={p}>by {PROPERTIES[p].label.toLowerCase()}</option>{/each}
					</select>
				</label>
				{#if sortBy !== 'random'}
					<IconButton icon={ArrowUpDown} label={direction > 0 ? 'Ascending (click for descending)' : 'Descending (click for ascending)'} active={direction < 0} onclick={() => (direction = direction > 0 ? -1 : 1)} />
				{/if}
				<span class="sep"></span>
				<label>Group by
					<select bind:value={groupBy}>
						<option value="">Nothing</option>
						{#each groupable as p (p)}<option value={p}>{PROPERTIES[p].label}</option>{/each}
					</select>
				</label>
				{#if groupBy}
					<label>groups
						<select bind:value={groupOrder}>
							<option value="name">by name</option>
							<option value="size">largest first</option>
							<option value="random">in random order</option>
						</select>
					</label>
				{/if}
				<Button variant="primary" onclick={sort} disabled={!loaded || !!preparing}>{sortBy === 'random' ? 'Shuffle' : 'Sort'}</Button>
				<span class="sep"></span>
				<Button onclick={reverse} disabled={!loaded}>Reverse</Button>
				<span class="muted">Shows a preview first; Spotify changes only when you apply it.</span>
				{#if preparing}<span class="muted">{preparing}</span>{/if}
			</div>
		{/if}

		{#if showHistory}
			<div class="history">
				<div class="history-head">Earlier orders (saved before every change CreaCore makes)</div>
				{#each history as order (order.id)}
					{@const lost = service.missingFrom(order, items).length}
					<div class="order">
						<span class="when">{new Date(order.at).toLocaleString()}</span>
						<span class="what">{order.label} · {order.uris.length} songs{#if lost} · {lost} no longer in the playlist{/if}</span>
						<Button onclick={() => restore(order)} disabled={!playlist.editable || !!operation}>Restore This Order</Button>
						{#if lost}<Button onclick={() => addMissing(order)} disabled={!playlist.editable}>Add Missing Songs Back</Button>{/if}
					</div>
				{:else}
					<div class="muted">No earlier orders yet.</div>
				{/each}
			</div>
		{/if}

		{#if error}
			<EmptyState title="Could not read the playlist"><p>{error}</p><Button onclick={load}>Try Again</Button></EmptyState>
		{:else if !loaded}
			<EmptyState title="Loading songs…" />
		{:else}
			<div class="list" role="list">
				{#each shown as item, i (item.key)}
					{#if groups && (i === 0 || groups.get(item.key) !== groups.get(shown[i - 1]!.key))}
						<div class="group">{groups.get(item.key) || 'Unknown'}</div>
					{/if}
					<div class="song" class:unavailable={item.type === 'unavailable'} class:moved={proposal && items[i]?.key !== item.key} role="listitem" ondblclick={() => !proposal && item.type !== 'unavailable' && service?.play(model.playlist, i)}>
						<span class="n">{i + 1}</span>
						{#if item.album.image}<img src={item.album.image} alt="" loading="lazy" />{:else}<span class="img"></span>{/if}
						<span class="what">
							<span class="name">{item.name}{#if item.explicit}<span class="e" title="Explicit">E</span>{/if}{#if item.type === 'local'}<span class="tag">local file</span>{/if}</span>
							<span class="artists">{item.artists.map((a) => a.name).join(', ')}</span>
						</span>
						<span class="album">{item.album.name}</span>
						<span class="added">{date(item.addedAt)}</span>
						<span class="duration">{time(item.durationMs)}</span>
					</div>
				{/each}
			</div>
		{/if}
	{/if}
</div>

<style>
	.playlist {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		overflow: auto;
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
		padding: var(--cc-space-4) var(--cc-space-4) var(--cc-space-3);
	}
	.cover {
		width: 72px;
		height: 72px;
		border-radius: 4px;
		object-fit: cover;
	}
	.title {
		flex: 1;
		min-width: 0;
	}
	h1 {
		margin: 0;
		font-size: 22px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sub {
		color: var(--cc-fg-muted);
		font-size: 12px;
		margin-top: 2px;
	}
	.head-actions {
		display: flex;
		align-items: center;
		gap: var(--cc-space-1);
	}
	.head-actions :global(button) {
		gap: 6px;
	}
	.tools,
	.banner {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-4);
		border-top: 1px solid var(--cc-border);
		border-bottom: 1px solid var(--cc-border);
		font-size: 12px;
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--cc-bg);
	}
	.tools :global(button) {
		gap: 6px;
	}
	.banner span {
		flex: 1;
		min-width: 200px;
	}
	.banner.proposal {
		background: color-mix(in srgb, var(--cc-accent) 12%, var(--cc-bg));
	}
	.banner.warn {
		background: color-mix(in srgb, var(--cc-warning) 14%, var(--cc-bg));
	}
	progress {
		width: 160px;
	}
	.sep {
		width: 1px;
		height: 18px;
		background: var(--cc-border);
	}
	label {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-1);
		color: var(--cc-fg-muted);
	}
	select {
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm, 4px);
		font: inherit;
		padding: 2px 4px;
	}
	.muted {
		color: var(--cc-fg-subtle);
		font-size: 12px;
	}
	.history {
		padding: var(--cc-space-2) var(--cc-space-4);
		border-bottom: 1px solid var(--cc-border);
		font-size: 12px;
	}
	.history-head {
		font-weight: 600;
		margin-bottom: var(--cc-space-1);
	}
	.order {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 2px 0;
	}
	.order .when {
		width: 150px;
		flex-shrink: 0;
	}
	.order .what {
		flex: 1;
		color: var(--cc-fg-muted);
	}
	.list {
		padding: var(--cc-space-2) var(--cc-space-2) var(--cc-space-5);
	}
	.group {
		padding: var(--cc-space-3) var(--cc-space-2) var(--cc-space-1);
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--cc-fg-muted);
	}
	.song {
		display: grid;
		grid-template-columns: 36px 32px minmax(0, 3fr) minmax(0, 2fr) 90px 48px;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 3px var(--cc-space-2);
		border-radius: 4px;
		font-size: 13px;
		content-visibility: auto;
		contain-intrinsic-size: auto 40px;
	}
	.song:hover {
		background: var(--cc-bg-hover);
	}
	.song.moved .n {
		color: var(--cc-accent);
	}
	.song.unavailable {
		opacity: 0.5;
	}
	.song img,
	.song .img {
		width: 32px;
		height: 32px;
		border-radius: 2px;
		object-fit: cover;
		background: var(--cc-bg-input);
	}
	.n,
	.duration,
	.added {
		color: var(--cc-fg-subtle);
		font-variant-numeric: tabular-nums;
		font-size: 12px;
	}
	.n {
		text-align: right;
	}
	.what {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.name,
	.artists,
	.album {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.artists,
	.album {
		color: var(--cc-fg-muted);
		font-size: 12px;
	}
	.e,
	.tag {
		margin-left: 6px;
		padding: 0 3px;
		font-size: 9px;
		border-radius: 2px;
		background: var(--cc-fg-subtle);
		color: var(--cc-bg);
		vertical-align: middle;
	}
	p {
		margin: var(--cc-space-2) 0;
	}
</style>
