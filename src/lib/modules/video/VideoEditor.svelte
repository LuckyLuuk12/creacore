<script lang="ts">
	import { untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import MousePointer from '@lucide/svelte/icons/mouse-pointer-2';
	import Scissors from '@lucide/svelte/icons/scissors';
	import SplitIcon from '@lucide/svelte/icons/square-split-horizontal';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Unlink from '@lucide/svelte/icons/unlink';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Volume from '@lucide/svelte/icons/volume-2';
	import Magnet from '@lucide/svelte/icons/magnet';
	import Undo from '@lucide/svelte/icons/undo-2';
	import Redo from '@lucide/svelte/icons/redo-2';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import Fit from '@lucide/svelte/icons/maximize-2';
	import FilePlus from '@lucide/svelte/icons/file-plus';
	import FileOutput from '@lucide/svelte/icons/file-output';
	import Play from '@lucide/svelte/icons/play';
	import Pause from '@lucide/svelte/icons/pause';
	import SkipBack from '@lucide/svelte/icons/skip-back';
	import SkipForward from '@lucide/svelte/icons/skip-forward';
	import StepBack from '@lucide/svelte/icons/step-back';
	import StepForward from '@lucide/svelte/icons/step-forward';
	import X from '@lucide/svelte/icons/x';
	import TypeIcon from '@lucide/svelte/icons/type';
	import AudioViews from './audio/AudioViews.svelte';
	import Preview from './Preview.svelte';
	import Timeline from './Timeline.svelte';
	import {
		addTextAtPlayhead,
		deleteSelection,
		exportEdit,
		importMedia,
		speedSelection,
		splitAtPlayhead,
		stepFrames,
		unlinkSelection,
		volumeSelection,
		zoomToFit
	} from './actions';
	import { exportFormats, soundFormats } from './media';
	import { formatTime, gainToLevel, levelToGain, SPEEDS, withLinked } from './timeline';
	import type { VideoModel } from './video-model.svelte';
	import Select from '#lib/components/ui/Select.svelte';

	/**
	 * The video editor: a preview with play controls above a timeline. With
	 * no edits it is simply a player for the file it opened. An edit of only
	 * sound has views of the sound in the place of the preview.
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as VideoModel);

	let root = $state<HTMLDivElement>();
	/** Heights of the timeline: a sound edit has fewer tracks and more to show above them. */
	const heights = $state({ video: 250, sound: 150 });
	const sound = $derived(model.soundOnly && app.settings.get('audio.layout') !== false);
	const timelineHeight = $derived(sound ? heights.sound : heights.video);
	let picked = $state<string>();
	const formats = $derived(model.soundOnly ? soundFormats() : exportFormats());
	/** The chosen format, or the one the file has already. */
	const format = $derived((formats.find((f) => f.ext === picked) ?? formats.find((f) => model.soundOnly && model.sourcePath?.toLowerCase().endsWith(`.${f.ext}`)) ?? formats[0]!).ext);
	/** Sound is counted in hundredths, pictures in frames. */
	const fps = $derived(sound ? 100 : model.project.fps);

	// A sound is shown whole when it opens.
	let fitted = false;
	$effect(() => {
		if (fitted || !model.loaded || !sound || !model.length || model.viewWidth < 50) return;
		fitted = true;
		untrack(() => zoomToFit(model));
	});

	$effect(() => {
		model.focusTimeline = () => root?.focus({ preventScroll: true });
	});

	const selectedClips = $derived(model.project.clips.filter((c) => withLinked(model.project, model.selection).has(c.id)));
	const speed = $derived(selectedClips.every((c) => c.speed === selectedClips[0]?.speed) ? selectedClips[0]?.speed : undefined);
	const soundClips = $derived(selectedClips.filter((c) => model.project.tracks.find((t) => t.id === c.trackId)?.kind === 'audio'));
	const volume = $derived(soundClips[0]?.volume);

	function onkeydown(event: KeyboardEvent) {
		const target = event.target as HTMLElement;
		if (target.closest('input, .cc-select, textarea, [contenteditable]')) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const keys: Record<string, () => void> = {
			' ': () => (model.playing = !model.playing),
			k: () => (model.playing = !model.playing),
			s: () => splitAtPlayhead(model),
			c: () => (model.tool = 'cut'),
			...(sound ? {} : { t: () => addTextAtPlayhead(model) }),
			v: () => (model.tool = 'select'),
			Delete: () => deleteSelection(model),
			Backspace: () => deleteSelection(model),
			ArrowLeft: () => stepFrames(model, event.shiftKey ? -model.project.fps : -1),
			ArrowRight: () => stepFrames(model, event.shiftKey ? model.project.fps : 1),
			Home: () => (model.time = 0),
			End: () => (model.time = model.length),
			'+': () => (model.scale = Math.min(800, model.scale * 1.25)),
			'=': () => (model.scale = Math.min(800, model.scale * 1.25)),
			'-': () => (model.scale = Math.max(2, model.scale / 1.25)),
			Escape: () => {
				model.selection = [];
				model.tool = 'select';
			}
		};
		const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
		if (!action) return;
		event.preventDefault();
		action();
	}

	function resize(event: PointerEvent) {
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const y = event.clientY;
		const start = timelineHeight;
		const box = root!.getBoundingClientRect();
		const onmove = (e: PointerEvent) => (heights[sound ? 'sound' : 'video'] = Math.min(box.height - 140, Math.max(90, start - (e.clientY - y))));
		const onup = () => {
			handle.removeEventListener('pointermove', onmove);
			handle.removeEventListener('pointerup', onup);
		};
		handle.addEventListener('pointermove', onmove);
		handle.addEventListener('pointerup', onup);
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="video-editor" bind:this={root} tabindex="0" {onkeydown} role="application" aria-label={sound ? 'Audio editor' : 'Video editor'}>
	<HideableGroup group="video.toolbar" label="Video Toolbar">
		<div class="toolbar">
			<Hideable id="video.tool.select" label="Select Tool">
				<IconButton icon={MousePointer} size={15} label="Select and Move" shortcut="V" active={model.tool === 'select'} onclick={() => (model.tool = 'select')} />
			</Hideable>
			<Hideable id="video.tool.cut" label="Cut Tool">
				<IconButton icon={Scissors} size={15} label="Cut Tool: click a clip to cut it there" shortcut="C" active={model.tool === 'cut'} onclick={() => (model.tool = 'cut')} />
			</Hideable>
			<span class="sep"></span>
			<Hideable id="video.split" label="Cut at Playhead">
				<IconButton icon={SplitIcon} size={15} label="Cut at Playhead" shortcut="S" onclick={() => splitAtPlayhead(model)} />
			</Hideable>
			<Hideable id="video.delete" label="Delete">
				<IconButton icon={Trash} size={15} label="Delete Clips" shortcut="Delete" disabled={!model.selection.length} onclick={() => deleteSelection(model)} />
			</Hideable>
			{#if !sound}<Hideable id="video.unlink" label="Unlink">
				<IconButton
					icon={Unlink}
					size={15}
					label="Unlink Picture and Sound"
					disabled={!selectedClips.some((c) => c.link)}
					onclick={() => unlinkSelection(model)}
				/>
			</Hideable>{/if}
			<span class="sep"></span>
			<Hideable id="video.speed" label="Speed">
				<label class="field" title="Speed of the selected clips">
					<Gauge size={14} />
					<Select small label="Speed" disabled={!model.selection.length} value={speed} placeholder="Speed" options={(speed === undefined || SPEEDS.includes(speed) ? SPEEDS : [...SPEEDS, speed]).map((s) => ({ value: s as number | undefined, label: `${s}×` }))} onchange={(s) => speedSelection(model, s ?? 1)} />
				</label>
			</Hideable>
			<Hideable id="video.volume" label="Volume">
				<label class="field" title="Volume of the selected sound clips, 0 to 50000% (drag the yellow line on a clip for the same)">
					<Volume size={14} />
					<input
						type="range"
						min="0"
						max="1000"
						step="1"
						disabled={volume === undefined}
						value={Math.round(gainToLevel(volume ?? 1) * 1000)}
						onchange={(e) => volumeSelection(model, Math.round(levelToGain(Number(e.currentTarget.value) / 1000) * 100) / 100)}
					/>
					<span class="value">{volume === undefined ? '' : `${Math.round(volume * 100)}%`}</span>
				</label>
			</Hideable>
			<span class="sep"></span>
			<Hideable id="video.snap" label="Snapping">
				<IconButton icon={Magnet} size={15} label="Snap to Clips and Playhead" active={model.snapping} onclick={() => (model.snapping = !model.snapping)} />
			</Hideable>
			<Hideable id="video.undo" label="Undo">
				<IconButton icon={Undo} size={15} label={model.undoLabel ? `Undo ${model.undoLabel}` : 'Undo'} shortcut="Ctrl+Z" disabled={!model.canUndo} onclick={() => model.undo()} />
			</Hideable>
			<Hideable id="video.redo" label="Redo">
				<IconButton icon={Redo} size={15} label={model.redoLabel ? `Redo ${model.redoLabel}` : 'Redo'} shortcut="Ctrl+Y" disabled={!model.canRedo} onclick={() => model.redo()} />
			</Hideable>
			<span class="sep"></span>
			<Hideable id="video.zoom" label="Zoom">
				<IconButton icon={ZoomOut} size={15} label="Zoom Out" shortcut="-" onclick={() => (model.scale = Math.max(2, model.scale / 1.25))} />
				<IconButton icon={ZoomIn} size={15} label="Zoom In" shortcut="+" onclick={() => (model.scale = Math.min(800, model.scale * 1.25))} />
				<IconButton icon={Fit} size={15} label="Fit Timeline" onclick={() => zoomToFit(model)} />
			</Hideable>
			<span class="grow"></span>
			{#if !sound}<Hideable id="video.addText" label="Add Text">
				<IconButton icon={TypeIcon} size={15} label="Add Text at Playhead" shortcut="T" onclick={() => addTextAtPlayhead(model)} />
			</Hideable>{/if}
			<Hideable id="video.addMedia" label="Add Media">
				<IconButton icon={FilePlus} size={15} label={sound ? 'Add Sound at Playhead' : 'Add Media at Playhead'} onclick={() => importMedia(app, model, true)} />
			</Hideable>
			<Hideable id="video.export" label="Export">
				{#if model.exporting}
					<span class="progress" title={`Exporting ${model.exporting.target}`}>
						<span class="bar"><span style:width="{model.exporting.progress * 100}%"></span></span>
						{Math.round(model.exporting.progress * 100)}%
						<IconButton icon={X} size={13} label="Cancel Export" onclick={() => model.exporting?.cancel()} />
					</span>
				{:else}
					<span class="export">
						<Select small label="Export format" title="Export format" value={format} options={formats.map((f) => ({ value: f.ext as string, label: f.ext.toUpperCase() }))} onchange={(ext) => (picked = ext)} />
						<button type="button" class="primary" title="Render the timeline to a new file" onclick={() => exportEdit(app, model, format)}>
							<FileOutput size={14} /> Export
						</button>
					</span>
				{/if}
			</Hideable>
		</div>
	</HideableGroup>

	<div class="preview" class:sound>
		{#if model.error}
			<p class="error">{model.error}</p>
		{:else}
			<Preview {model} visible={editor.visible} soundOnly={sound} />
			{#if sound}<AudioViews {model} />{/if}
		{/if}
	</div>

	<HideableGroup group="video.transport" label="Playback Controls">
		<div class="transport">
			<Hideable id="video.transport.start" label="Go to Start">
				<IconButton icon={SkipBack} size={15} label="Go to Start" shortcut="Home" onclick={() => (model.time = 0)} />
			</Hideable>
			<Hideable id="video.transport.frameBack" label="Previous Frame">
				<IconButton icon={StepBack} size={15} label={sound ? 'A Little Back' : 'Previous Frame'} shortcut="Left" onclick={() => stepFrames(model, -1)} />
			</Hideable>
			<IconButton icon={model.playing ? Pause : Play} size={17} label={model.playing ? 'Pause' : 'Play'} shortcut="Space" onclick={() => (model.playing = !model.playing)} />
			<Hideable id="video.transport.frameForward" label="Next Frame">
				<IconButton icon={StepForward} size={15} label={sound ? 'A Little Further' : 'Next Frame'} shortcut="Right" onclick={() => stepFrames(model, 1)} />
			</Hideable>
			<Hideable id="video.transport.end" label="Go to End">
				<IconButton icon={SkipForward} size={15} label="Go to End" shortcut="End" onclick={() => (model.time = model.length)} />
			</Hideable>
			<Hideable id="video.transport.time" label="Time">
				<span class="time"><b>{formatTime(model.time, fps)}</b> / {formatTime(model.length, fps)}</span>
			</Hideable>
		</div>
	</HideableGroup>

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="divider" onpointerdown={resize} title="Drag to resize the timeline"></div>
	<div class="timeline" style:height="{timelineHeight}px">
		<Timeline {model} />
	</div>
</div>

<style>
	.video-editor {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--cc-bg-editor);
		outline: none;
	}

	.toolbar,
	.transport {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 34px;
		padding: 0 var(--cc-space-2);
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-muted);
		flex-wrap: wrap;
	}

	.toolbar {
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}

	.transport {
		justify-content: center;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}

	.sep {
		width: 1px;
		height: 18px;
		margin: 0 4px;
		background: var(--cc-border);
	}

	.grow {
		flex: 1;
	}

	.field {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}


	.field input[type='range'] {
		width: 90px;
		accent-color: var(--cc-accent);
	}

	.value {
		min-width: 3.2em;
	}

	.export {
		display: inline-flex;
		gap: 4px;
	}

	.primary {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding: 0 10px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
		font: inherit;
		cursor: pointer;
	}

	.progress {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.bar {
		width: 120px;
		height: 6px;
		border-radius: 3px;
		background: var(--cc-bg-input);
		overflow: hidden;
	}

	.bar span {
		display: block;
		height: 100%;
		background: var(--cc-accent);
	}

	.preview {
		flex: 1;
		min-height: 80px;
	}

	.error {
		margin: 0;
		padding: var(--cc-space-3);
		color: var(--cc-fg-muted);
	}

	.time {
		margin-left: 8px;
		font-variant-numeric: tabular-nums;
		color: var(--cc-fg-muted);
	}

	.time b {
		color: var(--cc-fg);
		font-weight: 500;
	}

	.divider {
		height: 5px;
		margin-top: -2px;
		cursor: ns-resize;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}

	.divider:hover {
		background: color-mix(in srgb, var(--cc-accent) 40%, transparent);
	}

	.timeline {
		flex: none;
		min-height: 0;
	}
</style>
