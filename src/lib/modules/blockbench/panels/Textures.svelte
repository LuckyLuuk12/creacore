<script lang="ts">
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import Download from '@lucide/svelte/icons/download';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import PaintBucket from '@lucide/svelte/icons/paint-bucket';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { dataUrlBlob, pickImage, saveFile } from '../files';
	import type { BlockModel } from '../model.svelte';

	/** The model's textures: add, replace, rename, apply to the selection, save, delete. */
	let { model, selected = $bindable() }: { model: BlockModel; selected?: string } = $props();
	const app = getApp();

	const textures = $derived(model.data?.textures ?? []);
	const current = $derived(textures.find((t) => t.uuid === selected));
	const java = $derived(model.data?.format === 'java');
	let renaming = $state<string | undefined>(undefined);

	$effect(() => {
		if (!current && textures.length) selected = textures[0]!.uuid;
	});

	async function add() {
		try {
			const file = await pickImage('Add Texture');
			if (!file) return;
			const t = await model.addTexture(file);
			selected = t.uuid;
		} catch (error) {
			app.reportError(error, 'Could not add the texture');
		}
	}

	async function replace(id: string) {
		try {
			const file = await pickImage('Replace Texture');
			if (file) await model.replaceTexture(id, file);
		} catch (error) {
			app.reportError(error, 'Could not replace the texture');
		}
	}

	async function exportTexture(id: string) {
		const t = textures.find((x) => x.uuid === id);
		if (!t?.source) return;
		try {
			const name = /\.png$/i.test(t.name) ? t.name : `${t.name}.png`;
			const path = await saveFile('Save Texture', t.path ?? name, { name: 'PNG Image', extensions: ['png'] }, dataUrlBlob(t.source));
			if (path) app.notifications.info(`Saved "${name}"`);
		} catch (error) {
			app.reportError(error, 'Could not save the texture');
		}
	}

	function finishRename(id: string, value: string) {
		renaming = undefined;
		const name = value.trim();
		if (name && name !== textures.find((t) => t.uuid === id)?.name) model.updateTexture(id, 'Rename Texture', { name });
	}
</script>

<section class="textures" aria-label="Textures">
	<header>
		<span class="title">Textures</span>
		<IconButton icon={ImagePlus} label="Add Texture…" size={14} onclick={add} />
	</header>
	<div class="list" role="listbox" aria-label="Textures" tabindex="-1">
		{#each textures as t (t.uuid)}
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<div class="texture" class:selected={t.uuid === selected} role="option" tabindex="-1" aria-selected={t.uuid === selected} onclick={() => (selected = t.uuid)} ondblclick={() => (renaming = t.uuid)}>
				<span class="thumb" class:missing={!t.source}>
					{#if t.source}<img src={t.source} alt="" />{:else}?{/if}
				</span>
				<span class="info">
					{#if renaming === t.uuid}
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="rename"
							value={t.name}
							autofocus
							onblur={(e) => finishRename(t.uuid, e.currentTarget.value)}
							onkeydown={(e) => {
								e.stopPropagation();
								if (e.key === 'Enter') e.currentTarget.blur();
								if (e.key === 'Escape') renaming = undefined;
							}}
						/>
					{:else}
						<span class="name">{t.key ? `#${t.key}` : t.name}</span>
					{/if}
					<span class="meta">{t.source ? `${t.width} × ${t.height}` : 'not found'}{t.resource ? ` · ${t.resource}` : ''}</span>
				</span>
			</div>
		{:else}
			<p class="empty">No textures. Faces show their outliner colour.</p>
		{/each}
	</div>
	{#if current}
		<div class="actions">
			<IconButton icon={PaintBucket} label={model.selection.length ? 'Apply to Selected Elements' : 'Apply to All Elements'} size={14} onclick={() => model.applyTexture(current.uuid)} />
			<IconButton icon={RefreshCw} label="Replace Image…" size={14} onclick={() => replace(current.uuid)} />
			<IconButton icon={Download} label="Save Image As…" size={14} disabled={!current.source} onclick={() => exportTexture(current.uuid)} />
			<IconButton icon={Trash} label="Delete Texture" size={14} onclick={() => model.removeTexture(current.uuid)} />
		</div>
		{#if java}
			<label class="resource" title="Where Minecraft finds the texture, such as block/stone or mymod:item/gem">
				<span>Resource</span>
				<input value={current.resource ?? ''} placeholder="block/stone" onchange={(e) => model.updateTexture(current.uuid, 'Texture Resource', { resource: e.currentTarget.value.trim() || undefined })} />
			</label>
		{/if}
	{/if}
</section>

<style>
	.textures {
		display: flex;
		flex-direction: column;
		min-height: 0;
		max-height: 45%;
		border-top: 1px solid var(--cc-border);
	}
	header {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px 6px 2px 10px;
		border-bottom: 1px solid var(--cc-border);
	}
	.title {
		flex: 1;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.list {
		overflow: auto;
		padding: 2px 0;
		outline: none;
	}
	.texture {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 3px 8px;
		cursor: default;
	}
	.texture:hover {
		background: var(--cc-bg-hover);
	}
	.texture.selected {
		background: var(--cc-accent-muted);
	}
	.thumb {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
		border: 1px solid var(--cc-border);
		background: repeating-conic-gradient(#8884 0 25%, transparent 0 50%) 0 0 / 8px 8px;
		color: var(--cc-fg-muted);
	}
	.thumb img {
		max-width: 100%;
		max-height: 100%;
		image-rendering: pixelated;
	}
	.thumb.missing {
		border-style: dashed;
	}
	.info {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
	.name,
	.meta {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.name {
		font-size: var(--cc-font-size-sm);
	}
	.meta {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.rename,
	.resource input {
		min-width: 0;
		height: 20px;
		padding: 0 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, var(--cc-bg-editor));
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-sm);
	}
	.actions {
		display: flex;
		gap: 2px;
		padding: 2px 6px;
		border-top: 1px solid var(--cc-border);
	}
	.resource {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 8px 6px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.resource input {
		flex: 1;
	}
	.empty {
		margin: 8px 12px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
</style>
