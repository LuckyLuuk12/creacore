<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { cssFilter, effectsOf, fadeAt, place, transformOf, type Placement, type Transform } from './layout';
	import { mediaUrl } from './media';
	import { textImage } from './text';
	import { activeAt, assetOf, clipBase, clipEnd, clipLength, eqOf, gainAt, sourceTime, trackOf, type Clip } from './timeline';
	import Transformer from './Transformer.svelte';
	import type { VideoModel } from './video-model.svelte';

	/**
	 * Plays the timeline: one element per clip, stacked by track, each kept
	 * at its clip's position in the source and placed in the frame by its
	 * transform. Between frames only elements that drift are seeked, so
	 * playback stays smooth. Sound runs through Web Audio so volumes above
	 * 100% are heard. Speeds players cannot play (above 16×) are shown by
	 * seeking frame by frame, without sound. Clicking a picture selects it;
	 * the selected picture gets handles to move, scale, turn and crop it.
	 */
	let { model, visible }: { model: VideoModel; visible: boolean } = $props();

	const elements = new Map<string, HTMLMediaElement | HTMLImageElement>();
	let urls = $state<Record<string, string>>({});
	let broken = $state<Record<string, boolean>>({});
	let stage = $state<HTMLDivElement>();
	let stageWidth = $state(1);

	// Streaming URLs for every file in the edit.
	$effect(() => {
		for (const asset of model.project.assets) {
			if (urls[asset.path]) continue;
			void mediaUrl(asset.path)
				.then((url) => (urls = { ...urls, [asset.path]: url }))
				.catch(() => (broken = { ...broken, [asset.path]: true }));
		}
	});

	const frame = $derived({ width: model.project.width, height: model.project.height });
	/** One frame pixel on screen. */
	const pixel = $derived(stageWidth / Math.max(1, model.project.width));
	const order = $derived(new Map(model.project.tracks.map((t, i) => [t.id, i])));
	const pictures = $derived(model.project.clips.filter((c) => trackOf(model.project, c)?.kind === 'video'));
	const sounds = $derived(model.project.clips.filter((c) => trackOf(model.project, c)?.kind === 'audio' && !c.text));
	/** At the very end the last frame stays up rather than black. */
	const shown = $derived(Math.min(model.time, Math.max(0, model.length - 0.001)));
	const activeList = $derived(activeAt(model.project, shown));
	const active = $derived(new Set(activeList.map((c) => c.id)));
	/** The top picture showing now, for the "cannot preview" note. */
	const top = $derived(activeList.find((c) => trackOf(model.project, c)?.kind === 'video' && !c.text));
	const topBroken = $derived(top ? broken[assetOf(model.project, top)?.path ?? ''] : false);

	const textOf = (clip: Clip) => (clip.text ? textImage(clip.text) : undefined);
	const textSize = (clip: Clip) => textOf(clip);

	/** Size known (from the file or the drawn text): placed by its transform; otherwise fitted. */
	function placement(clip: Clip): Placement | undefined {
		const asset = assetOf(model.project, clip);
		if (!clip.text && !(asset && asset.width > 0 && asset.height > 0)) return undefined;
		return place(frame, clipBase(model.project, clip, textSize), transformOf(clip.transform));
	}

	const pct = (n: number, of: number) => `${(n / of) * 100}%`;

	function layerStyle(clip: Clip): string {
		const t = transformOf(clip.transform);
		const e = effectsOf(clip.effects);
		const opacity = t.opacity * fadeAt(e, shown - clip.start, clipLength(clip));
		const filter = cssFilter(e, pixel);
		const p = placement(clip);
		const base = `opacity:${opacity};${filter ? `filter:${filter};` : ''}`;
		if (!p) return `${base}inset:0;width:100%;height:100%;object-fit:contain;`;
		const { left, top, right, bottom } = t.crop;
		const ox = (left + (1 - left - right) / 2) * 100;
		const oy = (top + (1 - top - bottom) / 2) * 100;
		const flip = t.flipH || t.flipV ? ` scale(${t.flipH ? -1 : 1},${t.flipV ? -1 : 1})` : '';
		return (
			base +
			`left:${pct(p.left, frame.width)};top:${pct(p.top, frame.height)};width:${pct(p.width, frame.width)};height:${pct(p.height, frame.height)};` +
			`clip-path:inset(${top * 100}% ${right * 100}% ${bottom * 100}% ${left * 100}%);` +
			`transform-origin:${ox}% ${oy}%;transform:rotate(${t.rotation}deg)${flip};`
		);
	}

	// Sound through Web Audio, so it can be louder than the players allow.
	let audio: AudioContext | undefined;
	/** Per sound clip: bass, mids and treble filters, then the volume. */
	const gains = new Map<string, { gain: GainNode; low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode }>();

	function register(node: HTMLMediaElement | HTMLImageElement, id: string) {
		elements.set(id, node);
		if (node instanceof HTMLAudioElement) {
			try {
				audio ??= new AudioContext();
				const gain = audio.createGain();
				// The same crossovers as the export (video.rs) and the drawn waves.
				const low = new BiquadFilterNode(audio, { type: 'lowshelf', frequency: 250, gain: 0 });
				const mid = new BiquadFilterNode(audio, { type: 'peaking', frequency: 1000, Q: 0.7, gain: 0 });
				const high = new BiquadFilterNode(audio, { type: 'highshelf', frequency: 4000, gain: 0 });
				audio.createMediaElementSource(node).connect(low).connect(mid).connect(high).connect(gain).connect(audio.destination);
				gains.set(id, { gain, low, mid, high });
			} catch {
				// Without Web Audio the player's own volume (up to 100%) is used.
			}
		}
		return {
			destroy: () => {
				elements.delete(id);
				gains.get(id)?.gain.disconnect();
				gains.delete(id);
			}
		};
	}

	/** Players handle 1/16× to 16×; other speeds are shown by seeking. */
	const playable = (speed: number) => speed >= 0.0625 && speed <= 16;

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
			if (track?.kind === 'audio') {
				const level = Math.max(0, clip.volume * gainAt(clip.envelope, t - clip.start));
				const nodes = gains.get(clip.id);
				element.muted = false;
				if (nodes) {
					element.volume = 1;
					nodes.gain.gain.value = level;
					const eq = eqOf(clip);
					nodes.low.gain.value = eq.low;
					nodes.mid.gain.value = eq.mid;
					nodes.high.gain.value = eq.high;
				} else element.volume = Math.min(1, level);
			}
			if (!playable(clip.speed)) {
				// Too fast (or slow) to play: show the right frame, without sound.
				if (!element.paused) element.pause();
				if (element.readyState > 0 && !element.seeking && Math.abs(element.currentTime - target) > 0.5 / model.project.fps) element.currentTime = target;
				continue;
			}
			if (element.playbackRate !== clip.speed) element.playbackRate = clip.speed;
			const drift = Math.abs(element.currentTime - target);
			if (element.readyState > 0 && (hard ? drift > 0.02 : drift > 0.3 * Math.max(1, clip.speed / 4))) element.currentTime = target;
			if (model.playing && element.paused) {
				if (audio?.state === 'suspended') void audio.resume();
				void element.play().catch(() => undefined);
			}
			if (!model.playing && !element.paused) element.pause();
		}
	}

	let raf = 0;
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
		raf = requestAnimationFrame(tick);
	}

	// Playing starts the clock; pausing or seeking puts every element in place.
	$effect(() => {
		if (model.playing && visible) {
			untrack(() => {
				if (model.time >= model.length - 0.01) model.time = 0;
			});
			clock = undefined;
			raf = requestAnimationFrame(tick);
			return () => cancelAnimationFrame(raf);
		}
		if (model.playing && !visible) model.playing = false;
		void model.time;
		void model.project;
		queueMicrotask(() => sync(true));
	});

	onDestroy(() => {
		cancelAnimationFrame(raf);
		for (const element of elements.values()) if (!(element instanceof HTMLImageElement)) element.pause();
		void audio?.close();
	});

	const z = (clip: Clip) => (order.get(clip.trackId) ?? 0) * 1000 + Math.round(clip.start);
	const pathOf = (clip: Clip) => assetOf(model.project, clip)?.path ?? '';
	const kindOf = (clip: Clip) => assetOf(model.project, clip)?.kind;

	// Selecting and handles

	/** The selected picture showing now, which gets handles. */
	const editing = $derived.by(() => {
		const id = model.selection.find((s) => active.has(s) && pictures.some((c) => c.id === s));
		const clip = id ? pictures.find((c) => c.id === id) : undefined;
		const p = clip ? placement(clip) : undefined;
		return clip && p ? { clip, placement: p, base: clipBase(model.project, clip, textSize), transform: transformOf(clip.transform) } : undefined;
	});

	/** Whether frame point (`x`, `y`) is on the visible part of a placed picture. */
	function hits(p: Placement, t: Transform, x: number, y: number): boolean {
		const a = (-t.rotation * Math.PI) / 180;
		const dx = x - p.cx;
		const dy = y - p.cy;
		const lx = dx * Math.cos(a) - dy * Math.sin(a);
		const ly = dx * Math.sin(a) + dy * Math.cos(a);
		return Math.abs(lx) <= p.cropWidth / 2 && Math.abs(ly) <= p.cropHeight / 2;
	}

	export function toFrame(clientX: number, clientY: number) {
		const box = stage!.getBoundingClientRect();
		return { x: ((clientX - box.left) / box.width) * frame.width, y: ((clientY - box.top) / box.height) * frame.height };
	}

	let transformer = $state<ReturnType<typeof Transformer>>();

	/** A click on the picture selects the top one under the pointer and starts moving it. */
	function onpointerdown(event: PointerEvent) {
		if (event.button !== 0) return;
		const at = toFrame(event.clientX, event.clientY);
		const hit = activeList.find((c) => {
			if (trackOf(model.project, c)?.kind !== 'video') return false;
			const p = placement(c);
			return p ? hits(p, transformOf(c.transform), at.x, at.y) : true;
		});
		model.focusTimeline?.();
		if (!hit) {
			model.selection = [];
			return;
		}
		if (!model.selection.includes(hit.id)) model.selection = [hit.id];
		model.playing = false;
		// Handles appear next frame; the move starts now.
		queueMicrotask(() => transformer?.startMove(event));
	}
