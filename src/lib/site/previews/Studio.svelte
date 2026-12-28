<script lang="ts">
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Scissors from '@lucide/svelte/icons/scissors';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Blocks from './Blocks.svelte';
	import Picture from './Picture.svelte';

	let { id }: { id: string } = $props();

	/** Where the pointer is in a drawing, in its own units. */
	function at(event: PointerEvent, w: number, h: number) {
		const box = (event.currentTarget as Element).getBoundingClientRect();
		return { x: Math.max(0, Math.min(w, ((event.clientX - box.left) / box.width) * w)), y: Math.max(0, Math.min(h, ((event.clientY - box.top) / box.height) * h)) };
	}
	const hold = (event: PointerEvent) => (event.currentTarget as Element).setPointerCapture(event.pointerId);

	// image
	let layers = $state({ Balloon: true, Land: true, Sky: true });
	let hue = $state(0);
	let bright = $state(100);
	let ink = $state('#ffffff');
	let strokes = $state<{ color: string; points: string }[]>([]);
	let painting = $state(false);

	// compare
	let line = $state(50);
	let marks = $state(false);

	// vector
	let points = $state([
		{ x: 60, y: 130 },
		{ x: 110, y: 30 },
		{ x: 210, y: 170 },
		{ x: 260, y: 70 }
	]);
	let held = $state(-1);
	const path = $derived(`M${points[0]!.x} ${points[0]!.y} C${points[1]!.x} ${points[1]!.y} ${points[2]!.x} ${points[2]!.y} ${points[3]!.x} ${points[3]!.y}`);

	// icons
	let letter = $state('C');
	let tint = $state('#7c6cf5');
	let round = $state(22);

	// video
	let clips = $state([
		{ id: 1, from: 0, to: 40, hue: 0 },
		{ id: 2, from: 40, to: 70, hue: 120 },
		{ id: 3, from: 70, to: 100, hue: 220 }
	]);
	let chosen = $state(1);
	let time = $state(12);
	let playing = $state(false);
	const now = $derived(clips.find((c) => time >= c.from && time < c.to));
	$effect(() => {
		if (!playing) return;
		const t = setInterval(() => (time = time >= 100 ? 0 : time + 0.5), 50);
		return () => clearInterval(t);
	});
	function cut() {
		const c = now;
		if (!c || time - c.from < 2 || c.to - time < 2) return;
		const next = Math.max(...clips.map((x) => x.id)) + 1;
		clips = clips.flatMap((x) => (x === c ? [{ ...x, to: time }, { ...x, id: next, from: time }] : [x]));
		chosen = next;
	}

	// sound
	let view = $state<'Waveform' | 'Notes' | 'Spectrum' | 'Loudness'>('Waveform');
	let notes = $state([
		{ x: 10, w: 40, n: 5 },
		{ x: 55, w: 30, n: 7 },
		{ x: 90, w: 60, n: 4 },
		{ x: 155, w: 35, n: 8 },
		{ x: 195, w: 90, n: 6 }
	]);
	let note = $state(-1);
	const NAMES = ['C', 'B', 'A', 'G', 'F', 'E', 'D', 'C', 'B', 'A'];
	const wave = Array.from({ length: 75 }, (_, i) => 8 + Math.abs(Math.sin(i / 3) * Math.cos(i / 11)) * 70);

	// recorder
	let scene = $state('Game');
	let sources = $state({ Screen: true, Camera: true, Title: true });
	let seconds = $state(-1);
	$effect(() => {
		if (seconds < 0) return;
		const t = setTimeout(() => (seconds += 1), 1000);
		return () => clearTimeout(t);
	});

	// model
	let parts = $state({ Head: true, Body: true, Legs: true });
	let texture = $state(true);
	const pig = $derived([
		...(parts.Body ? [{ x: 0, y: 0, z: 0, w: 60, h: 46, d: 90, color: texture ? '#e59a9f' : '#8c93a6' }] : []),
		...(parts.Head ? [{ x: 0, y: -14, z: 62, w: 46, h: 46, d: 40, color: texture ? '#efabae' : '#a3aabb' }, { x: 0, y: -6, z: 86, w: 22, h: 14, d: 8, color: texture ? '#c9747c' : '#777e90' }] : []),
		...(parts.Legs ? [-18, 18].flatMap((x) => [-30, 30].map((z) => ({ x, y: 38, z, w: 18, h: 30, d: 18, color: texture ? '#d4868c' : '#6d7486' }))) : [])
	]);
