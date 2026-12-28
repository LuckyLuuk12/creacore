<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { LOOKS, NO_TONE, type ColorKey, type Look, type Tone } from '#lib/core/color/tone.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { speedSelection, unlinkSelection, volumeSelection } from '../actions';
	import { DEFAULT_KEY, effectsOf, framed, MAX_SCALE, NO_EFFECTS, transformOf, withCenter, withCrop, withScale, type Crop, type Effects, type Transform } from '../layout';
	import { ANIMATIONS, EASES, KEY_GAP, keyedAt, type AnimationKind, type Ease } from '../motion';
	import { backdropColor, frameOf } from '../key-color';
	import { mediaUrl } from '../media';
	import { FONTS, textImage, type TextStyle } from '../text';
	import {
		BANDS,
		EQ_MAX,
		EQ_MIN,
		eqOf,
		setEq,
		addKey,
		holds,
		removeKeys,
		setAnimation,
		setCleanup,
		assetOf,
		clipBase,
		clipLength,
		clipName,
		formatTime,
		sourceTime,
		gainToLevel,
		isPicture,
		levelToGain,
		levelToSpeed,
		MAX_GAIN,
		MAX_SPEED,
		MIN_SPEED,
		setEffects,
		setEnvelope,
		setText,
		setTransform,
		SPEEDS,
		speedToLevel,
		trackOf,
		withLinked,
		type Clip,
		type Project
	} from '../timeline';
	import { VideoModel } from '../video-model.svelte';
	import Select from '#lib/components/ui/Select.svelte';

	/**
	 * Settings of the selected clip (speed, volume, volume points; for
	 * pictures their place in the frame, crop, effects and text), or of the
	 * whole edit when nothing is selected (frame size and rate).
	 */
	let {}: PanelProps = $props();
	const app = getApp();

	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof VideoModel ? m : undefined;
	});

	const clips = $derived(model ? model.project.clips.filter((c) => withLinked(model.project, model.selection).has(c.id)) : []);
	const clip = $derived(clips[0]);
	const sounds = $derived(model ? clips.filter((c) => trackOf(model.project, c)?.kind === 'audio') : []);
	const pictures = $derived(model ? clips.filter((c) => isPicture(model.project, c)) : []);
	const picture = $derived(pictures[0]);
	const fps = $derived(model?.project.fps ?? 30);
	const frame = $derived({ width: model?.project.width ?? 1920, height: model?.project.height ?? 1080 });
	/** Seconds of the playhead into the picture. */
	const inClip = $derived(picture && model ? Math.min(clipLength(picture), Math.max(0, model.time - picture.start)) : 0);
	const t = $derived(picture ? keyedAt(picture, inClip) : transformOf(undefined));
	const keys = $derived(picture?.keys ?? []);
	/** The keyframe the playhead is on, and the one the movement goes on from. */
	const onKey = $derived(keys.find((k) => Math.abs(k.t - inClip) < KEY_GAP));
	const fromKey = $derived(onKey ?? keys.findLast((k) => k.t < inClip));
	const cleanup = $derived(sounds[0]?.cleanup);
	const fx = $derived(effectsOf(picture?.effects));
	const text = $derived(picture?.text);
	const speedable = $derived(!!clip && !clip.text && assetOf(model!.project, clip)?.kind !== 'image');

	const PRESETS = [
		{ label: '4K (3840×2160)', w: 3840, h: 2160 },
		{ label: '1080p (1920×1080)', w: 1920, h: 1080 },
		{ label: '720p (1280×720)', w: 1280, h: 720 },
		{ label: 'Vertical (1080×1920)', w: 1080, h: 1920 },
		{ label: 'Square (1080×1080)', w: 1080, h: 1080 }
	];
	const VOLUMES = [
		{ label: 'Mute', v: 0 },
		{ label: '50%', v: 0.5 },
		{ label: '100%', v: 1 },
		{ label: '200%', v: 2 },
		{ label: '500%', v: 5 },
		{ label: '1000%', v: 10 },
		{ label: '5000%', v: 50 }
	];

	function setProject(changes: { width?: number; height?: number; fps?: number }) {
		if (!model) return;
		const width = Math.round(Math.min(7680, Math.max(16, changes.width ?? model.project.width)) / 2) * 2;
		const height = Math.round(Math.min(4320, Math.max(16, changes.height ?? model.project.height)) / 2) * 2;
		const rate = Math.min(120, Math.max(1, changes.fps ?? model.project.fps));
		model.apply({ ...model.project, width, height, fps: rate }, 'Change Frame Settings');
	}

	function clearPoints() {
		if (!model) return;
		let project = model.project;
		for (const c of sounds) project = setEnvelope(project, c.id, []);
		model.apply(project, 'Clear Volume Points');
	}

	/** Shows a change while a slider moves; `done` makes it one undo step. */
	function live(next: Project, label: string, done: boolean) {
		if (!model) return;
		model.preview(next);
		if (done) model.commit(label);
	}

	const textSize = (c: Clip) => (c.text ? textImage(c.text) : undefined);
	const ids = () => pictures.map((c) => c.id);

	/** Changes the selected pictures' transforms; `change` gets each one's transform and size at scale 1. */
	function transform(label: string, done: boolean, change: (t: Transform, base: { width: number; height: number }) => Transform) {
		if (!model) return;
		const project = model.project;
		live(
			setTransform(project, ids(), (current, c) => change(current, clipBase(project, c, textSize)), model.time),
			label,
			done
		);
	}

	function effects(label: string, done: boolean, changes: Partial<Effects>) {
		if (model) live(setEffects(model.project, ids(), changes), label, done);
	}

	/** What a ready-made look sets; everything else stays. */
	const PLAIN = { brightness: 1, contrast: 1, saturation: 1, vignette: 0, ...NO_TONE };
	const isLook = (look: Look) => (Object.keys(PLAIN) as (keyof typeof PLAIN)[]).every((k) => fx[k] === (look.values[k] ?? PLAIN[k]));
	const TONES: readonly { key: keyof Tone | 'sharpen' | 'vignette'; name: string; min: number; max: number; scale: number; unit: string; title: string }[] = [
		{ key: 'temperature', name: 'Warmth', min: -100, max: 100, scale: 100, unit: '', title: 'Towards blue or towards orange' },
		{ key: 'tint', name: 'Tint', min: -100, max: 100, scale: 100, unit: '', title: 'Towards pink or towards green' },
		{ key: 'hue', name: 'Hue', min: -180, max: 180, scale: 1, unit: '°', title: 'Turns all colours around the colour wheel' },
		{ key: 'sepia', name: 'Sepia', min: 0, max: 100, scale: 100, unit: '%', title: 'The brown of old photos' },
		{ key: 'fade', name: 'Faded', min: 0, max: 100, scale: 100, unit: '%', title: 'Greyer black and white, as an old print' },
		{ key: 'invert', name: 'Negative', min: 0, max: 100, scale: 100, unit: '%', title: 'Turns colours into their opposite' },
		{ key: 'sharpen', name: 'Sharpen', min: 0, max: 200, scale: 100, unit: '%', title: 'Crisper edges' },
		{ key: 'vignette', name: 'Vignette', min: 0, max: 100, scale: 100, unit: '%', title: 'Darker corners' }
	];

	const setKey = (changes: Partial<ColorKey>, done = true) => effects('Make Colour Transparent', done, { key: { ...DEFAULT_KEY, ...fx.key, ...changes } });
	/** Takes the colour that is most of the picture's edges. */
	async function findKey() {
		const asset = picture && model && assetOf(model.project, picture);
		if (!asset || !picture || !model) return;
		try {
			const url = await mediaUrl(model.copies[asset.path] ?? asset.path);
			setKey({ color: backdropColor(await frameOf(url, asset.kind === 'image' ? 'image' : 'video', sourceTime(picture, picture.start + inClip))) });
		} catch (error) {
			app.reportError(error, 'Could not read the colour');
		}
	}

	function style(changes: Partial<TextStyle>, done = true) {
		if (model) live(setText(model.project, ids(), changes), 'Edit Text', done);
	}

	function crop(side: keyof Crop, percent: number, done: boolean) {
		transform('Crop Picture', done, (current, base) => withCrop(frame, base, current, { ...current.crop, [side]: percent / 100 }));
	}

	function key(ease?: Ease) {
		if (model) model.apply(addKey(model.project, ids(), ease && fromKey && picture ? picture.start + fromKey.t : model.time, ease), ease ? 'Change Movement' : 'Add Keyframe');
	}

	/** Moves the playhead to the keyframe before or after it. */
	function toKey(step: 1 | -1) {
		const next = step > 0 ? keys.find((k) => k.t > inClip + KEY_GAP) : keys.findLast((k) => k.t < inClip - KEY_GAP);
		if (!model || !picture || !next) return;
		model.playing = false;
		model.time = picture.start + next.t;
	}

	function animate(side: 'enter' | 'leave', kind: string, seconds: number) {
		if (!model) return;
		const value = kind ? { kind: kind as AnimationKind, seconds: Math.min(60, Math.max(0.05, seconds || 0.5)) } : undefined;
		model.apply(setAnimation(model.project, ids(), side, value), side === 'enter' ? 'Change Coming In' : 'Change Going Out');
	}

	const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value);
	const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;
	/** Scale slider: 1% to 5000%, evenly in ratios. */
	const scaleToLevel = (s: number) => Math.log(Math.max(0.01, s) / 0.01) / Math.log(MAX_SCALE / 0.01);
	const levelToScale = (l: number) => 0.01 * Math.exp(l * Math.log(MAX_SCALE / 0.01));
