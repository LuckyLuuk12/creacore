<script lang="ts">
	import { mediaUrl } from '#lib/app/media-url.ts';
	import { thumbnailUrl, type ThumbnailKind } from '#lib/app/thumbnails.ts';
	import { extname } from '#lib/core/paths/paths.ts';

	/**
	 * Larger preview of a picture or video next to the hovered explorer row.
	 * Videos the webview plays run muted in a loop over their thumbnail.
	 */
	export interface Hovered {
		path: string;
		kind: ThumbnailKind;
		label: string;
		size?: number;
		version?: number;
		/** Row box on screen. */
		rect: DOMRect;
	}

	let { hovered }: { hovered: Hovered } = $props();

	const PLAYABLE = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv']);
	const WIDTH = 272;

	let thumb = $state<string>();
	let video = $state<string>();
	let dims = $state<string>();
	let failed = $state(false);

	$effect(() => {
		const { path, kind, version } = hovered;
		let current = true;
		thumb = video = dims = undefined;
		failed = false;
		void thumbnailUrl(path, version).then((u) => {
			if (!current) return;
			thumb = u;
			if (!u && kind === 'image') failed = true;
		});
		if (kind === 'video' && PLAYABLE.has(extname(path))) {
			void mediaUrl(path)
				.then((u) => current && (video = u))
				.catch(() => undefined);
		} else if (kind === 'image') {
			// The real size, read from the file without drawing it.
			void mediaUrl(path)
				.then((u) => {
					const img = new Image();
					img.onload = () => current && img.naturalWidth && (dims = `${img.naturalWidth} × ${img.naturalHeight}`);
					img.src = u;
				})
				.catch(() => undefined);
		}
		return () => {
			current = false;
		};
	});

	function bytes(n: number): string {
		const units = ['B', 'KB', 'MB', 'GB'];
		let value = n;
		let unit = 0;
		while (value >= 1024 && unit < units.length - 1) {
			value /= 1024;
			unit++;
		}
		return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
	}

	// Beside the row, on whichever side has room, kept on screen.
	const position = $derived.by(() => {
		const r = hovered.rect;
		const right = r.right + 8 + WIDTH <= window.innerWidth;
		const left = right ? r.right + 8 : Math.max(8, r.left - 8 - WIDTH);
		const top = Math.min(Math.max(8, r.top - 40), window.innerHeight - 320);
		return { left, top };
	});
</script>

<div class="hover-preview" style:left="{position.left}px" style:top="{position.top}px" style:width="{WIDTH}px" role="tooltip">
	<div class="stage">
		{#if video}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video src={video} poster={thumb} muted autoplay loop playsinline onloadedmetadata={(e) => (dims = `${e.currentTarget.videoWidth} × ${e.currentTarget.videoHeight}`)}></video>
		{:else if thumb}
			<img src={thumb} alt="" />
		{:else if failed}
			<span class="none">No preview</span>
		{:else}
			<span class="none">Loading…</span>
		{/if}
	</div>
	<div class="caption">
		<span class="label">{hovered.label}</span>
		<span class="meta">{[dims, hovered.size !== undefined ? bytes(hovered.size) : undefined].filter(Boolean).join(' · ')}</span>
	</div>
</div>

<style>
	.hover-preview {
		position: fixed;
		z-index: 1000;
		pointer-events: none;
		padding: 6px;
		border-radius: var(--cc-radius-md);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		background: var(--cc-bg-elevated, var(--cc-bg-editor));
		box-shadow: 0 8px 28px rgb(0 0 0 / 35%);
		animation: appear 0.12s ease-out;
	}

	@keyframes appear {
		from {
			opacity: 0;
			transform: translateY(2px);
		}
	}

	.stage {
		display: grid;
		place-items: center;
		min-height: 80px;
		max-height: 260px;
		border-radius: var(--cc-radius-sm);
		overflow: hidden;
		/* Checkerboard behind transparent pictures. */
		background: repeating-conic-gradient(color-mix(in srgb, var(--cc-fg) 8%, transparent) 0 25%, transparent 0 50%) 0 0 / 14px 14px;
	}

	img,
	video {
		display: block;
		max-width: 100%;
		max-height: 260px;
		object-fit: contain;
	}

	/* Small pictures and icons grow to a readable size. */
	img {
		min-height: 120px;
	}

	.none {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}

	.caption {
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 5px 2px 0;
		font-size: var(--cc-font-size-xs);
		min-width: 0;
	}

	.label {
		color: var(--cc-fg);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.meta {
		color: var(--cc-fg-muted);
	}
</style>
