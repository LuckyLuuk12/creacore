<script lang="ts">
	import Play from '@lucide/svelte/icons/play';
	import Link from '@lucide/svelte/icons/link';
	import { getApp } from '#lib/app/app-context.ts';
	import { mediaUrl } from '#lib/app/media-url.ts';
	import { readText, statPath } from '#lib/app/native-project.ts';
	import { thumbnailUrl } from '#lib/app/thumbnails.ts';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';
	import MarkdownPreview from '#lib/modules/markdown/MarkdownPreview.svelte';
	import { cardKind, type BoardModel } from './board-model.svelte';
	import { changeCard, type Card } from './canvas';

	/** What a card shows. `near` is false when zoomed out so far that text cannot be read. */
	let { card, model, near }: { card: Card; model: BoardModel; near: boolean } = $props();
	const app = getApp();
	const path = $derived(card.type === 'file' ? model.pathOf(card) : undefined);
	const kind = $derived(path ? cardKind(path) : undefined);

	let url = $state<string>();
	let text = $state<string>();
	let missing = $state(false);
	let playing = $state(false);
	/** When the file last changed; a new value loads it again. */
	let version = $state<number>();

	$effect(() => {
		const file = path;
		if (!file) return;
		let stale = false;
		const look = async () => {
			const entry = await statPath(file).catch(() => null);
			if (stale) return;
			missing = !entry;
			version = entry?.modified ?? 0;
		};
		void look();
		const subscription = app.project.onDidChangeFiles((folders) => {
			if (folders.some((f) => samePath(f, dirname(file)))) void look();
		});
		return () => {
			stale = true;
			subscription.dispose();
		};
	});

	$effect(() => {
		const file = path;
		if (!file || missing || version === undefined) return;
		const v = version;
		let stale = false;
		const show = (value: string | undefined) => {
			if (!stale) url = value && !value.startsWith('blob:') ? `${value}?v=${v}` : value;
		};
		void (async () => {
			if (kind === 'image') show(near ? await mediaUrl(file) : ((await thumbnailUrl(file, v)) ?? (await mediaUrl(file))));
			else if (kind === 'video') show(playing ? await mediaUrl(file) : await thumbnailUrl(file, v));
			else if (kind === 'audio') show(await mediaUrl(file));
			else if (kind === 'model') show(await (await import('#lib/modules/viewer3d/still.ts')).modelStill(file));
			else if (kind === 'note') {
				const content = await readText(file);
				if (!stale) text = content;
			}
		})().catch(() => {
			if (!stale) url = undefined;
		});
		return () => {
			stale = true;
		};
	});
</script>

{#if card.type === 'text'}
	{#if near}
		<div class="note"><MarkdownPreview text={card.text ?? ''} path={model.path} readOnly={model.file.readOnly} onwrite={(t) => model.apply(changeCard(model.board, card.id, { text: t }))} breaks showProperties={false} /></div>
	{:else}
		<div class="far">{(card.text ?? '').slice(0, 60)}</div>
	{/if}
{:else if card.type === 'link'}
	<div class="plain">
		<Link size={18} />
		<span title={card.url}>{card.url}</span>
	</div>
{:else if missing}
	<div class="plain missing"><span>"{basename(card.file ?? '')}" was not found</span></div>
{:else if kind === 'image' && url}
	<img src={url} alt={basename(path!)} draggable="false" />
{:else if kind === 'model' && url}
	<img src={url} alt="3D model {basename(path!)}" draggable="false" />
{:else if kind === 'video' && playing && url}
	<!-- svelte-ignore a11y_media_has_caption -->
	<video src={url} controls autoplay></video>
{:else if kind === 'video'}
	{#if url}<img src={url} alt={basename(path!)} draggable="false" />{/if}
	<button type="button" class="play" aria-label="Play {basename(path!)}" onclick={() => (playing = true)}><Play size={26} /></button>
{:else if kind === 'audio' && url}
	<div class="audio"><span>{basename(path!)}</span><audio src={url} controls></audio></div>
{:else if kind === 'note' && text !== undefined && near}
	<div class="note"><MarkdownPreview {text} {path} readOnly onwrite={() => {}} breaks showProperties={false} /></div>
{:else if path}
	<div class="plain"><FileIcon name={basename(path)} size={22} /><span>{basename(path)}</span></div>
{:else}
	<div class="plain"><span>{card.type}</span></div>
{/if}

<style>
	img,
	video {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.note {
		height: 100%;
	}
	.note :global(.markdown-preview) {
		background: transparent;
		overflow: hidden;
	}
	:global(.board-card.selected) .note :global(.markdown-preview) {
		overflow: auto;
	}
	.note :global(.markdown-body) {
		max-width: none;
		padding: 12px 16px;
		user-select: none;
	}
	.note :global(.markdown-body > div > :last-child) {
		margin-bottom: 0;
	}
	.far {
		height: 100%;
		padding: 12px 16px;
		overflow: hidden;
		font-size: 32px;
		line-height: 1.2;
	}
	.plain {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		height: 100%;
		padding: 0 14px;
		color: var(--cc-fg-muted);
		font-size: 14px;
	}
	.plain span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.missing {
		color: var(--cc-warning);
	}
	.play {
		position: absolute;
		inset: 0;
		width: 56px;
		height: 56px;
		margin: auto;
		display: grid;
		place-content: center;
		border: none;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.6);
		color: #fff;
		cursor: pointer;
	}
	.audio {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 6px;
		height: 100%;
		padding: 0 12px;
		font-size: 13px;
	}
	audio {
		width: 100%;
		height: 36px;
	}
</style>