</script>

{#if !model}
	<EmptyState title="Nothing open to edit">Select a clip in a video or sound edit to change it.</EmptyState>
{:else if clip}
	<div class="panel">
		<p class="title">{clipName(model.project, clip)}{clips.length > 1 ? ` and ${clips.length - 1} more` : ''}</p>
		<dl>
			<dt>Starts at</dt>
			<dd>{formatTime(clip.start, fps)}</dd>
			<dt>Length</dt>
			<dd>{formatTime(clipLength(clip), fps)}</dd>
			{#if speedable}
				<dt>From source</dt>
				<dd>{formatTime(clip.in, fps)} to {formatTime(clip.out, fps)}</dd>
			{/if}
			<dt>Track</dt>
			<dd>{trackOf(model.project, clip)?.name}</dd>
		</dl>

		{#if text && picture}
			<h3>Text</h3>
			<textarea class="wide-input" rows="3" value={text.content} oninput={(e) => style({ content: e.currentTarget.value }, false)} onchange={(e) => style({ content: e.currentTarget.value })}></textarea>
			<div class="row">
				<Select small grow title="Font" label="Font" value={text.font} options={(FONTS.includes(text.font) ? FONTS : [text.font, ...FONTS]).map((f) => ({ value: f, label: f, font: f }))} onchange={(font) => style({ font })} />
				<input class="number" type="number" min="4" max="2000" value={text.size} title="Size in frame pixels" onchange={(e) => style({ size: Math.max(4, num(e)) })} />
				<input type="color" list="cc-palette" value={text.color} title="Colour" oninput={(e) => style({ color: e.currentTarget.value }, false)} onchange={(e) => style({ color: e.currentTarget.value })} />
			</div>
			<div class="chips">
				<button type="button" class:active={text.bold} onclick={() => style({ bold: !text.bold })}><b>B</b></button>
				<button type="button" class:active={text.italic} onclick={() => style({ italic: !text.italic })}><i>I</i></button>
				{#each ['left', 'center', 'right'] as const as a (a)}
					<button type="button" class:active={text.align === a} onclick={() => style({ align: a })}>{a === 'left' ? 'Left' : a === 'center' ? 'Centre' : 'Right'}</button>
				{/each}
			</div>
			<div class="row">
				<span class="label">Outline</span>
				<input type="range" min="0" max="40" step="1" value={text.outline} oninput={(e) => style({ outline: num(e) }, false)} onchange={(e) => style({ outline: num(e) })} />
				<input type="color" list="cc-palette" value={text.outlineColor} oninput={(e) => style({ outlineColor: e.currentTarget.value }, false)} onchange={(e) => style({ outlineColor: e.currentTarget.value })} />
			</div>
			<div class="row">
				<span class="label">Shadow</span>
				<input type="range" min="0" max="80" step="1" value={text.shadow} oninput={(e) => style({ shadow: num(e) }, false)} onchange={(e) => style({ shadow: num(e) })} />
				<input type="color" list="cc-palette" value={text.shadowColor} oninput={(e) => style({ shadowColor: e.currentTarget.value }, false)} onchange={(e) => style({ shadowColor: e.currentTarget.value })} />
			</div>
			<div class="row">
				<label class="label check"><input type="checkbox" checked={text.background} onchange={(e) => style({ background: e.currentTarget.checked })} /> Box</label>
				<input type="range" min="0" max="100" step="1" disabled={!text.background} value={Math.round(text.backgroundOpacity * 100)} title="Box opacity" oninput={(e) => style({ backgroundOpacity: num(e) / 100 }, false)} onchange={(e) => style({ backgroundOpacity: num(e) / 100 })} />
				<input type="color" list="cc-palette" disabled={!text.background} value={text.backgroundColor} oninput={(e) => style({ backgroundColor: e.currentTarget.value }, false)} onchange={(e) => style({ backgroundColor: e.currentTarget.value })} />
			</div>
		{/if}

		{#if speedable}
			<h3>Speed</h3>
			<div class="row">
				<input type="range" min="0" max="1000" step="1" value={Math.round(speedToLevel(clip.speed) * 1000)} onchange={(e) => speedSelection(model!, levelToSpeed(num(e) / 1000))} />
				<input class="number" type="number" min={MIN_SPEED} max={MAX_SPEED} step="0.05" value={clip.speed} onchange={(e) => speedSelection(model!, num(e) || 1)} />
				<span>×</span>
			</div>
			<div class="chips">
				{#each SPEEDS as s (s)}
					<button type="button" class:active={clip.speed === s} onclick={() => speedSelection(model!, s)}>{s}×</button>
				{/each}
			</div>
			<p class="hint">
				{MIN_SPEED}× to {MAX_SPEED}×. Sound keeps its pitch.{#if clip.speed > 16 || clip.speed < 0.0625} The preview shows this speed frame by frame without sound; the export plays it properly.{/if}
			</p>
		{/if}

		{#if sounds[0]}
			{@const sound = sounds[0]}
			<h3>Volume</h3>
			<div class="row">
				<input type="range" min="0" max="1000" step="1" value={Math.round(gainToLevel(sound.volume) * 1000)} onchange={(e) => volumeSelection(model!, round(levelToGain(num(e) / 1000) * 100, 0) / 100)} />
				<input class="number" type="number" min="0" max={MAX_GAIN * 100} value={Math.round(sound.volume * 100)} onchange={(e) => volumeSelection(model!, num(e) / 100)} />
				<span>%</span>
			</div>
			<div class="chips">
				{#each VOLUMES as v (v.label)}
					<button type="button" class:active={sound.volume === v.v} onclick={() => volumeSelection(model!, v.v)}>{v.label}</button>
				{/each}
			</div>
			<p class="hint">
				Up to {MAX_GAIN * 100}%. Very loud settings distort, as they would anywhere. Double-click the yellow line on a sound clip to add a volume point, drag points to fade in or out, double-click a point to remove it.
				{#if sound.envelope.length}This clip has {sound.envelope.length} {sound.envelope.length === 1 ? 'point' : 'points'}.{/if}
			</p>
			{#if sounds.some((c) => c.envelope.length)}
				<button type="button" class="wide" onclick={clearPoints}>Clear Volume Points</button>
			{/if}

			<h3>Clean up</h3>
			{#if isTauri()}
				<label class="check"><input type="checkbox" checked={!!cleanup?.denoise} onchange={(e) => model!.apply(setCleanup(model!.project, sounds.map((c) => c.id), { denoise: e.currentTarget.checked }), 'Change Background Noise')} /> Less background noise (heard in the export)</label>
			{/if}
			<label class="check"><input type="checkbox" checked={!!cleanup?.even} onchange={(e) => model!.apply(setCleanup(model!.project, sounds.map((c) => c.id), { even: e.currentTarget.checked }), 'Change Loudness')} /> Even loudness, for speech</label>

			{@const eq = eqOf(sound)}
			<h3>Equalizer</h3>
			{#each BANDS as b (b.key)}
				<div class="row">
					<span class="label" style:color={b.color}>{b.label}</span>
					<input
						type="range"
						min={EQ_MIN}
						max={EQ_MAX}
						step="0.5"
						value={eq[b.key]}
						style:accent-color={b.color}
						oninput={(e) => live(setEq(model!.project, sounds.map((c) => c.id), { [b.key]: num(e) }), 'Change Equalizer', false)}
						onchange={(e) => live(setEq(model!.project, sounds.map((c) => c.id), { [b.key]: num(e) }), 'Change Equalizer', true)}
						ondblclick={() => live(setEq(model!.project, sounds.map((c) => c.id), { [b.key]: 0 }), 'Reset Equalizer Band', true)}
					/>
					<span class="value">{eq[b.key] > 0 ? '+' : ''}{eq[b.key]} dB</span>
				</div>
			{/each}
			<div class="chips">
				<button type="button" onclick={() => live(setEq(model!.project, sounds.map((c) => c.id), { low: 6 }), 'Boost Bass', true)}>Bass Boost</button>
				<button type="button" onclick={() => live(setEq(model!.project, sounds.map((c) => c.id), { low: -12, mid: 3, high: 2 }), 'Clear Voice', true)}>Clear Voice</button>
				<button type="button" onclick={() => live(setEq(model!.project, sounds.map((c) => c.id), { low: 0, mid: 0, high: 0 }), 'Reset Equalizer', true)}>Reset</button>
			</div>
			<p class="hint">Bass below 250 Hz, mids, treble above 4 kHz. The coloured B, M and T chips on a sound clip change the same: drag them up or down, double-click to reset. The waves on the clip show the result.</p>
		{/if}

		{#if picture}
			<h3>Position and size</h3>
			<div class="grid">
				<label>X <input class="number" type="number" step="1" value={round(t.x)} onchange={(e) => transform('Move Picture', true, (c) => ({ ...c, x: num(e) }))} /></label>
				<label>Y <input class="number" type="number" step="1" value={round(t.y)} onchange={(e) => transform('Move Picture', true, (c) => ({ ...c, y: num(e) }))} /></label>
			</div>
			<div class="row">
				<span class="label">Scale</span>
				<input
					type="range"
					min="0"
					max="1000"
					step="1"
					value={Math.round(scaleToLevel(t.scale) * 1000)}
					oninput={(e) => transform('Scale Picture', false, (c, base) => withScale(frame, base, c, levelToScale(num(e) / 1000)))}
					onchange={(e) => transform('Scale Picture', true, (c, base) => withScale(frame, base, c, levelToScale(num(e) / 1000)))}
				/>
				<input class="number" type="number" min="1" max={MAX_SCALE * 100} value={Math.round(t.scale * 100)} onchange={(e) => transform('Scale Picture', true, (c, base) => withScale(frame, base, c, num(e) / 100))} />
				<span>%</span>
			</div>
			<div class="row">
				<span class="label">Turn</span>
				<input
					type="range"
					min="-180"
					max="180"
					step="1"
					value={t.rotation}
					oninput={(e) => transform('Turn Picture', false, (c) => ({ ...c, rotation: num(e) }))}
					onchange={(e) => transform('Turn Picture', true, (c) => ({ ...c, rotation: num(e) }))}
				/>
				<input class="number" type="number" step="0.1" value={t.rotation} onchange={(e) => transform('Turn Picture', true, (c) => ({ ...c, rotation: num(e) }))} />
				<span>°</span>
			</div>
			<div class="row">
				<span class="label">Opacity</span>
				<input
					type="range"
					min="0"
					max="100"
					step="1"
					value={Math.round(t.opacity * 100)}
					oninput={(e) => transform('Change Opacity', false, (c) => ({ ...c, opacity: num(e) / 100 }))}
					onchange={(e) => transform('Change Opacity', true, (c) => ({ ...c, opacity: num(e) / 100 }))}
				/>
				<span class="value">{Math.round(t.opacity * 100)}%</span>
			</div>
			<div class="chips">
				<button type="button" title="Whole picture inside the frame" onclick={() => transform('Fit Picture', true, (c, base) => framed(frame, base, c, false))}>Fit</button>
				<button type="button" title="Frame covered, edges may be cut" onclick={() => transform('Fill Frame', true, (c, base) => framed(frame, base, c, true))}>Fill</button>
				<button type="button" onclick={() => transform('Centre Picture', true, (c, base) => withCenter(frame, base, c, frame.width / 2, frame.height / 2))}>Centre</button>
				<button type="button" class:active={t.flipH} onclick={() => transform('Flip Picture', true, (c) => ({ ...c, flipH: !c.flipH }))}>Flip ↔</button>
				<button type="button" class:active={t.flipV} onclick={() => transform('Flip Picture', true, (c) => ({ ...c, flipV: !c.flipV }))}>Flip ↕</button>
				<button type="button" onclick={() => transform('Reset Position', true, (c) => ({ ...c, x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false, opacity: 1 }))}>Reset</button>
			</div>

			<h3>Movement</h3>
			<div class="chips">
				<button type="button" onclick={() => key()} disabled={!!onKey} title="Keeps this place, size, turn and opacity at the playhead">Add Keyframe</button>
				<button type="button" onclick={() => toKey(-1)} disabled={!keys.some((k) => k.t < inClip - KEY_GAP)}>Previous</button>
				<button type="button" onclick={() => toKey(1)} disabled={!keys.some((k) => k.t > inClip + KEY_GAP)}>Next</button>
				{#if keys.length}
					<button type="button" disabled={!onKey} onclick={() => model!.apply(removeKeys(model!.project, ids(), (k, c) => Math.abs(k.t - (model!.time - c.start)) < KEY_GAP), 'Remove Keyframe')}>Remove</button>
					<button type="button" onclick={() => model!.apply(removeKeys(model!.project, ids(), () => true), 'Clear Keyframes')}>Clear</button>
				{/if}
			</div>
			{#if fromKey}
				<div class="row">
					<span class="label">To the next</span>
					<Select small grow label="How it goes on" value={fromKey.ease} options={EASES.map((e) => ({ value: e.id, label: e.label }))} onchange={key} />
				</div>
			{/if}
			<p class="hint">
				{#if keys.length}
					Move the playhead and change position, size, turn or opacity: a keyframe is added there and the picture moves between them.
				{:else}
					Add a keyframe, move the playhead, then move or scale the picture to make it move.
				{/if}
			</p>
			{#each [['enter', 'Comes in'], ['leave', 'Goes out']] as const as [side, name] (side)}
				{@const now = picture[side]}
				<div class="row">
					<span class="label">{name}</span>
					<Select small grow label={name} value={now?.kind ?? ''} options={[{ value: '', label: 'At once' }, ...ANIMATIONS.map((a) => ({ value: a.id as string, label: a.label }))]} onchange={(kind) => animate(side, kind, now?.seconds ?? 0.5)} />
					<input class="number" type="number" min="0.05" max="60" step="0.1" disabled={!now} value={now?.seconds ?? 0.5} aria-label="{name}: seconds" onchange={(e) => animate(side, now!.kind, num(e))} />
					<span>s</span>
				</div>
			{/each}
			<p class="hint">
				{#if picture.enter && [...holds(model.project).keys()].some((id) => model.project.clips.some((c) => c.id === id && c.trackId === picture.trackId && Math.abs(c.start + clipLength(c) - picture.start) < 0.02))}
					The clip before it stays until this one is in place: a transition.
				{:else}
					Right after another clip on the same track, coming in makes a transition between the two.
				{/if}
			</p>

			<h3>Crop</h3>
			<div class="grid">
				{#each [['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['bottom', 'Bottom']] as const as [side, name] (side)}
					<label>{name} <input class="number" type="number" min="0" max="98" step="0.5" value={round(t.crop[side] * 100)} onchange={(e) => crop(side, num(e), true)} />%</label>
				{/each}
			</div>
			<div class="chips">
				<button type="button" onclick={() => transform('Reset Crop', true, (c, base) => withCrop(frame, base, c, { left: 0, top: 0, right: 0, bottom: 0 }))}>Reset Crop</button>
			</div>

			<h3>Looks</h3>
			<div class="chips">
				{#each LOOKS as look (look.id)}
					<button type="button" aria-pressed={isLook(look)} onclick={() => effects(`Look: ${look.label}`, true, { ...PLAIN, ...(isLook(look) ? {} : look.values) })}>{look.label}</button>
				{/each}
			</div>

			<h3>Effects</h3>
			{#each [['brightness', 'Brightness', 300], ['contrast', 'Contrast', 300], ['saturation', 'Saturation', 300]] as const as [key, name, max] (key)}
				<div class="row">
					<span class="label">{name}</span>
					<input type="range" min="0" {max} step="1" value={Math.round(fx[key] * 100)} oninput={(e) => effects(`Change ${name}`, false, { [key]: num(e) / 100 })} onchange={(e) => effects(`Change ${name}`, true, { [key]: num(e) / 100 })} />
					<span class="value">{Math.round(fx[key] * 100)}%</span>
				</div>
			{/each}
			<div class="row">
				<span class="label">Blur</span>
				<input type="range" min="0" max="100" step="0.5" value={fx.blur} oninput={(e) => effects('Change Blur', false, { blur: num(e) })} onchange={(e) => effects('Change Blur', true, { blur: num(e) })} />
				<span class="value">{fx.blur}px</span>
			</div>
			{#each TONES as { key, name, min, max, scale, unit, title } (key)}
				<div class="row" {title}>
					<span class="label">{name}</span>
					<input type="range" {min} {max} step="1" aria-label={name} value={Math.round(fx[key] * scale)} oninput={(e) => effects(`Change ${name}`, false, { [key]: num(e) / scale })} onchange={(e) => effects(`Change ${name}`, true, { [key]: num(e) / scale })} />
					<span class="value">{Math.round(fx[key] * scale)}{unit}</span>
				</div>
			{/each}
			<div class="grid">
				<label>Fade in <input class="number" type="number" min="0" step="0.1" value={fx.fadeIn} onchange={(e) => effects('Change Fade', true, { fadeIn: Math.max(0, num(e)) })} />s</label>
				<label>Fade out <input class="number" type="number" min="0" step="0.1" value={fx.fadeOut} onchange={(e) => effects('Change Fade', true, { fadeOut: Math.max(0, num(e)) })} />s</label>
			</div>
			<div class="chips">
				<button type="button" onclick={() => effects('Reset Effects', true, { ...NO_EFFECTS, key: undefined })}>Reset Effects</button>
			</div>

			{#if !text}
				<h3>Transparent Colour</h3>
				<p class="hint">Makes one colour see-through, such as a green screen, so that what is on the tracks below shows.</p>
				<div class="chips">
					<button type="button" aria-pressed={model!.picking} title="Then click the colour in the preview" onclick={() => (model!.picking = !model!.picking)}>{model!.picking ? 'Click in the Picture' : 'Pick in Picture'}</button>
					<button type="button" title="Takes the colour around the edges" onclick={findKey}>Find Backdrop</button>
					{#if fx.key}<button type="button" onclick={() => effects('Keep All Colours', true, { key: undefined })}>Off</button>{/if}
				</div>
				{#if fx.key}
					<div class="row">
						<span class="label">Colour</span>
						<input type="color" aria-label="Transparent colour" value={fx.key.color} onchange={(e) => setKey({ color: e.currentTarget.value })} />
					</div>
					{#each [['strength', 'Strength'], ['softness', 'Soft edge']] as const as [key, name] (key)}
						<div class="row">
							<span class="label">{name}</span>
							<input type="range" min="0" max="100" aria-label={name} value={Math.round(fx.key[key] * 100)} oninput={(e) => setKey({ [key]: num(e) / 100 }, false)} onchange={(e) => setKey({ [key]: num(e) / 100 })} />
							<span class="value">{Math.round(fx.key[key] * 100)}%</span>
						</div>
					{/each}
				{/if}
			{/if}
			<p class="hint">Drag the picture in the preview to move it; corners scale, the round knob turns, the side bars crop. Alt turns snapping off, Shift turns in 15° steps.</p>
		{/if}

		{#if clips.some((c) => c.link)}
			<button type="button" class="wide" onclick={() => unlinkSelection(model!)}>Unlink Picture and Sound</button>
			<p class="hint">Linked picture and sound move, trim and cut together.</p>
		{/if}
	</div>
{:else}
	<div class="panel">
		<p class="title">Video Edit</p>
		<dl>
			<dt>Length</dt>
			<dd>{formatTime(model.length, fps)}</dd>
			<dt>Clips</dt>
			<dd>{model.project.clips.length}</dd>
			<dt>File</dt>
			<dd title={model.projectPath ?? model.sourcePath}>{model.projectPath ? model.title : model.dirty ? 'Unsaved (Save writes a .ccvideo project)' : 'Not saved as a project'}</dd>
		</dl>
		{#if model.soundOnly}
			<p class="hint">Select a clip on the timeline to change its volume, speed and tone.</p>
		{:else}
		<h3>Frame</h3>
		<div class="row">
			<input class="number wide-number" type="number" min="16" max="7680" value={model.project.width} onchange={(e) => setProject({ width: Number(e.currentTarget.value) })} title="Width" />
			<span>×</span>
			<input class="number wide-number" type="number" min="16" max="4320" value={model.project.height} onchange={(e) => setProject({ height: Number(e.currentTarget.value) })} title="Height" />
			<span>px</span>
		</div>
		<Select
				small
				style="width: 100%"
				label="Frame size presets"
				value={-1}
				placeholder="Frame size presets…"
				options={PRESETS.map((p, i) => ({ value: i, label: p.label }))}
				onchange={(i) => setProject({ width: PRESETS[i]!.w, height: PRESETS[i]!.h })}
			/>
		<h3>Frame rate</h3>
		<div class="chips">
			{#each [24, 25, 30, 50, 60] as rate (rate)}
				<button type="button" class:active={model.project.fps === rate} onclick={() => setProject({ fps: rate })}>{rate} fps</button>
			{/each}
		</div>
		<p class="hint">Select a clip on the timeline (or click a picture in the preview) to change it. The export uses this frame size and rate.</p>
		{/if}
	</div>
{/if}

<style>
	.panel {
		padding: var(--cc-space-2) var(--cc-space-3);
		font-size: var(--cc-font-size-sm);
		overflow: auto;
		height: 100%;
		box-sizing: border-box;
	}

	.title {
		margin: 0 0 var(--cc-space-2);
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 2px 10px;
		margin: 0;
	}

	dt {
		color: var(--cc-fg-muted);
	}

	dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	h3 {
		margin: var(--cc-space-3) 0 4px;
		font-size: var(--cc-font-size-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--cc-fg-muted);
	}

	.row {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.row input[type='range'] {
		flex: 1;
		min-width: 0;
		accent-color: var(--cc-accent);
	}

	.number {
		height: 24px;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		font: inherit;
	}

	.number {
		width: 58px;
	}

	.wide-number {
		width: 70px;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 6px;
	}

	.chips button,
	.wide {
		padding: 2px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}

	.chips button:hover,
	.wide:hover {
		background: var(--cc-bg-hover);
	}

	.chips button.active,
	.chips button[aria-pressed='true'] {
		border-color: var(--cc-accent);
		color: var(--cc-accent);
	}

	.wide {
		display: block;
		width: 100%;
		margin-top: var(--cc-space-2);
		height: 26px;
	}

	.grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 4px 8px;
	}

	.grid label {
		display: flex;
		align-items: center;
		gap: 4px;
		color: var(--cc-fg-muted);
	}

	.label {
		min-width: 64px;
		color: var(--cc-fg-muted);
	}

	.check {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.value {
		min-width: 40px;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}


	.row + .row,
	.row + .chips,
	.chips + .row,
	.grid + .chips {
		margin-top: 6px;
	}

	.wide-input {
		box-sizing: border-box;
		width: 100%;
		margin-bottom: 6px;
		padding: 4px 6px;
		resize: vertical;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		font: inherit;
	}

	input[type='color'] {
		width: 28px;
		height: 22px;
		padding: 0;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: none;
	}

	.hint {
		margin: 6px 0 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>
