<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import ChartLine from '@lucide/svelte/icons/chart-line';
	import X from '@lucide/svelte/icons/x';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { axis, chartData } from './chart';
	import type { TableModel } from './table-model.svelte';

	/** A bar or line chart of the selected cells. The table next to it holds every value. */
	let { model, onclose }: { model: TableModel; onclose: () => void } = $props();

	const MAX_BARS = 60;
	const data = $derived(chartData(model));
	let wanted = $state<'bar' | 'line'>();
	const points = $derived(data.labels.length);
	const kind = $derived(points > MAX_BARS ? 'line' : (wanted ?? (points > 24 ? 'line' : 'bar')));

	let width = $state(400);
	let height = $state(240);
	let hover = $state<number>();

	const compact = new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 2 });
	const full = new Intl.NumberFormat(locale(), { maximumFractionDigits: 6 });

	const flat = $derived(data.series.flatMap((s) => s.values.filter((v) => v !== undefined)));
	const ticks = $derived(flat.length ? axis(Math.min(...flat), Math.max(...flat), kind === 'bar') : [0, 1]);
	const format = (v: number) => (Math.max(...ticks.map(Math.abs)) >= 10_000 ? compact : full).format(v);
	const left = $derived(12 + Math.max(...ticks.map((t) => format(t).length)) * 7);
	const plot = $derived({ x: left, y: 10, w: Math.max(width - left - 14, 10), h: Math.max(height - 40, 10) });
	const y = (v: number) => plot.y + plot.h * (1 - (v - ticks[0]!) / (ticks.at(-1)! - ticks[0]!));
	const band = $derived(plot.w / Math.max(points, 1));
	const x = (i: number) => plot.x + band * (i + 0.5);
	/** Every how many points a label fits below the axis. */
	const every = $derived(Math.max(1, Math.ceil(72 / band)));
	const bar = $derived(Math.min(24, Math.max(1, (band * 0.76 - 2 * (data.series.length - 1)) / data.series.length)));

	function line(values: (number | undefined)[]): string {
		let d = '';
		let pen = false;
		values.forEach((v, i) => {
			if (v === undefined) return void (pen = false);
			d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
			pen = true;
		});
		return d;
	}

	/** A bar from the zero line, rounded at its end only. */
	function barPath(v: number, at: number): string {
		const zero = y(0);
		const end = y(v);
		const r = Math.min(4, bar / 2, Math.abs(end - zero));
		const s = end < zero ? 1 : -1;
		return `M${at} ${zero}V${end + s * r}Q${at} ${end} ${at + r} ${end}H${at + bar - r}Q${at + bar} ${end} ${at + bar} ${end + s * r}V${zero}Z`;
	}
	const barAt = (i: number, s: number) => x(i) - (data.series.length * (bar + 2) - 2) / 2 + s * (bar + 2);

	function move(event: PointerEvent) {
		const box = (event.currentTarget as Element).getBoundingClientRect();
		const i = Math.floor((event.clientX - box.left - plot.x) / band);
		hover = i >= 0 && i < points ? i : undefined;
	}
	const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
</script>

