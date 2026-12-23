<script lang="ts">
	import Headphones from '@lucide/svelte/icons/headphones';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import SkipBack from '@lucide/svelte/icons/skip-back';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import { onDestroy, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage, readBytes } from '#lib/app/native-project.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { INSTRUMENTS, noteName, readMidi, type Song } from './midi';
	import { Player } from './synth';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const path = untrack(() => editor.document.resource!);
	const KEYS = 46;
	const RULER = 18;

	let song = $state.raw<Song>();
	let error = $state<string>();
	let player: Player | undefined;
	let playing = $state(false);
	let time = $state(0);
	let speed = $state('1');
	let muted = $state<boolean[]>([]);
	let solo = $state<boolean[]>([]);
	/** Pixels a second, and seconds at the left side. */
	let zoom = $state(100);
	let left = $state(0);
	let width = $state(0);
	let height = $state(0);
	let canvas = $state<HTMLCanvasElement>();
	let host = $state<HTMLElement>();
	let hover = $state('');

	void (async () => {
		try {
			const read = readMidi(new Uint8Array(await readBytes(path)));
			player = new Player(read, () => ((playing = false), (time = 0), (left = 0)));
			player.volume = app.settings.get('midi.volume') / 100;
			player.silent = (p) => (solo.some(Boolean) ? !solo[p] : !!muted[p]);
			muted = read.parts.map(() => false);
			solo = read.parts.map(() => false);
			song = read;
		} catch (e) {
			error = nativeErrorMessage(e);
		}
	})();
	onDestroy(() => player?.dispose());
	$effect(() => {
		const volume = app.settings.get('midi.volume') / 100;
		if (player) player.volume = volume;
	});

	/** Lowest and highest key that is used, with some room. */
	const range = $derived.by(() => {
		let [low, high] = [127, 0];
		for (const part of song?.parts ?? []) for (const n of part.notes) [low, high] = [Math.min(low, n.pitch), Math.max(high, n.pitch)];
		return high < low ? ([48, 72] as const) : ([Math.max(0, low - 2), Math.min(127, Math.max(high + 2, low + 22))] as const);
	});
	const rows = $derived(range[1] - range[0] + 1);
	const colour = (p: number) => `hsl(${(p * 137.5 + 205) % 360} 65% 58%)`;
	const heard = (p: number) => (solo.some(Boolean) ? !!solo[p] : !muted[p]);
	const most = $derived(Math.max(0, (song?.length ?? 0) + 1 - (width - KEYS) / zoom));

	async function toggle() {
		if (!player) return;
		if (playing) player.pause();
		else {
			try {
				await player.play();
			} catch (e) {
				return void app.notifications.error('No sound can be played', nativeErrorMessage(e));
			}
		}
		playing = player.playing;
		time = player.time;
	}
	function seek(to: number) {
		player?.seek(to);
		time = player?.time ?? 0;
	}
	$effect(() => {
		if (!playing) return;
		let frame = 0;
		const step = () => {
			time = player!.time;
			if (app.settings.get('midi.follow')) {
				const x = (time - left) * zoom;
				if (x > (width - KEYS) * 0.75 || x < 0) left = Math.max(0, Math.min(most, time - ((width - KEYS) * 0.25) / zoom));
			}
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
	});

	const black = (pitch: number) => [1, 3, 6, 8, 10].includes(pitch % 12);
	$effect(() => {
		const c = canvas?.getContext('2d');
		if (!c || !canvas || !song || !width || !height) return;
		const scale = devicePixelRatio || 1;
		if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
			canvas.width = Math.round(width * scale);
			canvas.height = Math.round(height * scale);
		}
		const style = getComputedStyle(canvas);
		const [fg, line, bg, accent] = ['--cc-fg-subtle', '--cc-border', '--cc-bg-editor', '--cc-accent'].map((n) => style.getPropertyValue(n).trim() || '#888') as [string, string, string, string];
		c.setTransform(scale, 0, 0, scale, 0, 0);
		c.fillStyle = bg;
		c.fillRect(0, 0, width, height);
		const row = (height - RULER) / rows;
		const y = (pitch: number) => RULER + (range[1] - pitch) * row;
		const x = (at: number) => KEYS + (at - left) * zoom;
		for (let p = range[0]; p <= range[1]; p++) {
			if (black(p)) {
				c.globalAlpha = 0.35;
				c.fillStyle = line;
				c.fillRect(KEYS, y(p), width, row);
				c.globalAlpha = 1;
			}
			if (p % 12 === 0) {
				c.fillStyle = line;
				c.fillRect(KEYS, y(p) + row, width, 1);
			}
		}
		c.font = '10px sans-serif';
		c.textBaseline = 'middle';
		let last = -100;
		song.bars.forEach((at, i) => {
			const px = x(at);
			if (px < KEYS || px > width || px - last < 5) return;
			c.fillStyle = line;
			c.fillRect(px, RULER, 1, height);
			if (px - last >= 30 || last < 0) {
				c.fillStyle = fg;
				c.fillText(String(i + 1), px + 3, RULER / 2);
				last = px;
			}
		});
		const right = left + (width - KEYS) / zoom;
		song.parts.forEach((part, p) => {
			const on = heard(p);
			c.fillStyle = colour(p);
			for (const n of part.notes) {
				if (n.start > right) break;
				if (n.end < left) continue;
				const from = Math.max(KEYS, x(n.start));
				c.globalAlpha = (on ? 0.45 + n.volume * 0.55 : 0.12) * (on && n.start <= time && n.end > time && playing ? 1.4 : 1);
				c.fillRect(from, y(n.pitch) + 0.5, Math.max(2, x(n.end) - from - 1), Math.max(1.5, row - 1));
			}
		});
		c.globalAlpha = 1;
		for (let p = range[0]; p <= range[1]; p++) {
			c.fillStyle = black(p) ? '#222' : '#f4f4f4';
			c.fillRect(0, y(p), KEYS - 2, Math.max(1, row - 0.5));
			if (p % 12 === 0 && row >= 6) {
				c.fillStyle = '#333';
				c.fillText(noteName(p), KEYS - 24, y(p) + row / 2);
			}
		}
		const head = x(time);
		if (head >= KEYS) {
			c.fillStyle = accent;
			c.fillRect(head - 1, 0, 2, height);
		}
	});

	function wheel(event: WheelEvent) {
		event.preventDefault();
		if (event.ctrlKey || event.metaKey) {
			const at = Math.max(0, event.offsetX - KEYS);
			const under = left + at / zoom;
			zoom = Math.min(2000, Math.max(4, zoom * Math.exp(-event.deltaY / 400)));
			left = Math.max(0, Math.min(most, under - at / zoom));
		} else left = Math.max(0, Math.min(most, left + (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) / zoom));
	}
	/** Dragging moves the view, a click without moving goes there. */
	let grabbed: { x: number; left: number; moved: boolean } | undefined;
	function down(event: PointerEvent) {
		if (event.button !== 0) return;
		(event.currentTarget as Element).setPointerCapture(event.pointerId);
		grabbed = { x: event.clientX, left, moved: false };
	}
	function move(event: PointerEvent) {
		if (grabbed) {
			const by = event.clientX - grabbed.x;
			if (Math.abs(by) > 4) grabbed.moved = true;
			if (grabbed.moved) left = Math.max(0, Math.min(most, grabbed.left - by / zoom));
			return;
		}
		const at = left + (event.offsetX - KEYS) / zoom;
		const pitch = range[1] - Math.floor((event.offsetY - RULER) / ((height - RULER) / rows));
		const part = song?.parts.find((p) => p.notes.some((n) => n.pitch === pitch && n.start <= at && n.end >= at));
		hover = event.offsetY < RULER ? '' : `${noteName(Math.max(0, pitch))}${part ? ` · ${part.name}` : ''}`;
	}
	function up(event: PointerEvent) {
		if (grabbed && !grabbed.moved) seek(left + (event.offsetX - KEYS) / zoom);
		grabbed = undefined;
	}
	function key(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey || event.target !== host) return;
		if (event.key === ' ') void toggle();
		else if (event.key === 'ArrowLeft') seek(time - 5);
		else if (event.key === 'ArrowRight') seek(time + 5);
		else if (event.key === 'Home') ((left = 0), seek(0));
		else return;
		event.preventDefault();
		event.stopPropagation();
	}
	const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
	const word = $derived(song?.words.length ? song.words.filter((w) => w.at <= time).slice(-12).map((w) => w.text).join('').split(/[\\/\r\n]/).at(-1) : '');
