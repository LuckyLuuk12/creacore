<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Music from '@lucide/svelte/icons/music';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFile } from '#lib/app/editor-resolver.ts';
	import { mediaUrl } from '#lib/app/media-url.ts';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import { listDir } from '#lib/app/native-project.ts';
	import { basename, dirname } from '#lib/core/paths/paths.ts';
	import { onBack, BackPriority } from '#lib/core/platform/back.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { mediaKind } from './media';

	/**
	 * Views a picture, video or audio file: the phone's default for these in
	 * simple mode, and an "Open With" choice everywhere. Pictures zoom with a
	 * pinch, double tap or the wheel; swipe or the arrow keys go to the
	 * previous or next file in the folder. Other files show as a card with an
	 * Open button, so swiping goes on through the whole folder. The arrows
	 * fade out after a moment without touching.
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const document = $derived(editor.document);
	const path = $derived(document.resource ?? '');
	const kind = $derived(mediaKind(path));

	let url = $state<string | undefined>(undefined);
	let error = $state<string | undefined>(undefined);
	let siblings = $state<string[]>([]);

	$effect(() => {
		const current = path;
		url = undefined;
		error = undefined;
		reset();
		if (!kind) return;
		mediaUrl(current).then(
			(u) => current === path && (url = u),
			(e: unknown) => current === path && (error = String((e as { message?: string })?.message ?? e))
		);
	});

	// The other files of the folder, for previous and next.
	$effect(() => {
		const folder = dirname(path);
		if (!folder) return;
		listDir(folder).then(
			(entries) => {
				siblings = entries
					.filter((e) => !e.isDir)
					.map((e) => e.path)
					.sort((a, b) => basename(a).localeCompare(basename(b), undefined, { numeric: true, sensitivity: 'base' }));
			},
			() => (siblings = [])
		);
	});

	const index = $derived(siblings.indexOf(path));
	const previous = $derived(index > 0 ? siblings[index - 1] : undefined);
	const next = $derived(index >= 0 && index < siblings.length - 1 ? siblings[index + 1] : undefined);

	function go(target: string | undefined) {
		wake();
		if (!target) return;
		document.resource = target;
		document.title = basename(target);
	}

	/** A file the viewer does not show: opened in its own editor, over this one. */
	const openOther = () => void openFile(app, path);

	// ---- the arrows fade after a moment without touching ------------------------
	let awake = $state(true);
	let sleepTimer: ReturnType<typeof setTimeout> | undefined;
	function wake() {
		awake = true;
		clearTimeout(sleepTimer);
		sleepTimer = setTimeout(() => (awake = false), 2500);
	}
	$effect(() => {
		wake();
		return () => clearTimeout(sleepTimer);
	});

	// ---- zoom and pan (pictures) ---------------------------------------------
	let scale = $state(1);
	let x = $state(0);
	let y = $state(0);
	const pointers = new Map<number, { x: number; y: number }>();
	let pinch: { distance: number; scale: number } | undefined;
	let swipe: { x: number; y: number } | undefined;
	let lastTap = 0;

	function reset() {
		scale = 1;
		x = 0;
		y = 0;
	}

	const distance = () => {
		const [a, b] = [...pointers.values()];
		return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
	};

	function zoomTo(next: number) {
		scale = Math.min(8, Math.max(1, next));
		if (scale === 1) reset();
	}

	/** Touches on the player's own controls are not swipes. */
	function onControls(e: PointerEvent): boolean {
		const target = e.target as HTMLElement;
		if (target instanceof HTMLAudioElement || target.closest('button, a')) return true;
		if (target instanceof HTMLVideoElement) return e.clientY > target.getBoundingClientRect().bottom - 72;
		return false;
	}

	function down(e: PointerEvent) {
		wake();
		if (kind !== 'image') {
			swipe = onControls(e) ? undefined : { x: e.clientX, y: e.clientY };
			return;
		}
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pointers.size === 2) {
			pinch = { distance: distance(), scale };
			swipe = undefined;
		} else if (pointers.size === 1) {
			swipe = scale === 1 ? { x: e.clientX, y: e.clientY } : undefined;
			const now = performance.now();
			if (now - lastTap < 300) {
				zoomTo(scale > 1 ? 1 : 2.5);
				lastTap = 0;
			} else lastTap = now;
		}
	}

	function move(e: PointerEvent) {
		if (e.pointerType === 'mouse') wake();
		const last = pointers.get(e.pointerId);
		if (!last) return;
		const point = { x: e.clientX, y: e.clientY };
		pointers.set(e.pointerId, point);
		if (pinch && pointers.size === 2) {
			const d = distance();
			if (pinch.distance > 0) zoomTo((pinch.scale * d) / pinch.distance);
		} else if (pointers.size === 1 && scale > 1) {
			x += point.x - last.x;
			y += point.y - last.y;
		}
	}

	function up(e: PointerEvent) {
		pointers.delete(e.pointerId);
		if (kind !== 'image') {
			if (swipe) {
				const dx = e.clientX - swipe.x;
				const dy = e.clientY - swipe.y;
				if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? next : previous);
			}
			swipe = undefined;
			return;
		}
		if (pointers.size < 2) pinch = undefined;
		if (swipe && pointers.size === 0) {
			const dx = e.clientX - swipe.x;
			const dy = e.clientY - swipe.y;
			if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? next : previous);
			swipe = undefined;
		}
	}

	function wheel(e: WheelEvent) {
		if (kind !== 'image') return;
		e.preventDefault();
		zoomTo(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
	}

	function key(e: KeyboardEvent) {
		if (!editor.visible || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
		wake();
		if (e.key === 'ArrowLeft') go(previous);
		else if (e.key === 'ArrowRight') go(next);
		else return;
		e.preventDefault();
	}

	// Back first leaves the zoom.
	$effect(() => onBack(() => (editor.visible && scale > 1 ? (reset(), true) : false), BackPriority.view + 1));
</script>

<svelte:window onkeydown={key} />

<div class="viewer">
	<div
		class="stage"
		class:zoomed={scale > 1}
		role="img"
		aria-label={basename(path)}
		onpointerdown={down}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={up}
		onwheel={wheel}
	>
		{#if !kind}
			<div class="other">
				<FileIcon name={path} size={64} />
				<span class="name">{basename(path)}</span>
				<button type="button" class="open" onclick={openOther}>Open</button>
			</div>
		{:else if error}
			<p class="message">Could not open "{basename(path)}": {error}</p>
		{:else if !url}
			<p class="message">Loading…</p>
		{:else if kind === 'image'}
			<img src={url} alt={basename(path)} draggable="false" style:transform="translate({x}px, {y}px) scale({scale})" />
		{:else if kind === 'video'}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video src={url} controls playsinline></video>
		{:else if kind === 'audio'}
			<div class="audio">
				<span class="disc"><Music size={56} aria-hidden="true" /></span>
				<span class="name">{basename(path)}</span>
			</div>
			<!-- At the bottom, clear of the arrows. -->
			<audio class="player" src={url} controls></audio>
		{/if}
	</div>

	{#if siblings.length > 1}
		<div class="chrome" class:asleep={!awake}>
			<button type="button" class="nav prev" aria-label="Previous" title="Previous (Left arrow)" disabled={!previous} onclick={() => go(previous)}><ChevronLeft size={22} /></button>
			<button type="button" class="nav next" aria-label="Next" title="Next (Right arrow)" disabled={!next} onclick={() => go(next)}><ChevronRight size={22} /></button>
			<span class="count">{index + 1} / {siblings.length}</span>
		</div>
	{/if}
</div>

<style>
	.viewer {
		position: relative;
		height: 100%;
		overflow: hidden;
		background: var(--cc-bg-sunken, #111);
	}
	.stage {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		height: 100%;
		touch-action: none;
		user-select: none;
	}
	.stage.zoomed {
		cursor: grab;
	}
	img,
	video {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}
	img {
		transform-origin: center;
		-webkit-user-drag: none;
	}
	video {
		width: 100%;
		height: 100%;
	}
	.audio {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--cc-space-3, 12px);
		width: min(480px, 90%);
	}
	.disc {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 120px;
		height: 120px;
		border-radius: 50%;
		background: rgb(255 255 255 / 0.08);
		color: var(--cc-accent);
	}
	.player {
		position: absolute;
		left: 16px;
		right: 16px;
		bottom: 16px;
		width: calc(100% - 32px);
	}
	.other {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--cc-space-3, 12px);
		width: min(480px, 90%);
	}
	.open {
		height: 44px;
		padding: 0 28px;
		border: none;
		border-radius: 22px;
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent, #fff);
		font-size: var(--cc-font-size-md);
		font-weight: 600;
		cursor: pointer;
	}
	.chrome {
		transition: opacity 300ms ease;
	}
	.chrome.asleep {
		opacity: 0;
		pointer-events: none;
	}
	.name {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		/* The viewer is dark in every theme. */
		color: rgb(255 255 255 / 0.85);
	}
	.message {
		color: var(--cc-fg-muted);
		padding: var(--cc-space-3, 12px);
		text-align: center;
	}
	.nav {
		position: absolute;
		top: 50%;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 40px;
		margin-top: -20px;
		border: none;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.45);
		color: #fff;
		cursor: pointer;
		opacity: 0.75;
	}
	.nav:hover:not(:disabled) {
		opacity: 1;
	}
	.nav:disabled {
		opacity: 0.2;
		cursor: default;
	}
	.prev {
		left: 8px;
	}
	.next {
		right: 8px;
	}
	.count {
		position: absolute;
		top: 8px;
		left: 50%;
		transform: translateX(-50%);
		padding: 2px 8px;
		border-radius: 10px;
		background: rgb(0 0 0 / 0.45);
		color: #fff;
		font-size: var(--cc-font-size-sm);
		pointer-events: none;
	}
</style>