<section class="chart" aria-label="Chart of the selection">
	<header>
		{#if data.series.length === 1}<span class="title">{data.series[0]!.name}</span>{/if}
		{#if data.series.length > 1}
			<ul class="legend">
				{#each data.series as s, i (i)}<li><span class="key" style:background="var(--series-{i + 1})"></span>{s.name}</li>{/each}
			</ul>
		{/if}
		{#if data.leftOut}<span class="note">{data.leftOut} not shown</span>{/if}
		<span class="grow"></span>
		<IconButton icon={ChartColumn} size={15} label="Bars" active={kind === 'bar'} disabled={points > MAX_BARS} onclick={() => (wanted = 'bar')} />
		<IconButton icon={ChartLine} size={15} label="Lines" active={kind === 'line'} onclick={() => (wanted = 'line')} />
		<IconButton icon={X} size={15} label="Close the chart" onclick={onclose} />
	</header>
	<div class="plot" bind:clientWidth={width} bind:clientHeight={height}>
		{#if !flat.length}
			<p>Select cells with numbers to see them here. A column of text next to them names the points.</p>
		{:else}
			<svg {width} {height} role="img" aria-label="{kind === 'bar' ? 'Bar' : 'Line'} chart of {data.series.map((s) => s.name).join(', ')}" onpointermove={move} onpointerleave={() => (hover = undefined)}>
				{#each ticks as t (t)}
					<line class="grid" class:zero={t === 0} x1={plot.x} x2={plot.x + plot.w} y1={y(t)} y2={y(t)} />
					<text class="tick" x={plot.x - 8} y={y(t)} text-anchor="end" dominant-baseline="middle">{format(t)}</text>
				{/each}
				{#each data.labels as text, i (i)}
					{#if i % every === 0}<text class="tick" x={x(i)} y={plot.y + plot.h + 18} text-anchor="middle">{cut(text, Math.max(3, Math.floor((band * every) / 7)))}</text>{/if}
				{/each}
				{#if hover !== undefined}
					{#if kind === 'bar'}<rect class="band" x={x(hover) - band / 2} y={plot.y} width={band} height={plot.h} />{:else}<line class="cross" x1={x(hover)} x2={x(hover)} y1={plot.y} y2={plot.y + plot.h} />{/if}
				{/if}
				{#each data.series as s, n (n)}
					{#if kind === 'bar'}
						{#each s.values as v, i (i)}{#if v}<path d={barPath(v, barAt(i, n))} fill="var(--series-{n + 1})" />{/if}{/each}
					{:else}
						<path class="line" d={line(s.values)} stroke="var(--series-{n + 1})" />
						{#each s.values as v, i (i)}
							{#if v !== undefined && (hover === i || (s.values[i - 1] === undefined && s.values[i + 1] === undefined))}<circle class="dot" cx={x(i)} cy={y(v)} r="5" fill="var(--series-{n + 1})" />{/if}
						{/each}
					{/if}
				{/each}
			</svg>
			{#if hover !== undefined}
				<div class="tip" class:flip={x(hover) > width / 2} style:left="{x(hover)}px">
					<strong>{cut(data.labels[hover]!, 60)}</strong>
					{#each data.series as s, i (i)}
						<div><span class="key" style:background="var(--series-{i + 1})"></span>{s.name}<b>{s.values[hover] === undefined ? 'none' : full.format(s.values[hover]!)}</b></div>
					{/each}
				</div>
			{/if}
		{/if}
	</div>
</section>

<style>
	.chart {
		/* Checked for colour blindness and contrast on the editor background, in this order. */
		--series-1: #338ced;
		--series-2: #e76624;
		--series-3: #00a888;
		--series-4: #d28e05;
		--series-5: #e24d8b;
		display: flex;
		flex-direction: column;
		height: 280px;
		flex: none;
		border-top: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-editor);
	}
	:global([data-theme='light']) .chart {
		--series-1: #257de0;
		--series-2: #f47230;
		--series-3: #00b894;
		--series-4: #f2a600;
		--series-5: #ee7fac;
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-1) var(--cc-space-2) 0 var(--cc-space-4);
		font-size: var(--cc-font-size-sm);
	}
	.title {
		font-weight: var(--cc-font-weight-medium);
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-1) var(--cc-space-4);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.legend li {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	.key {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.note {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.grow {
		flex: 1;
	}
	.plot {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
	}
	svg {
		position: absolute;
		inset: 0;
		touch-action: pan-y;
	}
	p {
		padding: var(--cc-space-4);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.grid {
		stroke: var(--cc-border);
	}
	.grid.zero {
		stroke: var(--cc-border-strong);
	}
	.cross {
		stroke: var(--cc-fg-subtle);
	}
	.band {
		fill: var(--cc-bg-hover);
	}
	.tick {
		fill: var(--cc-fg-muted);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	.line {
		fill: none;
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.dot {
		stroke: var(--cc-bg-editor);
		stroke-width: 2;
	}
	.tip {
		position: absolute;
		top: 8px;
		z-index: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin-left: 12px;
		padding: var(--cc-space-2) var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		box-shadow: var(--cc-shadow);
		font-size: var(--cc-font-size-xs);
		pointer-events: none;
	}
	.tip.flip {
		margin-left: -12px;
		transform: translateX(-100%);
	}
	.tip div {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		white-space: nowrap;
	}
	.tip b {
		margin-left: auto;
		padding-left: var(--cc-space-3);
		font-variant-numeric: tabular-nums;
	}
</style>
