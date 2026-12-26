<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { findMedia, makePreviewCopies } from './actions';
	import { captionAt, captionText, captionTop, placeCaptions, styleOf } from './captions';
	import EffectFilters from './EffectFilters.svelte';
	import { cssFilter, DEFAULT_KEY, effectsOf, fadeAt, place, type Placement, type Transform } from './layout';
	import { keyedAt, transformAt } from './motion';
	import { colorAt, frameOf } from './key-color';
	import { mediaUrl } from './media';
	import SoundPlayer from './audio/SoundPlayer.svelte';
	import { textImage } from './text';
	import { assetOf, clipBase, clipEnd, clipLength, eqOf, gainAt, holds, isPicture, setEffects, shownAt, sourceTime, trackOf, type Clip } from './timeline';
	import Transformer from './Transformer.svelte';
	import { evenOut } from './web-export';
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
	let { model, visible, soundOnly = false }: { model: VideoModel; visible: boolean; /** Plays without showing a picture. */ soundOnly?: boolean } = $props();

	const app = getApp();
	const elements = new Map<string, HTMLMediaElement | HTMLImageElement>();
	let urls = $state<Record<string, string>>({});
	let broken = $state<Record<string, boolean>>({});
	let stage = $state<HTMLDivElement>();
	let stageWidth = $state(1);

	/** The file each URL was made for: the original or its preview copy. */
	const from = new Map<string, string>();

	// Streaming URLs for every file in the edit.
	$effect(() => {
		for (const asset of model.project.assets) {
			const source = model.copies[asset.path] ?? asset.path;
			if (untrack(() => from.get(asset.path)) === source || model.missing.includes(asset.id)) continue;
			from.set(asset.path, source);
			void mediaUrl(source)
				.then((url) => {
					urls = { ...urls, [asset.path]: url };
					broken = { ...broken, [asset.path]: false };
				})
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
	const held = $derived(holds(model.project));
	const activeList = $derived(shownAt(model.project, shown, held));
	const active = $derived(new Set(activeList.map((c) => c.id)));
	/** The top picture showing now, for the "cannot preview" note. */
	const top = $derived(activeList.find((c) => trackOf(model.project, c)?.kind === 'video' && !c.text));
	const topBroken = $derived(top ? broken[assetOf(model.project, top)?.path ?? ''] : false);

	const topMissing = $derived.by(() => {
		const asset = top && assetOf(model.project, top);
		return asset && model.missing.includes(asset.id) ? asset : undefined;
	});

	const textOf = (clip: Clip) => (clip.text ? textImage(clip.text) : undefined);
	const textSize = (clip: Clip) => textOf(clip);

	/** The clip's transform at the playhead, moving or not. */
	const lookOf = (clip: Clip) => transformAt(clip, Math.max(0, shown - clip.start), clipLength(clip), frame);

	/** Size known (from the file or the drawn text): placed by its transform; otherwise fitted. */
	function placement(clip: Clip): Placement | undefined {
		const asset = assetOf(model.project, clip);
		if (!clip.text && !(asset && asset.width > 0 && asset.height > 0)) return undefined;
		return place(frame, clipBase(model.project, clip, textSize), lookOf(clip));
	}

	const placedCaptions = $derived(model.project.captions?.off ? [] : placeCaptions(model.project));
	/** The caption showing now, drawn as the export draws it. */
	const caption = $derived.by(() => {
		const text = captionAt(placedCaptions, shown)?.caption.text;
		if (!text?.trim()) return undefined;
		const style = styleOf(model.project);
		const image = textImage(captionText(text, style, frame));
		return { ...image, left: (frame.width - image.width) / 2, top: captionTop(image.height, style.position, frame.height) };
	});

	const uid = $props.id();
	const pct = (n: number, of: number) => `${(n / of) * 100}%`;

	function layerStyle(clip: Clip): string {
		const t = lookOf(clip);
		const e = effectsOf(clip.effects);
		const opacity = t.opacity * fadeAt(e, shown - clip.start, clipLength(clip));
		const filter = cssFilter(e, pixel, `vfx-${uid}-${clip.id}`);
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
	/** All sound comes together here, on its way to the speakers and the live view. */
	let mix: GainNode | undefined;
	/** Per sound clip: bass, mids and treble filters, then the volume. */
	const gains = new Map<string, { gain: GainNode; source: MediaElementAudioSourceNode; even?: DynamicsCompressorNode; low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode }>();

	function register(node: HTMLMediaElement | HTMLImageElement, id: string) {
		elements.set(id, node);
		if (node instanceof HTMLAudioElement) {
			try {
				if (!audio || !mix) {
					audio = new AudioContext();
					mix = new GainNode(audio, { channelCount: 2, channelCountMode: 'explicit' });
					mix.connect(audio.destination);
					const sides = audio.createChannelSplitter(2);
					const [left, right] = [0, 1].map((side) => {
						const analyser = new AnalyserNode(audio!, { fftSize: 4096, smoothingTimeConstant: 0.6 });
						sides.connect(analyser, side);
						return analyser;
					});
					mix.connect(sides);
					model.monitor = { context: audio, left: left!, right: right! };
				}
				const gain = audio.createGain();
				// The same crossovers as the export (video.rs) and the drawn waves.
				const low = new BiquadFilterNode(audio, { type: 'lowshelf', frequency: 250, gain: 0 });
				const mid = new BiquadFilterNode(audio, { type: 'peaking', frequency: 1000, Q: 0.7, gain: 0 });
				const high = new BiquadFilterNode(audio, { type: 'highshelf', frequency: 4000, gain: 0 });
				const source = audio.createMediaElementSource(node);
				source.connect(low).connect(mid).connect(high).connect(gain).connect(mix);
				gains.set(id, { gain, source, low, mid, high });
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
			// A held clip plays on until its file ends.
			const target = Math.min(sourceTime(clip, Math.max(t, clip.start)), Math.max(clip.out, (assetOf(project, clip)?.duration || Infinity) - 0.05));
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
					if (!!clip.cleanup?.even !== !!nodes.even) {
						nodes.source.disconnect();
						nodes.even?.disconnect();
						nodes.even = clip.cleanup?.even ? evenOut(audio!) : undefined;
						if (nodes.even) nodes.source.connect(nodes.even).connect(nodes.low);
						else nodes.source.connect(nodes.low);
					}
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
		model.monitor = undefined;
		void audio?.close();
	});

	const ranks = $derived(new Map([...pictures].sort((a, b) => (order.get(a.trackId) ?? 0) - (order.get(b.trackId) ?? 0) || a.start - b.start).map((c, i) => [c.id, i])));
	const z = (clip: Clip) => ranks.get(clip.id) ?? 0;
	const pathOf = (clip: Clip) => assetOf(model.project, clip)?.path ?? '';
	const kindOf = (clip: Clip) => assetOf(model.project, clip)?.kind;

	// Selecting and handles

	/** The selected picture showing now, which gets handles. */
	const editing = $derived.by(() => {
		const id = model.selection.find((s) => active.has(s) && pictures.some((c) => c.id === s));
		const clip = id ? pictures.find((c) => c.id === id) : undefined;
		const p = clip ? placement(clip) : undefined;
		return clip && p ? { clip, placement: p, base: clipBase(model.project, clip, textSize), transform: keyedAt(clip, Math.max(0, shown - clip.start)) } : undefined;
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

	/** Makes the colour under a point of the frame transparent in the selected picture. */
	async function pickKey(x: number, y: number) {
		model.picking = false;
		const clip = model.project.clips.find((c) => model.selection.includes(c.id) && isPicture(model.project, c));
		const p = clip && placement(clip);
		const url = clip && urls[pathOf(clip)];
		if (!clip || !p || !url) return;
		const t = lookOf(clip);
		const a = (-t.rotation * Math.PI) / 180;
		const [dx, dy] = [x - p.cx, y - p.cy];
		const lx = (dx * Math.cos(a) - dy * Math.sin(a)) * (t.flipH ? -1 : 1);
		const ly = (dx * Math.sin(a) + dy * Math.cos(a)) * (t.flipV ? -1 : 1);
		try {
			const image = await frameOf(url, kindOf(clip) === 'image' ? 'image' : 'video', sourceTime(clip, shown));
			const color = colorAt(image, (p.cx + lx - p.left) / p.width, (p.cy + ly - p.top) / p.height);
			model.apply(setEffects(model.project, [clip.id], { key: { ...DEFAULT_KEY, ...clip.effects?.key, color } }), 'Make Colour Transparent');
		} catch (error) {
			app.reportError(error, 'Could not read the colour');
		}
	}

	let transformer = $state<ReturnType<typeof Transformer>>();

	/** A click on the picture selects the top one under the pointer and starts moving it. */
	function onpointerdown(event: PointerEvent) {
		if (event.button !== 0) return;
		const at = toFrame(event.clientX, event.clientY);
		if (model.picking) return void pickKey(at.x, at.y);
		const hit = activeList.find((c) => {
			if (trackOf(model.project, c)?.kind !== 'video') return false;
			const p = placement(c);
			return p ? hits(p, lookOf(c), at.x, at.y) : true;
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

{#if !soundOnly}
<div class="viewport">
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="stage"
		class:picking={model.picking}
		bind:this={stage}
		bind:clientWidth={stageWidth}
		style:aspect-ratio="{model.project.width} / {model.project.height}"
		style:--ratio={model.project.width / model.project.height}
		{onpointerdown}
	>
		<div class="frame">
			{#each pictures as clip (clip.id)}
				{#if clip.effects}
					{@const p = placement(clip)}
					<EffectFilters id="vfx-{uid}-{clip.id}" effects={effectsOf(clip.effects)} width={(p?.width ?? frame.width) * pixel} height={(p?.height ?? frame.height) * pixel} crop={lookOf(clip).crop} />
				{/if}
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
			{#if caption}
				<img
					class="layer on"
					style:z-index="99999"
					style:left={pct(caption.left, frame.width)}
					style:top={pct(caption.top, frame.height)}
					style:width={pct(caption.width, frame.width)}
					src={caption.url}
					alt=""
					draggable="false"
				/>
			{/if}
		</div>
		{#if editing && !model.picking}
			<Transformer bind:this={transformer} {model} clip={editing.clip} placement={editing.placement} base={editing.base} transform={editing.transform} {frame} {toFrame} />
		{/if}
		{#if topBroken}
			{@const asset = top && assetOf(model.project, top)}
			<p class="note">
				This file's format cannot be previewed here. It is still edited and exported with FFmpeg.
				{#if isTauri() && asset}<button type="button" onclick={() => void makePreviewCopies(app, model, [asset])}>Make a Preview Copy</button>{/if}
			</p>
		{:else if topMissing}
			<p class="note">{topMissing.name} is not where it was. <button type="button" onclick={() => void findMedia(app, model, topMissing)}>Find File</button></p>
		{:else if !model.project.clips.length && model.loaded}
			<p class="note">Drag videos, sounds or pictures from the Explorer or the Media panel onto the timeline.</p>
		{/if}
	</div>
</div>
{/if}
{#each sounds as clip (clip.id)}
	{@const url = urls[pathOf(clip)]}
	{#if url}
		<SoundPlayer {clip} path={pathOf(clip)} {url} {register} onready={() => sync(true)} onfail={(error) => app.reportError(error, 'Could not tune the sound')} />
	{/if}
{/each}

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
		/* The layers have high z-index values of their own; dialogs must stay above them. */
		isolation: isolate;
		position: relative;
		/* As large as fits, keeping the frame's shape. */
		width: min(100cqw, 100cqh * var(--ratio, 1.7778));
		max-width: 100cqw;
		max-height: 100cqh;
	}

	.stage.picking,
	.stage.picking :global(*) {
		cursor: crosshair !important;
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

	.note button {
		pointer-events: auto;
	}
</style>
