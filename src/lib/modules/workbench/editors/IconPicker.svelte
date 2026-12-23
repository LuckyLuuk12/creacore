<script lang="ts">
	import { untrack } from 'svelte';
	import { Dialog } from 'bits-ui';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import { pickFile } from '#lib/app/pick-file.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import { ICON_COLLECTIONS, parseIconRef, type IconCollection, type IconRef } from '#lib/core/icons/collections.ts';
	import { drawnId, labelOf } from '#lib/core/icons/drawn-icons.ts';
	import { FILE_KINDS } from '#lib/core/icons/kinds.ts';
	import { materialIcons } from '#lib/core/icons/material.svelte.ts';
	import { ownIcons, squarePng } from '#lib/core/icons/own-icons.svelte.ts';
	import { searchWords } from '#lib/core/search/words.ts';

	/** Picks an icon for some file types, from any collection or from pictures of the user. */
	interface Props {
		/** Types the icon is for: the dialog is open while there are some. */
		types: string[];
		/** Every type that is known, for the collections that write it on the icon. */
		known: string[];
		current?: IconRef;
		onpick: (icon: IconRef | undefined) => void;
		onforget: (icon: IconRef) => void;
		onclose: () => void;
	}
	let { types, known, current, onpick, onforget, onclose }: Props = $props();
	const app = getApp();
	const own = ownIcons(app.storage);

	const theme = app.settings.get('workbench.iconTheme');
	let from = $state<IconCollection | 'own'>(untrack(() => (current && parseIconRef(current)?.from) || (theme === 'none' ? 'material' : theme)));
	let query = $state('');
	let dropping = $state(false);

	const PICTURES = { name: 'Pictures', extensions: ['svg', 'png', 'ico', 'webp', 'jpg', 'jpeg', 'gif', 'bmp', 'avif'] };

	const ids = $derived.by(() => {
		if (from === 'own') return own.all.map(([id]) => id);
		let all: string[];
		if (from === 'material' || from === 'material-gray') all = materialIcons()?.materialFileIcons() ?? [];
		else if (from === 'outlines' || from === 'minimal') all = [...FILE_KINDS];
		else all = [...new Set([...types, ...known].map((ext) => drawnId({ name: `file.${ext}` }))), ...FILE_KINDS];
		const found = searchWords(query, all, (id) => [{ text: id, weight: 1, fuzzy: from.startsWith('material') }]).items;
		// Any letters can stand on a page or a tile.
		const label = labelOf(query);
		if (label && (from === 'pages' || from === 'tiles') && !found.some((id) => id.endsWith(`-${label}`))) found.unshift(`file-${label}`);
		return found;
	});

	const title = $derived(types.length > 3 ? `Icon for ${types.length} File Types` : `Icon for ${types.map((t) => `.${t}`).join(', ')}`);

	async function add(file: Blob) {
		try {
			onpick(`own:${await own.add(await squarePng(file))}`);
		} catch (error) {
			app.reportError(error, 'Could not use this picture');
		}
	}

	async function choose() {
		try {
			const file = await pickFile('Choose a Picture', PICTURES);
			// The webview only reads an SVG that is called one.
			if (file) await add(new Blob([file.bytes], { type: /\.svg$/i.test(file.name) ? 'image/svg+xml' : '' }));
		} catch (error) {
			app.reportError(error, 'Could not read this picture');
		}
	}

	function drop(event: DragEvent) {
		event.preventDefault();
		dropping = false;
		const file = event.dataTransfer?.files[0];
		if (file) void add(file);
	}
</script>

<Dialog.Root open onOpenChange={(open) => !open && onclose()}>
	<Dialog.Portal>
		<Dialog.Overlay class="cc-dialog-overlay" />
		<Dialog.Content class="cc-dialog cc-icon-picker">
			<Dialog.Title class="cc-dialog-title">{title}</Dialog.Title>
			<div class="from" role="tablist" aria-label="Collection">
				{#each ICON_COLLECTIONS as collection (collection.value)}
					<button type="button" role="tab" aria-selected={from === collection.value} class:on={from === collection.value} onclick={() => (from = collection.value)}>{collection.label}</button>
				{/each}
				<button type="button" role="tab" aria-selected={from === 'own'} class:on={from === 'own'} onclick={() => (from = 'own')}>Your Pictures</button>
			</div>
			{#if from !== 'own'}
				<SearchInput bind:value={query} placeholder={from === 'pages' || from === 'tiles' ? 'Search, or type up to 4 letters to put on it' : 'Search icons'} label="Search icons" />
			{/if}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="grid"
				class:dropping
				ondragover={(e) => {
					e.preventDefault();
					dropping = true;
				}}
				ondragleave={() => (dropping = false)}
				ondrop={drop}
			>
				{#if from === 'own'}
					<button type="button" class="add" onclick={choose}><ImagePlus size={24} aria-hidden="true" />Add Picture…</button>
				{/if}
				{#each ids as id (id)}
					{@const ref = `${from}:${id}`}
					<div class="cell">
						<button type="button" class="icon" class:on={ref === current} aria-pressed={ref === current} aria-label={from === 'own' ? 'Your picture' : id} title={from === 'own' ? undefined : id} onclick={() => onpick(ref)}>
							<FileIcon icon={ref} collection="none" size={36} lazy />
						</button>
						{#if from === 'own'}
							<button type="button" class="forget" aria-label="Remove This Picture" title="Remove This Picture" onclick={() => onforget(ref)}><X size={12} aria-hidden="true" /></button>
						{/if}
					</div>
				{:else}
					{#if from !== 'own'}<p class="empty">No icon found.</p>{/if}
				{/each}
			</div>
			{#if from === 'own'}<p class="hint">SVG, PNG, ICO and other pictures; you can also drop one here. Square ones look best.</p>{/if}
			<div class="cc-dialog-buttons">
				{#if current}<Button onclick={() => onpick(undefined)}>Reset to Collection</Button>{/if}
				<Button onclick={onclose}>Cancel</Button>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	:global(.cc-dialog.cc-icon-picker) {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-3);
		width: min(680px, calc(100vw - 24px));
		max-width: none;
	}
	.from {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-1);
	}
	.from button {
		padding: var(--cc-space-1) var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: 999px;
		background: none;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.from button:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.from button.on {
		border-color: var(--cc-accent);
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(58px, 1fr));
		align-content: start;
		gap: var(--cc-space-1);
		height: min(360px, 45vh);
		padding: var(--cc-space-1);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		overflow: auto;
	}
	.grid.dropping {
		border-color: var(--cc-accent);
	}
	.cell {
		position: relative;
	}
	.icon,
	.add {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		width: 100%;
		height: 58px;
		border: 2px solid transparent;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg);
	}
	.add {
		grid-column: span 2;
		border: 1px dashed var(--cc-border-strong);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.icon:hover,
	.add:hover {
		background: var(--cc-bg-hover);
	}
	.icon.on {
		border-color: var(--cc-accent);
	}
	.forget {
		position: absolute;
		top: 0;
		right: 0;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		border: none;
		border-radius: 999px;
		background: var(--cc-bg-elevated);
		color: var(--cc-fg-muted);
	}
	.forget:hover {
		color: var(--cc-fg);
	}
	.empty,
	.hint {
		margin: 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.empty {
		grid-column: 1 / -1;
		padding: var(--cc-space-4);
		text-align: center;
	}
</style>
