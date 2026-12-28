<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import Star from '@lucide/svelte/icons/star';
	import X from '@lucide/svelte/icons/x';
	import { untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import { formatSize } from '#lib/modules/files/folder-path.ts';
	import type { MediaKind } from '#lib/modules/files/media.ts';
	import Thumb from '#lib/modules/files/Thumb.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { filterMedia, type Marks, type SortBy } from './library';
	import { MediaLibrary } from './library.svelte';
	import { keepScroll } from '#lib/shell/keep-scroll.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	/** All pictures, videos and sounds of a folder as a wall, with ratings and tags. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const root = $derived((editor.document.model as { root: string }).root);
	let library = $state.raw<MediaLibrary>();
	$effect(() => {
		const folder = root;
		const made = untrack(() => new MediaLibrary(app, folder));
		library = made;
		return () => made.dispose();
	});

	let text = $state('');
	const kinds = new SvelteSet<MediaKind>();
	let rating = $state(0);
	let tag = $state('');
	let color = $state<string>();
	let sort = $state<SortBy>('newest');
	let size = $state(140);
	const selection = new SvelteSet<string>();
	let anchor = $state<string>();
	let newTag = $state('');

	const KINDS: [MediaKind, string][] = [['image', 'Pictures'], ['video', 'Videos'], ['audio', 'Sounds']];
	const COLORS: [string, string][] = [['Red', '#d92b2b'], ['Orange', '#ef8a1d'], ['Yellow', '#eed02b'], ['Green', '#3c9f42'], ['Teal', '#2aa8a0'], ['Blue', '#2f62d0'], ['Purple', '#8444c4'], ['Pink', '#e2659f'], ['Brown', '#7a4f2e'], ['White', '#f5f5f5'], ['Grey', '#8a8a8a'], ['Black', '#111111']];
	const marks = $derived(library?.marks ?? new Map<string, Marks>());
	const shown = $derived(library ? filterMedia(library.files, marks, { text, kinds, rating, tag, color, sort }, library.colors) : []);
	const tags = $derived.by(() => {
		const count = new Map<string, number>();
		if (!marks.size) return [];
		for (const f of library?.files ?? []) for (const t of marks.get(f.path)?.tags ?? []) count.set(t, (count.get(t) ?? 0) + 1);
		return [...count].sort((a, b) => a[0].localeCompare(b[0]));
	});
	const selected = $derived(selection.size ? (library?.files.filter((f) => selection.has(f.path)) ?? []) : []);
	const one = $derived(selected.length === 1 ? selected[0] : undefined);
	const shared = $derived(selected.length ? selected.map((f) => marks.get(f.path)?.tags ?? []).reduce((a, b) => a.filter((t) => b.includes(t))) : []);
	const stars = $derived(selected.length ? Math.min(...selected.map((f) => marks.get(f.path)?.rating ?? 0)) : 0);
	$effect(() => {
		if (color && !library?.loading) void library?.findColors(() => !!color);
	});

	// ---- the wall: only the rows in view exist ------------------------------------------
	let top = $state(0);
	let width = $state(600);
	let height = $state(600);
	const GAP = 8;
	const columns = $derived(Math.max(1, Math.floor((width - GAP) / (size + GAP))));
	const row = $derived(size + 24 + GAP);
	const rows = $derived(Math.ceil(shown.length / columns));
	const first = $derived(Math.max(0, Math.floor(top / row) - 1));
	const visible = $derived(shown.slice(first * columns, (first + Math.ceil(height / row) + 3) * columns));

	function pick(path: string, e: MouseEvent | KeyboardEvent) {
		if (e.shiftKey && anchor) {
			const [a, b] = [shown.findIndex((f) => f.path === anchor), shown.findIndex((f) => f.path === path)].sort((x, y) => x - y);
			selection.clear();
			for (const f of shown.slice(Math.max(0, a!), b! + 1)) selection.add(f.path);
			return;
		}
		if (e.ctrlKey || e.metaKey) {
			if (!selection.delete(path)) selection.add(path);
		} else {
			selection.clear();
			selection.add(path);
		}
		anchor = path;
	}
	const open = (path: string) => library && app.run('file.openPath', library.full(path));
	function onkeydown(e: KeyboardEvent) {
		if ((e.target as HTMLElement).closest('input, .cc-select')) return;
		if (/^[0-5]$/.test(e.key) && selection.size && !e.ctrlKey && !e.metaKey) rate(Number(e.key));
		else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) for (const f of shown) selection.add(f.path);
		else if (e.key === 'Escape' && selection.size) selection.clear();
		else if (e.key.startsWith('Arrow') && anchor) {
			const at = shown.findIndex((f) => f.path === anchor);
			const to = shown[at + { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]!];
			if (!to) return;
			selection.clear();
			selection.add((anchor = to.path));
			const y = Math.floor(shown.indexOf(to) / columns) * row;
			if (wall && (y < wall.scrollTop || y + row > wall.scrollTop + height)) wall.scrollTop = y < wall.scrollTop ? y : y + row - height;
		} else return;
		e.preventDefault();
	}
	let wall = $state<HTMLElement>();
	const rate = (n: number) => library?.mark(selection, (m) => ({ ...m, rating: n }));
	function addTag(e: SubmitEvent) {
		e.preventDefault();
		const name = newTag.trim().replace(/^#/, '');
		newTag = '';
		if (name) library?.mark(selection, (m) => ({ ...m, tags: m.tags.includes(name) ? m.tags : [...m.tags, name] }));
	}
	const dropTag = (name: string) => library?.mark(selection, (m) => ({ ...m, tags: m.tags.filter((t) => t !== name) }));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="library" {onkeydown}>
	<header>
		<input type="search" placeholder="Search names and tags" aria-label="Search names and tags" bind:value={text} />
		{#each KINDS as [kind, label] (kind)}
			<Button size="sm" variant={kinds.has(kind) ? 'primary' : 'secondary'} aria-pressed={kinds.has(kind)} onclick={() => kinds.delete(kind) || kinds.add(kind)}>{label}</Button>
		{/each}
		<Select label="Rating" bind:value={rating} options={[{ value: 0, label: 'Any rating' }, ...[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${'★'.repeat(n)}${n < 5 ? ' and up' : ''}` }))]} />
		{#if tags.length}<Select label="Tag" bind:value={tag} options={[{ value: '', label: 'Any tag' }, ...tags.map(([t, n]) => ({ value: t, label: `${t} (${n})` }))]} />{/if}
		<Select label="Sort by" bind:value={sort} options={choices<SortBy>({ newest: 'Newest first', name: 'By name', largest: 'Largest first', rating: 'Best rated' })} />
		<span class="colors" role="group" aria-label="Colour">
			{#each COLORS as [name, hex] (hex)}<button type="button" class="swatch" style:background={hex} title={name} aria-label={name} aria-pressed={color === hex} onclick={() => (color = color === hex ? undefined : hex)}></button>{/each}
		</span>
		<input type="range" min="80" max="320" step="20" aria-label="Size of the previews" bind:value={size} />
		{#if library?.loading}
			<span class="count" aria-live="off">{library.found.toLocaleString(locale())} found, {library.folders.toLocaleString(locale())} folders…</span>
			<Button size="sm" onclick={() => library?.stop()}>Stop</Button>
		{:else if library?.stopped}
			<Button size="sm" onclick={() => void library?.scan()}>Look Again</Button>
		{/if}
		<span class="count">{library?.loading ? '' : library?.coloring !== undefined ? `Finding colours: ${Math.round(library.coloring * 100)}%` : `${shown.length} of ${library?.files.length ?? 0}${library?.stopped ? ' (stopped early)' : library?.truncated ? ' (more than the limit in Settings)' : ''}`}</span>
	</header>
	{#if library?.broken}<p class="warn">The ratings and tags in .creacore/media.json cannot be read, so they are not shown and not changed: {library.broken}</p>{/if}
	<div class="main">
		{#if library?.error}<EmptyState title="Could not read the folder">{library.error}</EmptyState>
		{:else if library && !library.loading && !shown.length}<EmptyState title={library.files.length ? 'Nothing matches' : 'No pictures, videos or sounds here'} />{/if}
		<div class="wall" bind:this={wall} bind:clientWidth={width} bind:clientHeight={height} {@attach keepScroll} onscroll={(e) => (top = e.currentTarget.scrollTop)} role="listbox" aria-multiselectable="true" aria-label="Media" tabindex="-1">
			<div class="space" style:height="{rows * row + GAP}px">
				{#each visible as f, i (f.path)}
					{@const at = first * columns + i}
					{@const m = marks.get(f.path)}
					<div class="tile" role="option" aria-selected={selection.has(f.path)} tabindex="0" title={f.path} style:width="{size}px" style:left="{GAP + (at % columns) * (size + GAP)}px" style:top="{GAP + Math.floor(at / columns) * row}px"
						onclick={(e) => pick(f.path, e)} ondblclick={() => open(f.path)} onkeydown={(e) => (e.key === 'Enter' ? open(f.path) : e.key === ' ' && (e.preventDefault(), pick(f.path, e)))}>
						<Thumb name={f.path} path={library!.full(f.path)} folder={false} {size} version={f.modified || undefined} />
						{#if m?.rating}<span class="rating" aria-label="{m.rating} stars">{'★'.repeat(m.rating)}</span>{/if}
						<span class="label">{basename(f.path)}</span>
					</div>
				{/each}
			</div>
		</div>
		{#if selected.length}
			<aside aria-label="Selected">
				<div class="top"><strong>{one ? basename(one.path) : `${selected.length} files`}</strong><IconButton icon={X} size={14} label="Close" onclick={() => selection.clear()} /></div>
				{#if one}<div class="big"><Thumb name={one.path} path={library!.full(one.path)} folder={false} size={200} version={one.modified || undefined} /></div>{/if}
				<p>{one ? `${one.path}, ` : ''}{formatSize(selected.reduce((n, f) => n + f.size, 0))}{one?.modified ? `, ${new Date(one.modified).toLocaleString(locale())}` : ''}</p>
				<div class="stars" role="group" aria-label="Rating">
					{#each [1, 2, 3, 4, 5] as n (n)}<button type="button" class:on={n <= stars} aria-label="{n} stars" aria-pressed={n === stars} onclick={() => rate(n === stars ? 0 : n)}><Star size={18} fill={n <= stars ? 'currentColor' : 'none'} /></button>{/each}
				</div>
				<div class="tags">{#each shared as t (t)}<button type="button" title="Remove this tag" onclick={() => dropTag(t)}>{t} <X size={11} /></button>{/each}</div>
				<form onsubmit={addTag}><input list="media-tags-{editor.viewId}" placeholder="Add a tag" aria-label="Add a tag" bind:value={newTag} /><datalist id="media-tags-{editor.viewId}">{#each tags as [t] (t)}<option value={t}></option>{/each}</datalist></form>
				{#if one}<Button size="sm" onclick={() => open(one.path)}>Open</Button><Button size="sm" onclick={() => app.run('file.openWith', library!.full(one.path))}>Open With…</Button>{/if}
				{#if selected.length > 1}<Button size="sm" onclick={() => app.run('fileTools.rename', undefined, selected.map((f) => library!.full(f.path)))}>Rename Several…</Button>{/if}
			</aside>
		{/if}
	</div>
</div>

<style>
	.library {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	input:not([type='range']) {
		height: 26px;
		min-width: 0;
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	input[type='range'] {
		width: 90px;
	}
	.colors {
		display: inline-flex;
		gap: 3px;
	}
	.swatch {
		width: 18px;
		height: 18px;
		padding: 0;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: 50%;
		cursor: pointer;
	}
	.swatch[aria-pressed='true'] {
		outline: 2px solid var(--cc-accent);
		outline-offset: 1px;
	}
	.count {
		color: var(--cc-fg-subtle);
	}
	.warn {
		margin: 0;
		padding: var(--cc-space-2) var(--cc-space-3);
		color: var(--cc-danger);
	}
	.main {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.main > :global(.empty) {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
	.wall {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		outline: none;
	}
	.space {
		position: relative;
	}
	.tile {
		position: absolute;
		border-radius: var(--cc-radius-sm);
		cursor: pointer;
	}
	.tile :global(.thumb) {
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-panel);
	}
	.tile[aria-selected='true'] {
		outline: 2px solid var(--cc-accent);
	}
	.label {
		display: block;
		overflow: hidden;
		height: 20px;
		padding: 0 4px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		line-height: 20px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rating {
		position: absolute;
		top: 4px;
		left: 4px;
		padding: 0 4px;
		border-radius: 3px;
		background: rgb(0 0 0 / 0.6);
		color: #ffd24a;
		font-size: 11px;
	}
	aside {
		display: flex;
		flex: 0 0 min(230px, 50%);
		flex-direction: column;
		align-items: stretch;
		gap: var(--cc-space-2);
		padding: var(--cc-space-3);
		border-left: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
		overflow: auto;
		overflow-wrap: anywhere;
	}
	.top {
		display: flex;
		justify-content: space-between;
		gap: var(--cc-space-2);
	}
	.big {
		display: flex;
		justify-content: center;
	}
	p {
		margin: 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.stars button {
		padding: 2px;
		border: none;
		background: none;
		color: var(--cc-fg-subtle);
		cursor: pointer;
	}
	.stars button.on {
		color: #e5b32a;
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.tags button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: 99px;
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}
	form input {
		box-sizing: border-box;
		width: 100%;
	}
</style>