</script>

{#if error}<EmptyState title="The file cannot be played">{error}</EmptyState>
{:else if song}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div class="midi" role="group" aria-label="MIDI player" tabindex="0" bind:this={host} onkeydown={key} {@attach (el: HTMLElement) => el.focus({ preventScroll: true })}>
		<HideableGroup group="midi.toolbar" label="MIDI Toolbar">
			<div class="bar">
				<IconButton icon={SkipBack} size={16} label="To the Start" onclick={() => ((left = 0), seek(0))} />
				<IconButton icon={playing ? Pause : Play} size={18} label={playing ? 'Pause' : 'Play'} shortcut="Space" onclick={toggle} />
				<span class="time">{clock(time)} / {clock(song.length)}</span>
				<input type="range" class="seek" min="0" max={song.length} step="any" value={time} aria-label="Place in the song" oninput={(e) => seek(Number(e.currentTarget.value))} />
				<Hideable id="midi.speed" label="Speed"><Select small label="Speed" value={speed} onchange={(v) => ((speed = v), player?.setSpeed(Number(v)))} options={['0.5', '0.75', '1', '1.25', '1.5', '2'].map((v) => ({ value: v, label: `${v}×` }))} /></Hideable>
				<Hideable id="midi.volume" label="Volume"><label class="group"><Volume2 size={15} /><input type="range" min="0" max="100" value={app.settings.get('midi.volume')} aria-label="Volume" onchange={(e) => app.settings.set('midi.volume', Number(e.currentTarget.value))} /></label></Hideable>
				<Hideable id="midi.zoom" label="Zoom"><span class="group"><IconButton icon={ZoomOut} size={15} label="Zoom Out" onclick={() => (zoom = Math.max(4, zoom / 1.4))} /><IconButton icon={ZoomIn} size={15} label="Zoom In" onclick={() => (zoom = Math.min(2000, zoom * 1.4))} /></span></Hideable>
			</div>
		</HideableGroup>
		<div class="main">
			<ul aria-label="Instruments">
				{#each song.parts as part, p (part)}
					<li class:off={!heard(p)}>
						<i style:background={colour(p)}></i>
						<span class="name" title={part.name}>{part.name}<small>{part.drums ? 'Drums' : INSTRUMENTS[part.program]} · {part.notes.length} notes</small></span>
						<IconButton icon={Headphones} size={14} label="Hear Only This" active={solo[p]} onclick={() => ((solo[p] = !solo[p]), player?.hush())} />
						<IconButton icon={VolumeX} size={14} label="Mute" active={muted[p]} onclick={() => ((muted[p] = !muted[p]), player?.hush())} />
					</li>
				{:else}<li>There are no notes in this file</li>{/each}
			</ul>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="roll" bind:clientWidth={width} bind:clientHeight={height}>
				<canvas bind:this={canvas} onwheel={wheel} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (grabbed = undefined)} onpointerleave={() => (hover = '')}></canvas>
			</div>
		</div>
		<footer><span>{song.bpm} beats a minute</span><span class="word">{word}</span><span>{hover}</span></footer>
	</div>
{/if}

<style>
	.midi {
		display: flex;
		flex-direction: column;
		height: 100%;
		outline: none;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.bar,
	footer {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		padding: 4px 8px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	footer {
		gap: 16px;
		border-top: var(--cc-border-width) solid var(--cc-border);
		border-bottom: none;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.word {
		flex: 1;
		overflow: hidden;
		color: var(--cc-fg);
		text-align: center;
		white-space: nowrap;
	}
	.group {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.group input {
		width: 80px;
	}
	input {
		accent-color: var(--cc-accent);
	}
	.seek {
		flex: 1;
		min-width: 80px;
	}
	.time {
		font-variant-numeric: tabular-nums;
	}
	.main {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	ul {
		flex: none;
		width: 230px;
		margin: 0;
		padding: 4px 0;
		overflow: auto;
		border-right: var(--cc-border-width) solid var(--cc-border);
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 3px 6px 3px 10px;
	}
	li.off .name {
		opacity: 0.5;
	}
	li i {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	small {
		display: block;
		overflow: hidden;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		text-overflow: ellipsis;
	}
	.roll {
		position: relative;
		flex: 1;
		min-width: 0;
		overflow: hidden;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		touch-action: none;
	}
	@media (max-width: 640px) {
		.main {
			flex-direction: column-reverse;
		}
		ul {
			width: auto;
			max-height: 35%;
			border-right: none;
		}
	}
</style>
