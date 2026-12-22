<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import type { VideoModel } from '../video-model.svelte';
	import { colorsOf, prepare, type Colors } from './axis';

	/** What is heard at this moment: how loud each pitch range is, the wave, and left and right. */
	let { model }: { model: VideoModel } = $props();
	const app = getApp();
	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	let height = $state(0);

	const BARS = 48;
	const held = new Float32Array(BARS);
	const peaks = [0, 0];
	let colors: Colors | undefined;

	function draw() {
		const monitor = model.monitor;
		if (!canvas || !width || !height) return;
		const g = prepare(canvas, width, height);
		colors ??= colorsOf(canvas);
		const pad = 12;
		const meters = 70;
		const wave = Math.min(260, width * 0.3);
		const wide = width - meters - wave - pad * 4;
		const tall = height - pad * 2 - 14;
		g.font = `10px ${colors.font}`;
		const nodes = monitor ? [monitor.left, monitor.right] : [];
		const levels = nodes.map((n) => {
			const data = new Float32Array(n.fftSize);
			n.getFloatTimeDomainData(data);
			return data;
		});

		// Bars from 40 Hz to 16 kHz, evenly in pitch.
		const spectrum = monitor && new Float32Array(monitor.left.frequencyBinCount);
		const other = monitor && new Float32Array(monitor.right.frequencyBinCount);
		if (monitor && spectrum && other) {
			monitor.left.getFloatFrequencyData(spectrum);
			monitor.right.getFloatFrequencyData(other);
		}
		const rate = monitor?.context.sampleRate ?? 48000;
		const edge = (i: number) => 40 * 400 ** (i / BARS);
		for (let i = 0; i < BARS; i++) {
			let db = -100;
			if (spectrum && other) {
				const from = Math.floor((edge(i) / rate) * spectrum.length * 2);
				const to = Math.max(from + 1, Math.floor((edge(i + 1) / rate) * spectrum.length * 2));
				for (let k = from; k < to; k++) db = Math.max(db, spectrum[k] ?? -100, other[k] ?? -100);
			}
			const v = Math.min(1, Math.max(0, (db + 90) / 80));
			held[i] = Math.max(v, held[i]! - 0.012);
			const w = wide / BARS;
			g.fillStyle = colors.border;
			g.fillRect(pad + i * w, pad + tall - 1, w - 2, 1);
			g.fillStyle = colors.accent;
			g.fillRect(pad + i * w, pad + tall * (1 - v), w - 2, tall * v);
			g.fillStyle = colors.fg;
			if (held[i]! > 0.01) g.fillRect(pad + i * w, pad + tall * (1 - held[i]!), w - 2, 1);
		}
		g.fillStyle = colors.subtle;
		g.textAlign = 'center';
		for (const [f, label] of [[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']] as const) g.fillText(label, pad + (wide * Math.log(f / 40)) / Math.log(400), height - 8);

		// The wave.
		const x0 = pad * 2 + wide;
		g.strokeStyle = colors.border;
		g.strokeRect(x0 + 0.5, pad + 0.5, wave, tall);
		if (levels[0]) {
			// Starts where the wave goes up, so that it stands still.
			const data = levels[0];
			let start = 0;
			while (start < data.length / 2 && !(data[start]! <= 0 && data[start + 1]! > 0)) start++;
			g.strokeStyle = colors.accent;
			g.lineWidth = 1.5;
			g.beginPath();
			const count = data.length / 2;
			for (let i = 0; i < count; i++) g.lineTo(x0 + (i / count) * wave, pad + tall / 2 - Math.max(-1, Math.min(1, data[start + i] ?? 0)) * (tall / 2 - 2));
			g.stroke();
		}

		// Left and right in decibels.
		const x1 = x0 + wave + pad;
		for (const c of [0, 1]) {
			const peak = levels[c]?.reduce((m, s) => Math.max(m, Math.abs(s)), 0) ?? 0;
			const db = 20 * Math.log10(Math.max(peak, 1e-5));
			const v = Math.max(0, 1 + db / 60);
			peaks[c] = Math.max(v, peaks[c]! - 0.006);
			const x = x1 + c * 20;
			g.fillStyle = colors.border;
			g.fillRect(x, pad, 14, tall);
			for (const [from, to, color] of [[0, 0.7, '#3fb950'], [0.7, 0.9, '#d29922'], [0.9, 1.01, '#f85149']] as const) {
				const top = Math.min(v, to);
				if (top <= from) continue;
				g.fillStyle = color;
				g.fillRect(x, pad + tall * (1 - Math.min(1, top)), 14, tall * (Math.min(1, top) - from));
			}
			g.fillStyle = colors.fg;
			if (peaks[c]! > 0.01) g.fillRect(x, pad + tall * (1 - Math.min(1, peaks[c]!)), 14, 2);
			g.fillStyle = colors.subtle;
			g.fillText(c ? 'R' : 'L', x + 7, height - 8);
		}
		g.textAlign = 'left';
		for (const db of [0, -12, -24, -48]) g.fillText(String(db), x1 + 42, pad + (tall * -db) / 60 + 4);
	}

	$effect(() => {
		void app.settings.get('workbench.colorTheme');
		colors = undefined;
		void width;
		void height;
		if (!model.playing) {
			held.fill(0);
			peaks.fill(0);
			draw();
			return;
		}
		let frame = requestAnimationFrame(function next() {
			draw();
			frame = requestAnimationFrame(next);
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

<div class="live" bind:clientWidth={width} bind:clientHeight={height}>
	<canvas bind:this={canvas} style:width="{width}px" style:height="{height}px"></canvas>
</div>

<style>
	.live {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
	}
	canvas {
		position: absolute;
		inset: 0;
	}
</style>
