<script lang="ts">
	import { BINS_PER_SECOND, frameColors, soundBands } from './analysis';
	import { BANDS, clipLength, dbToGain, eqOf, type Clip } from './timeline';

	/**
	 * What a clip shows of its file: for sound, bass, mids and treble as
	 * coloured waves (scaled by the clip's equalizer); for video, the most
	 * prominent colour of each second. Only the part of the clip that is
	 * on screen is drawn, so long clips at high zoom stay cheap.
	 */
	let {
		clip,
		path,
		sound,
		scale,
		scrollLeft,
		viewWidth,
		height
	}: {
		clip: Clip;
		path: string;
		sound: boolean;
		scale: number;
		/** Scroll position and width of the visible timeline, in timeline pixels. */
		scrollLeft: number;
		viewWidth: number;
		height: number;
	} = $props();

	let data = $state<Uint8Array>();
	let canvas = $state<HTMLCanvasElement>();

	$effect(() => {
		let current = true;
		data = undefined;
		void (sound ? soundBands(path) : frameColors(path)).then((d) => current && (data = d));
		return () => {
			current = false;
		};
	});

	const width = $derived(clipLength(clip) * scale);
	const from = $derived(Math.max(0, Math.floor(scrollLeft - clip.start * scale)));
	const to = $derived(Math.min(width, Math.ceil(scrollLeft + viewWidth - clip.start * scale)));

	$effect(() => {
		if (!canvas || !data || to <= from) return;
		const ratio = window.devicePixelRatio || 1;
		const w = to - from;
		canvas.width = Math.ceil(w * ratio);
		canvas.height = Math.ceil(height * ratio);
		const g = canvas.getContext('2d')!;
		g.setTransform(ratio, 0, 0, ratio, 0, 0);
		g.clearRect(0, 0, w, height);
		// Source seconds at a pixel of the clip.
		const at = (x: number) => clip.in + (x / scale) * clip.speed;
		if (sound) drawSound(g, data, w, at);
		else drawColors(g, data, w, at);
	});

	function drawSound(g: CanvasRenderingContext2D, bands: Uint8Array, w: number, at: (x: number) => number) {
		const bins = bands.length / 3;
		const eq = eqOf(clip);
		const middle = height / 2;
		const boost = BANDS.map((b) => Math.min(2.5, dbToGain(eq[b.key])));
		// Bass under mids under treble, each mirrored around the middle.
		for (let band = 0; band < 3; band++) {
			g.fillStyle = BANDS[band]!.color;
			g.globalAlpha = 0.8;
			g.beginPath();
			for (let x = 0; x < w; x++) {
				const b0 = Math.floor(at(from + x) * BINS_PER_SECOND);
				const b1 = Math.max(b0 + 1, Math.ceil(at(from + x + 1) * BINS_PER_SECOND));
				let peak = 0;
				for (let b = Math.max(0, b0); b < Math.min(bins, b1); b++) peak = Math.max(peak, bands[b * 3 + band]!);
				if (!peak) continue;
				// A gentle curve, so quiet parts stay visible.
				const h = Math.min(middle, middle * (peak / 255) ** 0.6 * boost[band]!);
				g.rect(x, middle - h, 1, h * 2);
			}
			g.fill();
		}
		g.globalAlpha = 1;
	}

	function drawColors(g: CanvasRenderingContext2D, colors: Uint8Array, w: number, at: (x: number) => number) {
		const seconds = colors.length / 3;
		let x = 0;
		while (x < w) {
			const s = Math.min(seconds - 1, Math.max(0, Math.floor(at(from + x))));
			// Runs of the same second are one rectangle.
			let end = x + 1;
			while (end < w && Math.min(seconds - 1, Math.floor(at(from + end))) === s) end++;
			g.fillStyle = `rgb(${colors[s * 3]},${colors[s * 3 + 1]},${colors[s * 3 + 2]})`;
			g.fillRect(x, 0, end - x, height);
			x = end;
		}
	}
</script>

{#if data && to > from}
	<canvas bind:this={canvas} class="visual" class:sound style:left="{from}px" style:width="{to - from}px" style:height="{height}px" aria-hidden="true"></canvas>
{/if}

<style>
	.visual {
		position: absolute;
		top: 0;
		pointer-events: none;
	}

	/* Colours sit behind the clip's name, dimmed so it stays readable. */
	.visual:not(.sound) {
		opacity: 0.55;
	}
</style>
