<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import Film from '@lucide/svelte/icons/film';
	import Music from '@lucide/svelte/icons/music';
	import ImageIcon from '@lucide/svelte/icons/image';
	import FilePlus from '@lucide/svelte/icons/file-plus';
	import Gauge from '@lucide/svelte/icons/gauge';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { findMedia, importMedia, makePreviewCopies } from '../actions';
	import { mediaUrl, PATHS_MIME } from '../media';
	import { formatTime, type Asset } from '../timeline';
	import { VideoModel } from '../video-model.svelte';

	/**
	 * Files of the active video edit. Drag one onto the timeline, or
	 * double-click it to place it at the playhead. Files dragged here from
	 * the Explorer are added to the list without going on the timeline.
	 */
	let {}: PanelProps = $props();
	const app = getApp();

	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof VideoModel ? m : undefined;
	});

	let thumbs = $state<Record<string, string>>({});
	$effect(() => {
		for (const asset of model?.project.assets ?? []) {
			if (asset.kind !== 'image' || thumbs[asset.path]) continue;
			void mediaUrl(asset.path).then((url) => (thumbs = { ...thumbs, [asset.path]: url }));
		}
	});

	const used = $derived(new Set(model?.project.clips.map((c) => c.assetId) ?? []));
	let over = $state(false);

	function ondragstart(event: DragEvent, asset: Asset) {
		event.dataTransfer?.setData(PATHS_MIME, JSON.stringify([asset.path]));
		event.dataTransfer?.setData('text/plain', asset.path);
	}

	function ondragover(event: DragEvent) {
		if (!model || !event.dataTransfer?.types.includes(PATHS_MIME)) return;
		event.preventDefault();
		over = true;
	}

	function ondrop(event: DragEvent) {
		over = false;
		const raw = event.dataTransfer?.getData(PATHS_MIME);
		if (!raw || !model) return;
		event.preventDefault();
		model.addMedia(JSON.parse(raw)).catch((error) => app.notifications.error('Some files could not be added', error.message));
	}

	function place(asset: Asset) {
		model?.addMedia([asset.path], { time: model.time }).catch((error) => app.notifications.error('Could not add the file', error.message));
	}
</script>

{#if !model}
	<EmptyState title="Nothing open to edit">Open a video, sound or picture file, or a .ccvideo project, to edit it here.</EmptyState>
{:else}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="media" class:over {ondragover} ondragleave={() => (over = false)} {ondrop}>
		<HideableGroup group="video.media" label="Media Panel">
			<div class="head">
				<span>{model.project.assets.length} {model.project.assets.length === 1 ? 'file' : 'files'}</span>
				{#if isTauri() && model.project.assets.some((a) => a.kind === 'video')}
					<Hideable id="video.media.copies" label="Preview Copies">
						<IconButton icon={Gauge} size={14} label="Make Preview Copies: small copies that play smoothly; the export uses the originals" onclick={() => void makePreviewCopies(app, model!, model!.project.assets)} />
					</Hideable>
				{/if}
				<Hideable id="video.media.import" label="Import">
					<IconButton icon={FilePlus} size={14} label="Import Media" onclick={() => importMedia(app, model!, false)} />
				</Hideable>
			</div>
		</HideableGroup>
		<ul>
			{#each model.project.assets as asset (asset.id)}
				<li>
					<button
						type="button"
						draggable="true"
						class:unused={!used.has(asset.id)}
						title={`${asset.path}\nDrag onto the timeline, or double-click to place it at the playhead`}
						ondragstart={(e) => ondragstart(e, asset)}
						ondblclick={() => place(asset)}
					>
						<span class="thumb">
							{#if asset.kind === 'image' && thumbs[asset.path]}
								<img src={thumbs[asset.path]} alt="" />
							{:else if asset.kind === 'image'}
								<ImageIcon size={18} />
							{:else if asset.kind === 'audio'}
								<Music size={18} />
							{:else}
								<Film size={18} />
							{/if}
						</span>
						<span class="text">
							<span class="name">{asset.name}</span>
							<span class="meta">
								{asset.kind === 'image' ? 'Picture' : formatTime(asset.duration, model.project.fps)}
								{#if asset.width}· {asset.width}×{asset.height}{/if}
								{#if asset.kind === 'video' && !asset.hasAudio}· no sound{/if}
								{#if model.copies[asset.path]}· preview copy{/if}
							</span>
						</span>
					</button>
					{#if model.missing.includes(asset.id)}
						<button type="button" class="find" onclick={() => void findMedia(app, model!, asset)}>Not where it was. Find File</button>
					{/if}
				</li>
			{/each}
		</ul>
		<p class="hint">Drag files here from the Explorer to add them, or straight onto the timeline.</p>
	</div>
{/if}

<style>
	.media {
		display: flex;
		flex-direction: column;
		height: 100%;
		font-size: var(--cc-font-size-sm);
	}

	.media.over {
		outline: 2px dashed var(--cc-accent);
		outline-offset: -4px;
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 2px var(--cc-space-2);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0 4px;
		overflow: auto;
	}

	li .find {
		padding-left: 52px;
		color: var(--cc-warning, #e0a030);
		font-size: var(--cc-font-size-xs);
	}

	li button {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 4px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		text-align: left;
		font: inherit;
		cursor: grab;
	}

	li button:hover {
		background: var(--cc-bg-hover);
	}

	.unused .name {
		color: var(--cc-fg-muted);
	}

	.thumb {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 30px;
		border-radius: 3px;
		background: var(--cc-bg-sunken);
		color: var(--cc-fg-muted);
		overflow: hidden;
	}

	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.name,
	.meta {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.meta {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}

	.hint {
		margin: auto 0 0;
		padding: var(--cc-space-2);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>
