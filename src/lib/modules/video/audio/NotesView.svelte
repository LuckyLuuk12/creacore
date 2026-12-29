<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import { onDestroy, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import { assetOf, clipEnd, setTune, transpose, tuneBy, type Clip, type Project } from '../timeline';
	import type { VideoModel } from '../video-model.svelte';
	import { drawLine, foldedScale, hertzLines, lineIn, scaleFor, scaleY, type Scale } from './curve';
	import { drawSpectrum } from './draw';
	import { SPECTRUM_HIGH, SPECTRUM_LOW } from './work';
	import { colorsOf, drawGrid, type Colors, fileTime, lineTime, prepare, timeOf, wheel, xOf } from './axis';
	import { chordName, className, frequencyOf, HOP, nearestInKey, noteName, NOTE_RATE, pitchOf, type Heard, type Key, type Naming } from './notes';
	import { heardIn, monoOf, spectrumOf } from './sound';
	import { shiftAt, shiftOver } from './tune';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	/**
	 * The notes of the sound, drawn as they sound in time, with chords above:
	 * as one line (curve), or as blocks over everything that sounds (cloud).
	 * Dragging a note or a chord up or down tunes that part of the sound.
	 */
	let { model, clips }: { model: VideoModel; clips: Clip[] } = $props();
	const app = getApp();
	const CHORDS = 26;
	/** The rows of the curve: A up to G♯. */
	const OCTAVE = Array.from({ length: 12 }, (_, i) => 9 + i);
	const isBlack = (pitch: number) => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);

	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	let height = $state(0);
	let heard = $state.raw<Record<string, Heard>>({});
	let samples = $state.raw<Record<string, Float32Array>>({});
	let spectra = $state.raw<Record<string, Uint8Array>>({});
	let failed = $state(false);
	/** Pitch at the top edge of the notes, and how tall a semitone is. */
	let top = $state<number>();
	let tall = $state(18);
	/** Chosen notes, as `clip:chord or note:index`. */
	let chosen = $state<string[]>([]);
	let picked = $state<string>('');

	const a4 = $derived(Number(app.settings.get('audio.a4')) || 440);
	const naming = $derived(app.settings.get('audio.noteNames') as Naming);
	const snapping = $derived(app.settings.get('audio.tuneSnap'));
	const pathOf = (c: Clip) => assetOf(model.project, c)?.path ?? '';
	const paths = $derived([...new Set(clips.map(pathOf).filter(Boolean))]);

	$effect(() => {
		failed = false;
		heard = {};
		for (const path of paths) {
			void heardIn(path, a4).then((h) => (heard = { ...heard, [path]: h }), () => (failed = true));
			void monoOf(path).then((s) => (samples = { ...samples, [path]: s }), () => {});
		}
	});
	const curved = $derived(app.settings.get('audio.notesView') !== 'cloud');
	const hertz = $derived(app.settings.get('audio.notesScale') === 'hertz');
	const behind = $derived(!curved && app.settings.get('audio.notesSpectrum') !== false);
	$effect(() => {
		if (behind) for (const path of paths) void spectrumOf(path).then((s) => (spectra = { ...spectra, [path]: s }), () => {});
	});
	const ready = $derived(paths.every((p) => heard[p]));

	// Notes in the middle when a sound is opened.
	$effect(() => {
		if (!ready || !height || untrack(() => top) !== undefined) return;
		const pitches = paths.flatMap((p) => heard[p]!.notes.map((n) => n.pitch)).sort((a, b) => a - b);
		top = (pitches[pitches.length >> 1] ?? 62) + (height - CHORDS) / untrack(() => tall) / 2;
	});
	const upper = $derived(top ?? 74);
	const scale = $derived.by<Scale>(() => {
		const room = Math.max(1, height - CHORDS);
		if (!hertz) return foldedScale(CHORDS, room);
		const pitches: number[] = [];
		for (const clip of clips) {
			const line = heard[pathOf(clip)]?.line ?? [];
			const [from, to] = [Math.floor(clip.in / HOP), Math.min(line.length, clip.out / HOP)];
			for (let i = from, step = Math.max(1, Math.floor((to - from) / 5000)); i < to; i += step) if (line[i]) pitches.push(line[i]! + shiftAt(clip.tune, i * HOP) / 100);
		}
		return scaleFor(pitches, CHORDS, room);
	});
	/** Pixels per semitone. */
	const step = $derived(curved ? scale.height / (scale.high - scale.low) : tall);
	const yOf = (pitch: number) => (curved ? scaleY(scale, pitch) : CHORDS + (upper - pitch) * tall);
	const pitchAt = (y: number) => upper - (y - CHORDS) / tall;

	const found = $derived(paths.map((p) => heard[p]?.key).find(Boolean));
	const key = $derived.by<Key | undefined>(() => (picked ? { root: Number(picked.split(' ')[0]), minor: picked.endsWith('m') } : found));

	interface Block {
		id: string;
		clip: Clip;
		kind: 'note' | 'chord';
		from: number;
		to: number;
		/** As it sounds now, with its tuning. */
		pitch: number;
		loudness: number;
		minor: boolean;
	}

	const blocks = $derived(
		clips.flatMap((clip): Block[] => {
			const h = heard[pathOf(clip)];
			if (!h) return [];
			const inside = (b: { from: number; to: number }) => b.to > clip.in && b.from < clip.out;
			const place = (b: { from: number; to: number }) => ({ from: Math.max(clip.in, b.from), to: Math.min(clip.out, b.to) });
			return [
				...h.notes.map((n, i) => ({ n, i })).filter(({ n }) => inside(n)).map(({ n, i }) => ({ id: `${clip.id}:note:${i}`, clip, kind: 'note' as const, ...place(n), pitch: n.pitch + shiftOver(clip.tune, n.from, n.to) / 100, loudness: n.loudness, minor: false })),
				...h.chords.map((n, i) => ({ n, i })).filter(({ n }) => inside(n)).map(({ n, i }) => ({ id: `${clip.id}:chord:${i}`, clip, kind: 'chord' as const, ...place(n), pitch: n.root + shiftOver(clip.tune, n.from, n.to) / 100, loudness: 1, minor: n.minor }))
			];
		})
	);

	let drag = $state<{ y: number; ids: string[]; main: Block; cents: number; moved: boolean }>();
	let hover = $state<{ x: number; y: number }>();
	let scrubbing = false;

	const xs = (b: Block): [number, number] => [xOf(model, lineTime(b.clip, b.from)), xOf(model, lineTime(b.clip, b.to))];
	const moved = (b: Block) => (drag?.ids.includes(b.id) ? drag.cents / 100 : 0);

	$effect(() => {
		if (!canvas || !width || !height) return;
		void app.settings.get('workbench.colorTheme');
		const g = prepare(canvas, width, height);
		const colors = colorsOf(canvas);
		if (curved) drawCurve(g, colors);
		else drawCloud(g, colors);
		drawChords(g, colors);
	});

	function drawCurve(g: CanvasRenderingContext2D, colors: Colors) {
		const line = (y: number, alpha: number) => {
			g.globalAlpha = alpha;
			g.fillStyle = colors.border;
			g.fillRect(0, Math.round(y), width, 1);
		};
		if (hertz) for (const f of hertzLines(scale, a4)) line(yOf(pitchOf(f, a4)), 0.6);
		else
			for (const p of OCTAVE) {
				const y = yOf(p) - step / 2;
				g.globalAlpha = key ? (nearestInKey(p, key) === p ? 0.07 : 0) : isBlack(p) ? 0 : 0.05;
				g.fillStyle = colors.fg;
				g.fillRect(0, y, width, step);
				line(y + step, 0.35);
			}
		g.globalAlpha = 1;
		drawGrid(g, model, width, height, colors.border);
		g.save();
		g.beginPath();
		g.rect(0, CHORDS, width, height - CHORDS);
		g.clip();
		// What a drag would take hold of.
		const tallest = Math.min(28, Math.max(10, step));
		for (const b of blocks) {
			const on = chosen.includes(b.id);
			if (b.kind !== 'note' || !(on || b.id === pointed?.id)) continue;
			const [x0, x1] = xs(b);
			g.globalAlpha = on ? 0.3 : 0.15;
			g.fillStyle = colors.accent;
			g.beginPath();
			g.roundRect(x0, yOf(b.pitch + moved(b)) - tallest / 2, Math.max(3, x1 - x0), tallest, 4);
			g.fill();
		}
		g.globalAlpha = 1;
		for (const clip of clips) {
			const h = heard[pathOf(clip)];
			if (!h) continue;
			const dragged = drag ? blocks.filter((b) => b.clip.id === clip.id && drag!.ids.includes(b.id)) : [];
			const stretches = lineIn(model, clip, h, width, (at) => (shiftAt(clip.tune, at) + (dragged.some((b) => at >= b.from && at < b.to) ? drag!.cents : 0)) / 100);
			drawLine(g, scale, stretches, colors);
		}
		g.restore();
	}

	function drawCloud(g: CanvasRenderingContext2D, colors: Colors) {
		// Rows: the black keys darker, the notes of the key lighter.
		for (let p = Math.floor(pitchAt(height)); p <= upper + 1; p++) {
			const y = yOf(p + 0.5);
			const c = ((p % 12) + 12) % 12;
			const inKey = key && nearestInKey(p, key) === p;
			g.globalAlpha = key ? (inKey ? 0.07 : 0) : [1, 3, 6, 8, 10].includes(c) ? 0 : 0.05;
			g.fillStyle = colors.fg;
			g.fillRect(0, y, width, tall);
			g.globalAlpha = c === 0 ? 0.9 : 0.35;
			g.fillStyle = colors.border;
			g.fillRect(0, Math.round(y + tall), width, 1);
		}
		g.globalAlpha = 1;
		drawGrid(g, model, width, height, colors.border);
		g.textBaseline = 'middle';
		g.save();
		g.beginPath();
		g.rect(0, CHORDS, width, height - CHORDS);
		g.clip();
		// Everything that sounds, faintly, each stretch at the pitch it is tuned to.
		if (behind) {
			g.globalAlpha = 0.35;
			for (const clip of clips) {
				const data = spectra[pathOf(clip)];
				if (!data) continue;
				const edges = [...new Set([clip.in, clip.out, ...(clip.tune ?? []).flatMap((s) => [s.from, s.to])])].filter((t) => t >= clip.in && t <= clip.out).sort((a, b) => a - b);
				for (let i = 1; i < edges.length; i++) {
					const by = shiftAt(clip.tune, (edges[i - 1]! + edges[i]!) / 2) / 100;
					const high = yOf(pitchOf(SPECTRUM_HIGH, a4) + by);
					drawSpectrum(g, { model, clip, width, height, colors }, data, [xOf(model, lineTime(clip, edges[i - 1]!)), xOf(model, lineTime(clip, edges[i]!))], high, yOf(pitchOf(SPECTRUM_LOW, a4) + by) - high);
				}
			}
			g.globalAlpha = 1;
		}
		for (const b of blocks) {
			if (b.kind !== 'note') continue;
			const [x0, x1] = xs(b);
			if (x1 < 0 || x0 > width) continue;
			const pitch = b.pitch + moved(b);
			const y = yOf(pitch);
			if (y < 0 || y > height + tall) continue;
			const on = chosen.includes(b.id);
			const off = Math.abs(pitch - Math.round(pitch));
			// In tune: the accent colour. The further off, the more it turns to red.
			g.fillStyle = `color-mix(in oklab, ${colors.accent}, ${colors.danger} ${Math.round(Math.max(0, off - 0.05) * 160)}%)`;
			g.globalAlpha = 0.22;
			g.beginPath();
			g.roundRect(x0, y - tall / 2 + 1, Math.max(3, x1 - x0), tall - 2, 4);
			g.fill();
			// The wave of this stretch inside its note.
			g.globalAlpha = 0.95;
			const data = samples[pathOf(b.clip)];
			if (data) {
				const loudest = Math.max(0.02, b.loudness * 0.6);
				for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, x1); x++) {
					const from = Math.floor(fileTime(b.clip, timeOf(model, x)) * NOTE_RATE);
					const to = Math.max(from + 1, Math.floor(fileTime(b.clip, timeOf(model, x + 1)) * NOTE_RATE));
					let peak = 0;
					for (let i = from, step = Math.max(1, (to - from) >> 6); i < to; i += step) peak = Math.max(peak, Math.abs(data[i] ?? 0));
					const h = Math.max(2, Math.min(1, peak / loudest) * (tall - 4));
					g.fillRect(x, y - h / 2, 1, h);
				}
			}
			g.globalAlpha = 1;
			if (on) {
				g.strokeStyle = colors.fg;
				g.lineWidth = 1.5;
				g.stroke();
			}
			// The pitch itself, which wavers.
			const curve = heard[pathOf(b.clip)]!.curve;
			g.strokeStyle = colors.fg;
			g.lineWidth = 1;
			g.beginPath();
			let open = false;
			for (let i = Math.ceil(b.from / HOP); i < b.to / HOP; i++) {
				const p = curve[i] ?? 0;
				if (!p) {
					open = false;
					continue;
				}
				const x = xOf(model, lineTime(b.clip, i * HOP));
				const at = yOf(p + shiftAt(b.clip.tune, i * HOP) / 100 + moved(b));
				if (open) g.lineTo(x, at);
				else g.moveTo(x, at);
				open = true;
			}
			g.stroke();
			if (x1 - x0 > 30 && tall >= 14) {
				g.fillStyle = colors.fg;
				g.font = `600 10px ${colors.font}`;
				g.fillText(noteName(pitch, naming), x0 + 3, y - tall / 2 - 5);
			}
		}
		g.restore();
	}

	function drawChords(g: CanvasRenderingContext2D, colors: Colors) {
		g.textBaseline = 'middle';
		g.fillStyle = colors.bg;
		g.fillRect(0, 0, width, CHORDS);
		g.fillStyle = colors.border;
		g.fillRect(0, CHORDS - 1, width, 1);
		g.font = `600 12px ${colors.font}`;
		for (const b of blocks) {
			if (b.kind !== 'chord') continue;
			const [x0, x1] = xs(b);
			if (x1 < 0 || x0 > width) continue;
			const by = Math.max(-4, Math.min(4, -moved(b)));
			g.globalAlpha = chosen.includes(b.id) ? 0.55 : 0.25;
			g.fillStyle = colors.accent;
			g.beginPath();
			g.roundRect(x0 + 1, 3 + by, Math.max(2, x1 - x0 - 2), CHORDS - 8, 4);
			g.fill();
			g.globalAlpha = 1;
			g.fillStyle = colors.fg;
			if (x1 - x0 > 22) {
				g.save();
				g.beginPath();
				g.rect(x0, 0, x1 - x0 - 2, CHORDS);
				g.clip();
				g.fillText(chordName({ root: Math.round(b.pitch + moved(b)), minor: b.minor }, naming), Math.max(x0, 0) + 7, CHORDS / 2);
				g.restore();
			}
		}
	}

	function hit(x: number, y: number): Block | undefined {
		return blocks.findLast((b) => {
			const [x0, x1] = xs(b);
			if (x < x0 || x > Math.max(x1, x0 + 4)) return false;
			return b.kind === 'chord' ? y < CHORDS : y >= CHORDS && Math.abs(y - yOf(b.pitch)) <= Math.max(6, step / 2);
		});
	}
	const local = (event: MouseEvent) => {
		const box = canvas!.getBoundingClientRect();
		return { x: event.clientX - box.left, y: event.clientY - box.top };
	};

	function ondown(event: PointerEvent) {
		if (event.button !== 0) return;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		model.focusTimeline?.();
		const { x, y } = local(event);
		const block = hit(x, y);
		if (!block) {
			if (!event.ctrlKey && !event.shiftKey) chosen = [];
			scrubbing = true;
			model.time = Math.min(model.length, timeOf(model, x));
			return;
		}
		if (event.ctrlKey || event.metaKey) {
			chosen = chosen.includes(block.id) ? chosen.filter((id) => id !== block.id) : [...chosen, block.id];
			return;
		}
		if (!chosen.includes(block.id)) chosen = [block.id];
		drag = { y: event.clientY, ids: chosen, main: block, cents: 0, moved: false };
	}

	function onmove(event: PointerEvent) {
		hover = local(event);
		if (scrubbing) model.time = Math.min(model.length, timeOf(model, hover.x));
		if (!drag) return;
		const by = (drag.y - event.clientY) / step;
		if (!drag.moved && Math.abs(drag.y - event.clientY) < 3) return;
		const { main } = drag;
		const free = event.shiftKey || snapping === 'free';
		// A chord keeps its own small deviation; a note lands on the note itself.
		const target = free ? main.pitch + by : main.kind === 'chord' ? main.pitch + Math.round(by) : nearestInKey(main.pitch + by, snapping === 'key' ? key : undefined);
		const cents = Math.round(Math.max(-2400, Math.min(2400, (target - main.pitch) * 100)));
		drag = { ...drag, cents, moved: true };
		// The root of a chord near middle C.
		sing(main.kind === 'chord' ? 60 + ((((main.pitch + cents / 100) % 12) + 12) % 12) : main.pitch + cents / 100);
	}

	function onup() {
		scrubbing = false;
		if (drag?.cents) {
			const { ids, cents } = drag;
			let project: Project = model.project;
			for (const b of blocks) if (ids.includes(b.id)) project = tuneBy(project, b.clip.id, b.from, b.to, cents);
			model.apply(project, 'Tune');
		}
		drag = undefined;
		hush();
	}

	/** Double-click: as recorded. */
	function ondblclick(event: MouseEvent) {
		const { x, y } = local(event);
		const b = hit(x, y);
		if (b) model.apply(setTune(model.project, b.clip.id, [{ from: b.from, to: b.to, cents: 0 }]), 'Undo Tuning of Note');
	}

	function onwheel(event: WheelEvent) {
		event.preventDefault();
		const { x, y } = local(event);
		if (curved) {
			if (x >= 0) wheel(model, event, x, app.settings.get('audio.wheelZoom'));
			return;
		}
		if (event.altKey) {
			const at = pitchAt(y);
			tall = Math.min(48, Math.max(8, tall * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
			top = at + (y - CHORDS) / tall;
			return;
		}
		// Over the note names, or with Ctrl when the wheel zooms, it goes up and down.
		const zooms = app.settings.get('audio.wheelZoom');
		const vertical = x < 0 || (zooms ? event.ctrlKey || event.metaKey : false);
		if (vertical || !wheel(model, event, x, zooms)) top = Math.min(120, Math.max(12 + height / tall, upper - Math.sign(event.deltaY) * 2));
	}

	// Which note one is on while dragging, to hear.
	let tone: { context: AudioContext; node: OscillatorNode; gain: GainNode } | undefined;
	function sing(pitch: number) {
		if (!app.settings.get('audio.hearDrag')) return;
		if (!tone) {
			const context = new AudioContext();
			const gain = new GainNode(context, { gain: 0 });
			const node = new OscillatorNode(context, { type: 'triangle' });
			node.connect(gain).connect(context.destination);
			node.start();
			tone = { context, node, gain };
		}
		tone.gain.gain.setTargetAtTime(0.1, tone.context.currentTime, 0.01);
		tone.node.frequency.setTargetAtTime(frequencyOf(pitch, a4), tone.context.currentTime, 0.01);
	}
	const hush = () => tone?.gain.gain.setTargetAtTime(0, tone.context.currentTime, 0.03);
	onDestroy(() => void tone?.context.close());

	/** Every note (or the chosen ones) to the nearest one. */
	function tuneAll() {
		let project = model.project;
		const some = blocks.some((b) => b.kind === 'note' && chosen.includes(b.id));
		for (const b of blocks) {
			if (b.kind !== 'note' || (some && !chosen.includes(b.id))) continue;
			const cents = Math.round((nearestInKey(b.pitch, snapping === 'key' ? key : undefined) - b.pitch) * 100);
			if (Math.abs(cents) > 2) project = tuneBy(project, b.clip.id, b.from, b.to, cents);
		}
		if (project === model.project) app.notifications.info('Every note is in tune already');
		else model.apply(project, 'Tune Notes');
	}
	const ids = $derived(clips.map((c) => c.id));
	const tuned = $derived(clips.some((c) => c.tune));
	const reset = () => model.apply({ ...model.project, clips: model.project.clips.map((c) => (ids.includes(c.id) ? { ...c, tune: undefined } : c)) }, 'Undo All Tuning');

	/** Pitch at the playhead, for the lit row. */
	const now = $derived.by(() => {
		const clip = clips.find((c) => model.time >= c.start && model.time < clipEnd(c));
		const t = clip && fileTime(clip, model.time);
		const pitch = clip && heard[pathOf(clip)]?.[curved ? 'line' : 'curve'][Math.round(t! / HOP)];
		return pitch ? pitch + shiftAt(clip.tune, t!) / 100 : undefined;
	});
	const pointed = $derived(hover && !drag ? hit(hover.x, hover.y) : undefined);
	const say = $derived.by(() => {
		const b = drag?.main ?? pointed;
		if (!b) return curved && hover && hover.y > CHORDS && !drag ? heardAt(hover.x) : undefined;
		const pitch = b.pitch + (drag ? drag.cents / 100 : 0);
		const name = b.kind === 'chord' ? chordName({ root: Math.round(pitch), minor: b.minor }, naming) : noteName(pitch, naming);
		const off = b.kind === 'note' ? Math.round((pitch - Math.round(pitch)) * 100) : 0;
		const by = drag?.cents ? t(` (${drag.cents > 0 ? '+' : ''}${drag.cents / 100} semitones)`) : '';
		return `${name}${curved && b.kind === 'note' ? ` · ${hertzOf(pitch)}` : ''}${off ? ` ${off > 0 ? '+' : ''}${off} cents` : ''}${by}`;
	});
	const hertzOf = (pitch: number) => `${Math.round(frequencyOf(pitch, a4))} Hz`;
	/** The pitch of the line above or below the pointer. */
	function heardAt(x: number): string | undefined {
		const time = timeOf(model, x);
		const clip = clips.find((c) => time >= c.start && time < clipEnd(c));
		if (!clip) return undefined;
		const at = fileTime(clip, time);
		const pitch = heard[pathOf(clip)]?.line[Math.round(at / HOP)];
		if (!pitch) return undefined;
		const tunedPitch = pitch + shiftAt(clip.tune, at) / 100;
		return `${noteName(tunedPitch, naming)} · ${hertzOf(tunedPitch)}`;
	}
	const lined = $derived(curved && paths.some((p) => heard[p]?.line.some(Boolean)));
	const rows = $derived(Array.from({ length: Math.ceil((height - CHORDS) / tall) + 1 }, (_, i) => Math.floor(upper) - i));
	/** On low rows fewer names: without the sharps, then only A, C, E and G. */
	const fits = (p: number) => step >= 11 || (step >= 9 ? !isBlack(p) : [0, 4, 7, 9].includes(p % 12));
	const labelled = (p: number) => tall >= 13 || ((p % 12) + 12) % 12 === 0;
</script>

<div class="notes">
	<HideableGroup group="audio.tuning" label="Tuning">
		<div class="tools">
			<Hideable id="audio.tuning.snap" label="Where Notes Land">
				<label>Dragging goes to
					<Select small label="Snap to" value={snapping} options={choices<string>({ notes: 'any note', key: 'notes of the key', free: 'any pitch' })} onchange={(v) => app.settings.set('audio.tuneSnap', v)} />
				</label>
			</Hideable>
			<Hideable id="audio.tuning.key" label="Key">
				<label>Key
					<Select
				small
				label="Key"
				bind:value={picked}
				options={[
					{ value: '', label: found ? `${className(found.root, naming)} ${found.minor ? 'minor' : 'major'} (heard)` : 'Not heard' },
					...Array.from({ length: 12 }, (_, r) => [
						{ value: `${r} `, label: `${className(r, naming)} major` },
						{ value: `${r} m`, label: `${className(r, naming)} minor` }
					]).flat()
				]}
			/>
				</label>
			</Hideable>
			<Hideable id="audio.tuning.all" label="Tune All">
				<button type="button" disabled={!ready} title="Moves every note, or the chosen ones, to the nearest note" onclick={tuneAll}>{chosen.some((c) => c.includes(':note:')) ? 'Tune Chosen' : 'Tune All'}</button>
			</Hideable>
			<Hideable id="audio.tuning.transpose" label="Whole Sound Up and Down">
				<button type="button" title="The whole sound a semitone lower" onclick={() => model.apply(transpose(model.project, ids, -100), 'Transpose Down')}>−1</button>
				<button type="button" title="The whole sound a semitone higher" onclick={() => model.apply(transpose(model.project, ids, 100), 'Transpose Up')}>+1</button>
			</Hideable>
			<Hideable id="audio.tuning.reset" label="As Recorded">
				<button type="button" disabled={!tuned} title="Undoes all tuning" onclick={reset}>As Recorded</button>
			</Hideable>
			<Hideable id="audio.tuning.view" label="Curve or Cloud">
				<span class="switch" role="group" aria-label="Notes view">
					<button type="button" aria-pressed={curved} title="The pitch as one line over time" onclick={() => app.settings.set('audio.notesView', 'curve')}>Curve</button>
					<button type="button" aria-pressed={!curved} title="Everything that sounds, with each note as a block at its own height" onclick={() => app.settings.set('audio.notesView', 'cloud')}>Cloud</button>
				</span>
			</Hideable>
			{#if curved}
				<Hideable id="audio.tuning.scale" label="Notes or Hertz">
					<span class="switch" role="group" aria-label="Beside the curve">
						<button type="button" aria-pressed={!hertz} title="Notes from A up to G♯, with every octave on the same rows" onclick={() => app.settings.set('audio.notesScale', 'notes')}>Notes</button>
						<button type="button" aria-pressed={hertz} title="The real frequency in hertz" onclick={() => app.settings.set('audio.notesScale', 'hertz')}>Hz</button>
					</span>
				</Hideable>
			{/if}
			{#if curved}<span class="hint">Drag the line or a chord up or down. Shift: any pitch. Double-click: as recorded. Where the line is faint, several sounds play at once and it follows the one that stands out.</span>
			{:else}<span class="hint">Drag a note or chord up or down. Shift: any pitch. Double-click: as recorded. Wheel over the note names (or with Ctrl): higher and lower notes. Alt and wheel: taller rows.</span>{/if}
		</div>
	</HideableGroup>
	<div class="body">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="gutter" {onwheel} style:width="{model.headerWidth}px">
			<span class="chords">Chords</span>
			<div class="keys">
				{#if curved && hertz}
					{#each hertzLines(scale, a4) as f (f)}<span class="hertz" style:top="{yOf(pitchOf(f, a4)) - CHORDS}px">{f} Hz</span>{/each}
				{:else if curved}
					{#each OCTAVE as p (p)}
						<span class:black={isBlack(p)} class:now={now !== undefined && className(now) === className(p)} style:top="{yOf(p) - step / 2 - CHORDS}px" style:height="{step}px">{fits(p) ? className(p, naming) : ''}</span>
					{/each}
				{:else}{#each rows as p (p)}
					<span
						class:black={[1, 3, 6, 8, 10].includes(((p % 12) + 12) % 12)}
						class:now={now !== undefined && Math.round(now) === p}
						style:top="{yOf(p + 0.5) - CHORDS}px"
						style:height="{tall}px">{labelled(p) ? noteName(p, naming) : ''}</span
					>
				{/each}{/if}
			</div>
		</div>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="area"
			class:grab={!!pointed || !!drag}
			bind:clientWidth={width}
			bind:clientHeight={height}
			onpointerdown={ondown}
			onpointermove={onmove}
			onpointerup={onup}
			onpointercancel={() => ((drag = undefined), (scrubbing = false), hush())}
			onpointerleave={() => (hover = undefined)}
			{ondblclick}
			{onwheel}
		>
			<canvas bind:this={canvas} style:width="{width}px" style:height="{height}px"></canvas>
			<div class="playhead" style:left="{xOf(model, model.time)}px"></div>
			{#if now !== undefined && yOf(now) > CHORDS}<div class="dot" style:left="{xOf(model, model.time)}px" style:top="{yOf(now)}px"></div>{/if}
			{#if say && hover}<span class="say" style:left="{Math.min(width - 150, hover.x + 14)}px" style:top="{Math.min(height - 24, hover.y + 14)}px">{say}</span>{/if}
			{#if failed}<p>This sound cannot be read here, so its notes are not known.</p>
			{:else if !ready && paths.length}<p>Listening for notes and chords…</p>
			{:else if paths.length && !blocks.length && !lined}<p>No clear notes were heard.</p>
			{:else if paths.length && !lined && !blocks.some((b) => b.kind === 'note')}<p class="low">Several notes sound at once here. Drag the chords in the row above to tune them.</p>{/if}
		</div>
	</div>
</div>

<style>
	.notes {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		min-height: 0;
		font-size: var(--cc-font-size-xs);
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
		padding: 3px var(--cc-space-2);
		color: var(--cc-fg-muted);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.tools button {
		height: 22px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	.tools button:not(:disabled) {
		cursor: pointer;
	}
	.tools button:disabled {
		opacity: 0.5;
	}
	.switch {
		display: inline-flex;
	}
	.switch button:first-child {
		border-radius: var(--cc-radius-sm) 0 0 var(--cc-radius-sm);
	}
	.switch button:last-child {
		margin-left: -1px;
		border-radius: 0 var(--cc-radius-sm) var(--cc-radius-sm) 0;
	}
	.switch button[aria-pressed='true'] {
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}
	.hint {
		color: var(--cc-fg-subtle);
	}
	.body {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.gutter {
		position: relative;
		display: flex;
		flex: none;
		flex-direction: column;
		box-sizing: border-box;
		overflow: hidden;
		border-right: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
		color: var(--cc-fg-muted);
	}
	.chords {
		height: 26px;
		box-sizing: border-box;
		padding: 5px 6px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		text-align: right;
	}
	.keys {
		position: relative;
		flex: 1;
		overflow: hidden;
	}
	.keys span {
		position: absolute;
		left: 0;
		right: 0;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		box-sizing: border-box;
		padding-right: 6px;
		border-bottom: 1px solid color-mix(in srgb, var(--cc-border) 50%, transparent);
	}
	.keys .hertz {
		border: none;
		transform: translateY(-50%);
		font-variant-numeric: tabular-nums;
	}
	.keys .black {
		background: color-mix(in srgb, var(--cc-fg) 9%, transparent);
	}
	.keys .now {
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
		font-weight: 600;
	}
	.area {
		position: relative;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		touch-action: none;
	}
	.grab {
		cursor: ns-resize;
	}
	canvas {
		position: absolute;
		inset: 0;
	}
	.playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 1px;
		background: var(--cc-danger);
		pointer-events: none;
	}
	.dot {
		position: absolute;
		width: 9px;
		height: 9px;
		margin: -5px 0 0 -4px;
		border-radius: 50%;
		background: var(--cc-danger);
		box-shadow: 0 0 0 2px var(--cc-bg-editor);
		pointer-events: none;
	}
	.say {
		position: absolute;
		padding: 2px 6px;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		box-shadow: var(--cc-shadow);
		color: var(--cc-fg);
		font-weight: 600;
		white-space: nowrap;
		pointer-events: none;
	}
	p {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		color: var(--cc-fg-muted);
		pointer-events: none;
	}
	.low {
		align-items: end;
		padding-bottom: 8px;
	}
</style>
