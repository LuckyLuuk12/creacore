<script lang="ts">
	import CaptionsIcon from '@lucide/svelte/icons/captions';
	import CaptionsOff from '@lucide/svelte/icons/captions-off';
	import FileDown from '@lucide/svelte/icons/file-down';
	import FileUp from '@lucide/svelte/icons/file-up';
	import Merge from '@lucide/svelte/icons/fold-vertical';
	import Locate from '@lucide/svelte/icons/locate';
	import Plus from '@lucide/svelte/icons/plus';
	import Scissors from '@lucide/svelte/icons/scissors';
	import Pauses from '@lucide/svelte/icons/fold-horizontal';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { pickOpenPath, pickSavePath } from '#lib/app/native.ts';
	import { readText, writeText } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename, dirname, extname, join, stem } from '#lib/core/paths/paths.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import {
		addCues,
		captionAt,
		captionsNote,
		captionsOf,
		changeCaption,
		cutWords,
		mergeWithNext,
		parseSubtitles,
		pauses,
		placeCaptions,
		removeCaptions,
		setCaptionsOff,
		setSpeech,
		setStyle,
		splitCaption,
		styleOf,
		toCues,
		writeSrt,
		writeVtt,
		type CaptionStyle,
		type Placed
	} from '../captions';
	import { LANGUAGES, QUALITIES, recognize, type SpeechQuality } from '../speech';
	import { FONTS } from '../text';
	import { assetOf, cutOut, trackOf, type Asset } from '../timeline';
	import { VideoModel } from '../video-model.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	/** The captions of the active video edit as a list of text, with their style, speech recognition and subtitle files. */
	let {}: PanelProps = $props();
	const app = getApp();
	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof VideoModel ? m : undefined;
	});
	const placed = $derived(model ? placeCaptions(model.project) : []);
	const now = $derived(model ? captionAt(placed, model.time) : undefined);
	const style = $derived(model ? styleOf(model.project) : undefined);
	const off = $derived(!!model?.project.captions?.off);

	let list = $state<HTMLOListElement>();
	$effect(() => {
		const index = now ? placed.indexOf(now) : -1;
		if (index >= 0 && untrack(() => model?.playing)) list?.children[index]?.scrollIntoView({ block: 'nearest' });
	});

	function go(c: Placed) {
		if (!model) return;
		model.playing = false;
		model.time = c.start + 0.001;
	}

	function write(c: Placed, text: string) {
		if (model && text !== c.caption.text) model.apply(changeCaption(model.project, c.caption.id, { text }), 'Edit Caption');
	}

	function key(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }, c: Placed) {
		if (event.key === 'Escape') event.currentTarget.blur();
		if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !model) return;
		// Enter splits, as in a text; Shift+Enter breaks the line.
		event.preventDefault();
		const { value, selectionStart } = event.currentTarget;
		const project = value === c.caption.text ? model.project : changeCaption(model.project, c.caption.id, { text: value });
		model.apply(splitCaption(project, c.caption.id, selectionStart), 'Split Caption');
	}

	/** Moves an end of a caption; times on screen are the timeline's. */
	function setTime(c: Placed, edge: 'start' | 'end', value: string) {
		if (!model) return;
		const parts = value.trim().replace(',', '.').split(':').map(Number);
		if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return;
		const time = parts.reduce((sum, n) => sum * 60 + n, 0);
		const clip = c.caption.assetId ? model.project.clips.find((k) => k.assetId === c.caption.assetId && c.start >= k.start - 0.01 && c.start < k.start + (k.out - k.in) / k.speed + 0.01) : undefined;
		const source = clip ? clip.in + (time - clip.start) * clip.speed : time;
		model.apply(changeCaption(model.project, c.caption.id, edge === 'start' ? { in: Math.max(0, source) } : { out: source }), 'Change Caption Time');
	}
	const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

	function add() {
		if (!model) return;
		const next = placed.find((c) => c.start > model.time)?.start ?? Infinity;
		const { project, ids } = addCues(model.project, [{ start: model.time, end: Math.min(model.time + 2, Math.max(next, model.time + 0.3)), text: 'Caption' }]);
		model.apply(project, 'Add Caption');
		setTimeout(() => {
			const field = list?.querySelector<HTMLTextAreaElement>(`[data-caption="${ids[0]}"] textarea`);
			field?.focus();
			field?.select();
		}, 0);
	}

	/** The words selected in a caption when its text lost the focus to a button beside it. */
	let words: { caption: string; from: number; to: number } | undefined;
	function leave(event: FocusEvent & { currentTarget: HTMLTextAreaElement }, c: Placed) {
		const { selectionStart: from, selectionEnd: to } = event.currentTarget;
		const next = event.relatedTarget as Node | null;
		const away = next && !event.currentTarget.closest('li')?.contains(next);
		words = away || from === to ? undefined : { caption: c.caption.id, from, to };
	}

	function cut(c: Placed) {
		if (!model) return;
		const { project, at } = words?.caption === c.caption.id ? cutWords(model.project, c, words.from, words.to) : cutWords(model.project, c);
		words = undefined;
		model.playing = false;
		model.apply(project, 'Cut Words Out');
		model.time = at;
	}

	async function shortenPauses() {
		if (!model) return;
		const target = model;
		const found = pauses(target.project);
		if (!found.length) return void app.notifications.info('No long pauses', 'Between the captions it is never quiet for longer than 0.8 seconds.');
		const seconds = found.reduce((sum, r) => sum + r.end - r.start, 0);
		const answer = await app.dialogs.confirm({
			title: `Shorten ${found.length} ${found.length === 1 ? 'pause' : 'pauses'}?`,
			message: `This cuts ${seconds.toFixed(1)} seconds out of all tracks: everything between the captions but for a short breath. Music or action without speech goes too. You can undo it.`,
			buttons: [
				{ id: 'cancel', label: 'Cancel' },
				{ id: 'cut', label: 'Shorten', kind: 'primary' }
			],
			cancelId: 'cancel'
		});
		if (answer !== 'cut') return;
		target.playing = false;
		target.apply(cutOut(target.project, pauses(target.project)), 'Shorten Pauses');
	}

	const paint = (change: Partial<CaptionStyle>) => model?.apply(setStyle(model.project, change), 'Caption Style');

	// ---- files ----------------------------------------------------------------------

	const place = () => model?.projectPath ?? model?.sourcePath;
	async function importFile() {
		if (!model) return;
		const target = model;
		try {
			const path = await pickOpenPath({ title: 'Import Subtitles', filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt'] }] });
			if (!path) return;
			const cues = parseSubtitles(await readText(path));
			if (!cues.length) return void app.notifications.warn('No captions found', `"${basename(path)}" holds no subtitles this app can read.`);
			target.apply(addCues(target.project, cues).project, 'Import Captions');
		} catch (error) {
			app.reportError(error, 'Could not import the subtitles');
		}
	}

	async function exportFile() {
		if (!model) return;
		const from = place();
		const name = `${stem(basename(from ?? 'captions'))}.srt`;
		try {
			const path = await pickSavePath({
				title: 'Export Captions',
				defaultPath: from ? join(dirname(from), name) : name,
				filters: [
					{ name: 'SubRip subtitles', extensions: ['srt'] },
					{ name: 'Web subtitles', extensions: ['vtt'] },
					{ name: 'Note with times', extensions: ['md'] },
					{ name: 'Plain text', extensions: ['txt'] }
				]
			});
			if (!path) return;
			const cues = toCues(placed);
			const ext = extname(path);
			const text = ext === 'vtt' ? writeVtt(cues) : ext === 'md' ? captionsNote(stem(basename(path)), cues) : ext === 'txt' ? `${cues.map((c) => c.text).join('\n')}\n` : writeSrt(cues);
			await writeText(path, text);
			app.project.notifyChanged([dirname(path)]);
			app.notifications.success(`Saved "${basename(path)}"`);
		} catch (error) {
			app.reportError(error, 'Could not save the captions');
		}
	}

	// ---- speech ---------------------------------------------------------------------

	const ASKED = 'creacore.speech.models';
	let quality = $state<SpeechQuality>('fast');
	let language = $state('');
	let job = $state<{ stage: string; progress: number; stop: () => void }>();

	/** Files with sound on the timeline, and the part of each that is used. */
	const speakers = $derived.by(() => {
		const out = new Map<string, { asset: Asset; start: number; end: number }>();
		for (const clip of model?.project.clips ?? []) {
			const asset = model && assetOf(model.project, clip);
			const track = model && trackOf(model.project, clip);
			if (!asset || track?.kind !== 'audio' || track.off || clip.text) continue;
			const known = out.get(asset.id);
			out.set(asset.id, { asset, start: Math.min(known?.start ?? Infinity, clip.in), end: Math.max(known?.end ?? 0, clip.out) });
		}
		return [...out.values()];
	});

	async function listen() {
		if (!model || job) return;
		const target = model;
		const choice = QUALITIES.find((q) => q.id === quality)!;
		const asked: string[] = JSON.parse(localStorage.getItem(ASKED) ?? '[]');
		if (!asked.includes(choice.id)) {
			const answer = await app.dialogs.confirm({
				title: 'Download a speech model?',
				message: `Recognizing speech needs a model of ${choice.size} (Whisper), downloaded once from huggingface.co. After that it works offline. The sound of your files stays on this device.`,
				buttons: [
					{ id: 'cancel', label: 'Cancel' },
					{ id: 'download', label: 'Download', kind: 'primary' }
				],
				cancelId: 'cancel'
			});
			if (answer !== 'download') return;
			localStorage.setItem(ASKED, JSON.stringify([...asked, choice.id]));
		}
		if (speakers.some((s) => captionsOf(target.project).items.some((c) => c.assetId === s.asset.id))) {
			const answer = await app.dialogs.confirm({
				title: 'Replace the captions?',
				message: 'This video already has captions. Recognized speech takes the place of those where people speak. You can undo it.',
				buttons: [
					{ id: 'cancel', label: 'Cancel' },
					{ id: 'replace', label: 'Replace', kind: 'primary' }
				],
				cancelId: 'cancel'
			});
			if (answer !== 'replace') return;
		}
		const stop = new AbortController();
		job = { stage: 'Starting', progress: 0, stop: () => stop.abort() };
		let found = 0;
		try {
			for (const { asset, start, end } of [...speakers]) {
				const result = await recognize({
					path: asset.path,
					start,
					end,
					quality,
					language,
					signal: stop.signal,
					onStage: (stage, progress) => {
						if (job) job = { ...job, stage, progress };
					},
					onCaptions: (from, to, cues) => target.apply(setSpeech(target.project, asset.id, from, to, cues), 'Recognize Speech')
				});
				found += result.found;
			}
			if (found) app.notifications.success(`Added ${found} ${found === 1 ? 'caption' : 'captions'}`, 'Check the text: names and unclear speech are easily misheard.');
			else app.notifications.info('No speech found');
		} catch (error) {
			if (!stop.signal.aborted) app.reportError(error, 'Could not recognize the speech');
		} finally {
			job = undefined;
		}
	}
</script>

{#if !model || !style}
	<EmptyState title="No video open">Open a video to add captions.</EmptyState>
{:else}
	<div class="captions">
		<div class="bar">
			<IconButton icon={Plus} size={15} label="Add a Caption at the Playhead" onclick={add} />
			<IconButton icon={off ? CaptionsOff : CaptionsIcon} size={15} label={off ? 'Show Captions' : 'Hide Captions, Also When Exporting'} active={!off} disabled={!placed.length} onclick={() => model.apply(setCaptionsOff(model.project, !off), 'Show or Hide Captions')} />
			<IconButton icon={Pauses} size={15} label="Shorten Pauses Between Captions…" disabled={placed.length < 2} onclick={shortenPauses} />
			<span class="grow"></span>
			<IconButton icon={FileUp} size={15} label="Import Subtitles (SRT, VTT)" onclick={importFile} />
			<IconButton icon={FileDown} size={15} label="Export Captions (SRT, VTT, Note, Text)" disabled={!placed.length} onclick={exportFile} />
		</div>

		<details open={!placed.length}>
			<summary>Recognize Speech</summary>
			{#if job}
				<p>{job.stage}… {Math.round(job.progress * 100)}%</p>
				<progress max="1" value={job.progress}></progress>
				<Button size="sm" onclick={job.stop}>Stop</Button>
			{:else}
				<label>Quality <Select small style="width: 58%" label="Quality" bind:value={quality} options={QUALITIES.map((q) => ({ value: q.id, label: `${q.label} (${q.size})` }))} /></label>
				<label>Language <Select small style="width: 58%" label="Language" bind:value={language} options={LANGUAGES.map(([value, label]) => ({ value, label }))} /></label>
				<Button size="sm" variant="primary" disabled={!speakers.length} onclick={listen}>Make Captions</Button>
				<p>Runs on this device. Slow without a recent graphics card.</p>
			{/if}
		</details>

		<details>
			<summary>Style</summary>
			<label>Font <Select small style="width: 58%" label="Font" value={style.font} options={FONTS.map((f) => ({ value: f, label: f, font: f }))} onchange={(font) => paint({ font })} /></label>
			<label>Size <input type="range" min="0.02" max="0.12" step="0.005" value={style.size} onchange={(e) => paint({ size: e.currentTarget.valueAsNumber })} /></label>
			<label>Place <Select small style="width: 58%" label="Position" value={style.position} options={choices<CaptionStyle['position']>({ bottom: 'Bottom', middle: 'Middle', top: 'Top' })} onchange={(position) => paint({ position })} /></label>
			<label>Color <input type="color" list="cc-palette" value={style.color} onchange={(e) => paint({ color: e.currentTarget.value })} /></label>
			<label>Bold <input type="checkbox" checked={style.bold} onchange={(e) => paint({ bold: e.currentTarget.checked })} /></label>
			<label>Box behind the text <input type="checkbox" checked={style.background} onchange={(e) => paint({ background: e.currentTarget.checked })} /></label>
			{#if style.background}
				<label>Box color <input type="color" list="cc-palette" value={style.backgroundColor} onchange={(e) => paint({ backgroundColor: e.currentTarget.value })} /></label>
				<label>Box strength <input type="range" min="0" max="1" step="0.05" value={style.backgroundOpacity} onchange={(e) => paint({ backgroundOpacity: e.currentTarget.valueAsNumber })} /></label>
			{:else}
				<label>Outline color <input type="color" list="cc-palette" value={style.outlineColor} onchange={(e) => paint({ outlineColor: e.currentTarget.value })} /></label>
				<label>Outline <input type="range" min="0" max="0.2" step="0.01" value={style.outline} onchange={(e) => paint({ outline: e.currentTarget.valueAsNumber })} /></label>
			{/if}
		</details>

		<ol bind:this={list}>
			{#each placed as c, i (`${c.caption.id}:${i}`)}
				<li class:now={now === c} data-caption={c.caption.id}>
					<div class="times">
						<IconButton icon={Locate} size={13} label="Go to This Caption" onclick={() => go(c)} />
						<input aria-label="Start" value={clock(c.start)} onchange={(e) => setTime(c, 'start', e.currentTarget.value)} />
						<input aria-label="End" value={clock(c.end)} onchange={(e) => setTime(c, 'end', e.currentTarget.value)} />
						<span class="grow"></span>
						<IconButton icon={Scissors} size={13} label="Cut Out of the Video (the Selected Words, or All of It)" onclick={() => cut(c)} />
						<IconButton icon={Merge} size={13} label="Join With the Next Caption" onclick={() => model.apply(mergeWithNext(model.project, c.caption.id), 'Join Captions')} />
						<IconButton icon={Trash} size={13} label="Delete Caption" onclick={() => model.apply(removeCaptions(model.project, new Set([c.caption.id])), 'Delete Caption')} />
					</div>
					<textarea
						rows={Math.max(1, Math.ceil(c.caption.text.length / 34), c.caption.text.split('\n').length)}
						aria-label="Caption at {clock(c.start)}"
						title="Enter splits the caption at the cursor"
						value={c.caption.text}
						onfocus={() => go(c)}
						onblur={(e) => leave(e, c)}
						onkeydown={(e) => key(e, c)}
						onchange={(e) => write(c, e.currentTarget.value)}
					></textarea>
				</li>
			{/each}
		</ol>
	</div>
{/if}

<style>
	.captions {
		display: flex;
		flex-direction: column;
		height: 100%;
		font-size: var(--cc-font-size-sm);
	}
	.bar {
		display: flex;
		flex: none;
		gap: 2px;
		padding: var(--cc-space-1) var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.grow {
		flex: 1;
	}
	details {
		flex: none;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	summary {
		padding: var(--cc-space-2) var(--cc-space-3);
		color: var(--cc-fg-muted);
		font-weight: var(--cc-font-weight-medium);
		cursor: pointer;
	}
	details[open] {
		padding-bottom: var(--cc-space-3);
	}
	details > :global(*:not(summary)) {
		margin: var(--cc-space-1) var(--cc-space-3);
	}
	label {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--cc-space-3);
		min-height: 26px;
	}
	label input[type='range'] {
		width: 58%;
		min-width: 0;
	}
	.times input,
	textarea {
		box-sizing: border-box;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	input[type='range'],
	input[type='checkbox'],
	progress {
		accent-color: var(--cc-accent);
	}
	progress {
		width: calc(100% - 2 * var(--cc-space-3));
	}
	p {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	ol {
		flex: 1;
		min-height: 80px;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	li {
		padding: var(--cc-space-1) var(--cc-space-2) var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		border-left: 2px solid transparent;
	}
	li.now {
		border-left-color: var(--cc-accent);
		background: var(--cc-bg-hover);
	}
	.times {
		display: flex;
		align-items: center;
		gap: var(--cc-space-1);
		font-variant-numeric: tabular-nums;
	}
	.times input {
		width: 58px;
		border-color: transparent;
		background: transparent;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.times input:hover,
	.times input:focus {
		border-color: var(--cc-border);
	}
	textarea {
		width: 100%;
		padding: 3px 6px;
		resize: none;
		line-height: 1.4;
	}
</style>
