<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { mediaUrl } from './media';
	import { activeAt, assetOf, clipEnd, gainAt, sourceTime, trackOf, type Clip } from './timeline';
	import type { VideoModel } from './video-model.svelte';

	/**
	 * Plays the timeline: one element per clip, stacked by track, each kept
	 * at its clip's position in the source. Between frames only elements
	 * that drift are seeked, so playback stays smooth. Hidden tracks are
	 * left out, muted ones are silent. Volume above 100% is heard only in
	 * the export (players stop at 100%).
	 */
	let { model, visible }: { model: VideoModel; visible: boolean } = $props();

	const elements = new Map<string, HTMLMediaElement | HTMLImageElement>();
	let urls = $state<Record<string, string>>({});
	let broken = $state<Record<string, boolean>>({});

	// Streaming URLs for every file in the edit.
	$effect(() => {
		for (const asset of model.project.assets) {
			if (urls[asset.path]) continue;
			void mediaUrl(asset.path)
				.then((url) => (urls = { ...urls, [asset.path]: url }))
				.catch(() => (broken = { ...broken, [asset.path]: true }));
		}
	});

	const order = $derived(new Map(model.project.tracks.map((t, i) => [t.id, i])));
	const pictures = $derived(model.project.clips.filter((c) => trackOf(model.project, c)?.kind === 'video'));
	const sounds = $derived(model.project.clips.filter((c) => trackOf(model.project, c)?.kind === 'audio'));
	/** At the very end the last frame stays up rather than black. */
	const shown = $derived(Math.min(model.time, Math.max(0, model.length - 0.001)));
	const active = $derived(new Set(activeAt(model.project, shown).map((c) => c.id)));
	/** The top picture showing now, for the "cannot preview" note. */
	const top = $derived(activeAt(model.project, shown).find((c) => trackOf(model.project, c)?.kind === 'video'));
	const topBroken = $derived(top ? broken[assetOf(model.project, top)?.path ?? ''] : false);

	function register(node: HTMLMediaElement | HTMLImageElement, id: string) {
		elements.set(id, node);
		return { destroy: () => elements.delete(id) };
	}

	/** Puts every element where the playhead says; `hard` seeks even small drifts. */
	function sync(hard: boolean) {
		const project = model.project;
		const t = shown;
		for (const clip of project.clips) {
			const element = elements.get(clip.id);
			if (!element || element instanceof HTMLImageElement) continue;
			const track = trackOf(project, clip);
			const on = active.has(clip.id);
			const target = sourceTime(clip, Math.max(t, clip.start));
			if (!on) {
				if (!element.paused) element.pause();
				// Clips about to start are ready at their first frame.
				const soon = clip.start > t && clip.start - t < 1.5;
				if ((soon || hard) && Math.abs(element.currentTime - clip.in) > 0.05 && element.readyState > 0) element.currentTime = clip.in;
				continue;
			}
			if (element.playbackRate !== clip.speed) element.playbackRate = clip.speed;
			if (track?.kind === 'audio') {
				element.muted = false;
				element.volume = Math.min(1, Math.max(0, clip.volume * gainAt(clip.envelope, t - clip.start)));
			}
			const drift = Math.abs(element.currentTime - target);
			if (element.readyState > 0 && (hard ? drift > 0.02 : drift > 0.3)) element.currentTime = target;
			if (model.playing && element.paused) void element.play().catch(() => undefined);
			if (!model.playing && !element.paused) element.pause();
		}
	}

	let frame = 0;
	let clock: { at: number; time: number } | undefined;

	function tick(now: number) {
		if (!model.playing) return;
		clock ??= { at: now, time: model.time };
		const time = clock.time + (now - clock.at) / 1000;
		if (time >= model.length) {
			model.time = model.length;
			model.playing = false;
			clock = undefined;
			sync(true);
			return;
		}
		model.time = time;
		sync(false);
		frame = requestAnimationFrame(tick);
	}

	// Playing starts the clock; pausing or seeking puts every element in place.
	$effect(() => {
		if (model.playing && visible) {
			untrack(() => {
				if (model.time >= model.length - 0.01) model.time = 0;
			});
			clock = undefined;
			frame = requestAnimationFrame(tick);
			return () => cancelAnimationFrame(frame);
		}
		if (model.playing && !visible) model.playing = false;
		void model.time;
		void model.project;
		queueMicrotask(() => sync(true));
	});

	onDestroy(() => {
		cancelAnimationFrame(frame);
		for (const element of elements.values()) if (!(element instanceof HTMLImageElement)) element.pause();
	});

	const z = (clip: Clip) => (order.get(clip.trackId) ?? 0) * 1000 + Math.round(clip.start);
	const pathOf = (clip: Clip) => assetOf(model.project, clip)?.path ?? '';
	const kindOf = (clip: Clip) => assetOf(model.project, clip)?.kind;
</script>

<div class="viewport">
	<div class="stage" style:aspect-ratio="{model.project.width} / {model.project.height}" style:--ratio={model.project.width / model.project.height}>
		{#each pictures as clip (clip.id)}
			{@const url = urls[pathOf(clip)]}
			{#if url && kindOf(clip) === 'image'}
				<img class="layer" class:on={active.has(clip.id)} style:z-index={z(clip)} src={url} alt="" use:register={clip.id} />
			{:else if url}
				<video
					class="layer"
					class:on={active.has(clip.id)}
					style:z-index={z(clip)}
					src={url}
					muted
					preload="auto"
					playsinline
					use:register={clip.id}
					onloadedmetadata={() => sync(true)}
					onerror={() => (broken = { ...broken, [pathOf(clip)]: true })}
				></video>
			{/if}
		{/each}
		{#if topBroken}
			<p class="note">This file's format cannot be previewed here. It is still edited and exported with FFmpeg.</p>
		{:else if !model.project.clips.length && model.loaded}
			<p class="note">Drag videos, sounds or pictures from the Explorer or the Media panel onto the timeline.</p>
		{/if}
	</div>
	{#each sounds as clip (clip.id)}
		{@const url = urls[pathOf(clip)]}
		{#if url}
			<audio src={url} preload="auto" use:register={clip.id} onloadedmetadata={() => sync(true)}></audio>
		{/if}
	{/each}
</div>

<style>
	.viewport {
		container-type: size;
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		min-height: 0;
		overflow: hidden;
		background: var(--cc-bg-sunken);
	}

	.stage {
		position: relative;
		/* As large as fits, keeping the frame's shape. */
		width: min(100cqw, 100cqh * var(--ratio, 1.7778));
		max-width: 100cqw;
		max-height: 100cqh;
		background: #000;
		overflow: hidden;
	}

	.layer {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: contain;
		visibility: hidden;
	}

	.layer.on {
		visibility: visible;
	}

	.note {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		padding: var(--cc-space-3);
		color: #bbb;
		font-size: var(--cc-font-size-sm);
		text-align: center;
		z-index: 100000;
	}
</style>