</script>

<div class="viewport">
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="stage"
		bind:this={stage}
		bind:clientWidth={stageWidth}
		style:aspect-ratio="{model.project.width} / {model.project.height}"
		style:--ratio={model.project.width / model.project.height}
		{onpointerdown}
	>
		<div class="frame">
			{#each pictures as clip (clip.id)}
				{@const text = textOf(clip)}
				{@const url = urls[pathOf(clip)]}
				{#if text}
					<img class="layer" class:on={active.has(clip.id)} style={layerStyle(clip)} style:z-index={z(clip)} src={text.url} alt="" draggable="false" />
				{:else if url && kindOf(clip) === 'image'}
					<img class="layer" class:on={active.has(clip.id)} style={layerStyle(clip)} style:z-index={z(clip)} src={url} alt="" draggable="false" use:register={clip.id} />
				{:else if url}
					<video
						class="layer"
						class:on={active.has(clip.id)}
						style={layerStyle(clip)}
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
		</div>
		{#if editing}
			<Transformer bind:this={transformer} {model} clip={editing.clip} placement={editing.placement} base={editing.base} transform={editing.transform} {frame} {toFrame} />
		{/if}
		{#if topBroken}
			<p class="note">This file's format cannot be previewed here. It is still edited and exported with FFmpeg.</p>
		{:else if !model.project.clips.length && model.loaded}
			<p class="note">Drag videos, sounds or pictures from the Explorer or the Media panel onto the timeline.</p>
		{/if}
	</div>
	{#each sounds as clip (clip.id)}
		{@const url = urls[pathOf(clip)]}
		{#if url}
			<audio crossorigin="anonymous" src={url} preload="auto" use:register={clip.id} onloadedmetadata={() => sync(true)}></audio>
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
	}

	/* Pictures are cut at the frame's edge; handles may reach past it. */
	.frame {
		position: absolute;
		inset: 0;
		overflow: hidden;
		background: #000;
	}

	.layer {
		position: absolute;
		max-width: none;
		object-fit: fill;
		visibility: hidden;
		pointer-events: none;
		user-select: none;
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
		pointer-events: none;
	}
</style>