</script>

{#if id === 'image'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="col canvas"
		onpointerdown={(e) => {
			hold(e);
			const p = at(e, 320, 200);
			strokes.push({ color: ink, points: `${p.x},${p.y} ${p.x + 0.1},${p.y}` });
			painting = true;
		}}
		onpointermove={(e) => {
			if (!painting) return;
			const p = at(e, 320, 200);
			strokes.at(-1)!.points += ` ${p.x},${p.y}`;
		}}
		onpointerup={() => (painting = false)}
		onpointercancel={() => (painting = false)}
	>
		<div class="layer" style="filter: hue-rotate({hue}deg) brightness({bright}%)"><Picture sky={layers.Sky} land={layers.Land} thing={layers.Balloon} /></div>
		<svg class="over" viewBox="0 0 320 200" preserveAspectRatio="none" aria-hidden="true">{#each strokes as s, i (i)}<polyline points={s.points} fill="none" stroke={s.color} stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />{/each}</svg>
	</div>
	<div class="side right col gap">
		<div class="row">{#each ['#ffffff', '#1a1b1f', '#e2558f', '#ffd166'] as c (c)}<button type="button" class="dot" class:on={ink === c} style="background: {c}" aria-label="Brush {c}" onclick={() => (ink = c)}></button>{/each}</div>
		<button type="button" disabled={!strokes.length} onclick={() => strokes.pop()}>Undo stroke</button>
		<div class="list">{#each Object.keys(layers) as (keyof typeof layers)[] as l (l)}<button type="button" onclick={() => (layers[l] = !layers[l])}>{#if layers[l]}<Eye size={14} />{:else}<EyeOff size={14} />{/if}{l}</button>{/each}</div>
		<label>Hue <input type="range" min="0" max="360" bind:value={hue} /></label>
		<label>Light <input type="range" min="40" max="170" bind:value={bright} /></label>
		<button type="button" class="main" onclick={() => (layers = { Balloon: true, Land: !(layers.Land || layers.Sky), Sky: !(layers.Land || layers.Sky) })}>{layers.Land || layers.Sky ? 'Remove background' : 'Put it back'}</button>
	</div>
{:else if id === 'compare'}
	<div class="col">
		<div class="bar"><span class="small">balloon v1</span><button type="button" class="grow" class:on={marks} onclick={() => (marks = !marks)}>Mark differences</button><span class="small">balloon v2</span></div>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="fill stage grab" onpointerdown={(e) => (hold(e), (line = at(e, 100, 1).x))} onpointermove={(e) => e.buttons && (line = at(e, 100, 1).x)}>
			<div class="layer"><Picture at={60} /></div>
			<div class="layer" style="clip-path: inset(0 {100 - line}% 0 0)"><Picture /></div>
			{#if marks}<svg class="over" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="84" y="20" width="132" height="98" fill="none" stroke="#ff4d6d" stroke-width="3" stroke-dasharray="6 4" /></svg>{/if}
			<i class="line" style="left: {line}%"></i>
		</div>
	</div>
{:else if id === 'vector'}
	<div class="col">
		<svg class="draw fill" viewBox="0 0 320 200" role="img" aria-label="A curve with points to drag" onpointermove={(e) => held >= 0 && (points[held] = at(e, 320, 200))} onpointerup={() => (held = -1)} onpointerleave={() => (held = -1)}>
			<path d={path} fill="none" stroke="#7c6cf5" stroke-width="9" stroke-linecap="round" />
			<path d="M{points[0]!.x} {points[0]!.y}L{points[1]!.x} {points[1]!.y}M{points[3]!.x} {points[3]!.y}L{points[2]!.x} {points[2]!.y}" stroke="#98a1b3" stroke-dasharray="4 3" />
			{#each points as p, i (i)}<circle class="grab" role="presentation" cx={p.x} cy={p.y} r="8" fill={i % 3 ? '#22b8a8' : '#fff'} stroke="#15161a" stroke-width="2" onpointerdown={() => (held = i)} />{/each}
		</svg>
		<pre class="bar">&lt;path d="{path.replace(/\d+\.\d+/g, (n) => String(Math.round(+n)))}" /&gt;</pre>
	</div>
{:else if id === 'icons'}
	<div class="side col gap">
		<label>Letter <input class="short" maxlength="2" bind:value={letter} /></label>
		<label>Colour <input type="color" bind:value={tint} /></label>
		<label>Round <input class="short" type="range" min="0" max="50" bind:value={round} /></label>
	</div>
	<div class="col pad gap">
		<div class="row end">{#each [96, 64, 48, 32, 16] as s (s)}<div class="ic"><b style="width: {s}px; height: {s}px; font-size: {s * 0.55}px; border-radius: {round}%; background: linear-gradient(140deg, {tint}, color-mix(in srgb, {tint} 55%, #000))">{letter}</b><span class="dim small">{s}</span></div>{/each}</div>
		<div class="row">{#each ['icon.ico', 'favicon.svg', 'apple-touch-icon.png', 'mipmap-xxhdpi', 'icon.icns'] as f (f)}<span class="chip">{f}</span>{/each}</div>
	</div>
{:else if id === 'video'}
	<div class="col">
		<div class="screen">{#if now}<div class="layer" style="filter: hue-rotate({now.hue}deg)"><Picture at={(time - 20) * 1.4} /></div>{/if}<span class="caption">{now ? `Clip ${now.id}` : ''}</span></div>
		<div class="bar">
			<button type="button" onclick={() => (playing = !playing)}>{#if playing}<Pause size={15} />Pause{:else}<Play size={15} />Play{/if}</button>
			<button type="button" onclick={cut}><Scissors size={15} />Cut here</button>
			<button type="button" disabled={!clips.some((c) => c.id === chosen)} onclick={() => (clips = clips.filter((c) => c.id !== chosen))}><Trash size={15} />Delete clip</button>
			<span class="grow mono">0:{String(Math.floor(time * 0.3)).padStart(2, '0')}</span>
		</div>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="track grab" onpointerdown={(e) => (hold(e), (time = at(e, 99.9, 1).x))} onpointermove={(e) => e.buttons && (time = at(e, 99.9, 1).x)}>
			{#each clips as c (c.id)}<button type="button" class="clip" class:on={chosen === c.id} style="left: {c.from}%; width: calc({c.to - c.from}% - 2px); background: hsl({215 + c.hue} 45% 42%)" onpointerdown={() => (chosen = c.id)}>Clip {c.id}</button>{/each}
			<i class="line" style="left: {time}%"></i>
		</div>
	</div>
{:else if id === 'sound'}
	<div class="col">
		<div class="bar">{#each ['Waveform', 'Notes', 'Spectrum', 'Loudness'] as const as v (v)}<button type="button" class:on={view === v} onclick={() => (view = v)}>{v}</button>{/each}</div>
		<svg class="draw fill" viewBox="0 0 300 200" preserveAspectRatio="none" role="img" aria-label="The sound as {view}" onpointermove={(e) => note >= 0 && (notes[note]!.n = Math.min(9, Math.floor(at(e, 300, 199).y / 20)))} onpointerup={() => (note = -1)} onpointerleave={() => (note = -1)}>
			{#if view === 'Waveform'}{#each wave as h, i (i)}<rect x={i * 4} y={100 - h} width="2.6" height={h * 2} rx="1" fill="#4c8dff" />{/each}
			{:else if view === 'Notes'}
				{#each NAMES as n, i (i)}<rect x="0" y={i * 20} width="300" height="20" fill={i % 2 ? '#1a1b1f' : '#20232b'} /><text x="3" y={i * 20 + 14} fill="#6b7386" font-size="10">{n}</text>{/each}
				{#each notes as n, i (i)}<rect class="grab" role="presentation" x={n.x + 12} y={n.n * 20 + 2} width={n.w - 4} height="16" rx="6" fill="#a78bfa" onpointerdown={() => (note = i)} />{/each}
			{:else if view === 'Spectrum'}{#each wave as h, i (i)}{#each [0, 1, 2, 3, 4, 5, 6, 7] as k (k)}<rect x={i * 4} y={175 - k * 25} width="4" height="25" fill="hsl({280 - h * 2 + k * 14} 80% {Math.max(6, h * 0.8 - k * 7)}%)" />{/each}{/each}
			{:else}<path d="M0 200 {wave.map((h, i) => `L${i * 4} ${150 - h * 0.7}`).join(' ')} L300 200Z" fill="#3fb95055" stroke="#3fb950" stroke-width="2" /><path d="M0 95H300" stroke="#e3a03c" stroke-dasharray="6 4" />{/if}
		</svg>
	</div>
{:else if id === 'recorder'}
	<div class="col">
		<div class="screen">
			{#if sources.Screen}<div class="layer" style="filter: {scene === 'Game' ? 'none' : scene === 'Talk' ? 'grayscale(0.7) brightness(0.6)' : 'brightness(0.3)'}"><Picture /></div>{/if}
			{#if sources.Camera}<div class="cam" class:large={scene === 'Talk'}>☺</div>{/if}
			{#if sources.Title}<span class="caption">{scene === 'Break' ? 'Back in five minutes' : 'My recording'}</span>{/if}
		</div>
		<div class="bar">
			<span class="dim small">Scene</span>{#each ['Game', 'Talk', 'Break'] as s (s)}<button type="button" class:on={scene === s} onclick={() => (scene = s)}>{s}</button>{/each}
			<button type="button" class="grow" class:rec={seconds >= 0} onclick={() => (seconds = seconds < 0 ? 0 : -1)}>● {seconds < 0 ? 'Record' : `Stop 0:${String(seconds % 60).padStart(2, '0')}`}</button>
		</div>
		<div class="bar">{#each Object.keys(sources) as (keyof typeof sources)[] as s (s)}<label><input type="checkbox" bind:checked={sources[s]} />{s}</label>{/each}<span class="mixer grow" aria-hidden="true"><i></i><i></i></span></div>
	</div>
{:else if id === 'model'}
	<div class="col"><Blocks boxes={pig} /></div>
	<div class="side right col gap">
		{#each Object.keys(parts) as (keyof typeof parts)[] as p (p)}<label><input type="checkbox" bind:checked={parts[p]} />{p}</label>{/each}
		<label><input type="checkbox" bind:checked={texture} />Texture</label>
	</div>
{/if}

<style>
	.gap {
		gap: 10px;
	}
	.side.col {
		flex: none;
	}
	.canvas,
	.stage {
		position: relative;
		min-height: 280px;
		overflow: hidden;
		touch-action: none;
		cursor: crosshair;
		background: repeating-conic-gradient(#30333c 0 25%, #24262d 0 50%) 0 0 / 20px 20px;
	}
	.stage {
		cursor: ew-resize;
	}
	.layer,
	.over {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.line {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 3px;
		margin-left: -1px;
		background: #fff;
		box-shadow: 0 0 6px rgba(0, 0, 0, 0.6);
		pointer-events: none;
	}
	.dot {
		width: 28px;
		padding: 0;
		border-radius: 50% !important;
	}
	.dot.on {
		outline: 2px solid var(--pv-accent);
	}
	label input[type='range'] {
		flex: 1;
		min-width: 0;
	}
	.short {
		width: 70px;
	}
	.end {
		align-items: flex-end;
	}
	.ic {
		display: grid;
		justify-items: center;
		gap: 6px;
	}
	.ic b {
		display: grid;
		place-items: center;
		overflow: hidden;
		color: #fff;
		line-height: 1;
	}
	.screen {
		position: relative;
		flex: 1;
		min-height: 190px;
		overflow: hidden;
		background: #000;
	}
	.caption {
		position: absolute;
		bottom: 10px;
		left: 0;
		right: 0;
		text-align: center;
		font-weight: 600;
		text-shadow: 0 1px 4px #000;
	}
	.track {
		position: relative;
		height: 58px;
		background: #121317;
	}
	.clip {
		position: absolute;
		top: 8px;
		height: 42px;
		overflow: hidden;
	}
	.clip.on {
		outline: 2px solid #fff;
	}
	.cam {
		position: absolute;
		right: 12px;
		bottom: 12px;
		display: grid;
		place-items: center;
		width: 84px;
		height: 64px;
		border-radius: 8px;
		background: #5b4a9c;
		font-size: 34px;
		transition: all 0.3s;
	}
	.cam.large {
		right: 25%;
		width: 50%;
		height: 75%;
		font-size: 80px;
	}
	.rec {
		background: #c9364a !important;
	}
	.mixer {
		display: grid;
		gap: 4px;
		width: 120px;
	}
	.mixer i {
		height: 5px;
		border-radius: 3px;
		background: linear-gradient(90deg, #3fb950 70%, #e3a03c);
		transform-origin: left;
		animation: level 0.9s infinite alternate ease-in-out;
	}
	.mixer i + i {
		animation-duration: 0.6s;
	}
	@keyframes level {
		from {
			transform: scaleX(0.25);
		}
	}
</style>
