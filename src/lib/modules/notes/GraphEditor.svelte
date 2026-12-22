<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { buildGraph, step, type Graph, type GraphNode } from './graph';
	import { noteIndex } from './note-index.svelte';

	/** All notes of the folder as dots, with lines for their links. */
	let {}: EditorProps = $props();
	const app = getApp();
	const index = noteIndex(app);
	$effect(() => index.use());

	let canvas = $state<HTMLCanvasElement>();
	let size = $state({ width: 0, height: 0 });
	let search = $state('');
	let withFiles = $state(false);
	let alone = $state(true);
	let graph: Graph = { nodes: [], edges: [] };
	let count = $state(0);
	let view = { x: 0, y: 0, zoom: 1 };
	let moved = false;
	let heat = 0;
	let frame = 0;
	let over: GraphNode | undefined;
	let lastActive: string | undefined;

	const isNote = (f: string) => /\.(md|markdown|mdown|mkd)$/i.test(f);
	const title = (f: string) => basename(f).replace(/\.(md|markdown|mdown|mkd)$/i, '');
	const radius = (n: GraphNode) => 4 + Math.min(12, Math.sqrt(n.links) * 2);

	$effect(() => {
		const links = index.links;
		const [files, single] = [withFiles, alone];
		graph = buildGraph(links, (f) => files || isNote(f), graph);
		if (!single) graph.nodes = graph.nodes.filter((n) => n.links);
		count = graph.nodes.length;
		heat = 1;
		run();
	});
	// Another note in front, another search, another size.
	$effect(() => {
		void search;
		void size.width;
		void size.height;
		const file = index.fileOf(app.editorArea.activeDocument?.resource);
		if (file) lastActive = file;
		run();
	});
	$effect(() => () => cancelAnimationFrame(frame));

	function run() {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			if (heat > 0.02) {
				step(graph, heat);
				heat *= 0.985;
				if (!moved) fit();
				draw();
				run();
			} else draw();
		});
	}

	function fit() {
		if (!graph.nodes.length || !size.width) return;
		const xs = graph.nodes.map((n) => n.x);
		const ys = graph.nodes.map((n) => n.y);
		const [x0, x1, y0, y1] = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b)), ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))];
		view = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, zoom: Math.min(2, size.width / (x1 - x0 + 160), size.height / (y1 - y0 + 120)) };
	}

	function draw() {
		const g = canvas?.getContext('2d');
		if (!g || !canvas) return;
		const ratio = devicePixelRatio;
		const style = getComputedStyle(canvas);
		const color = (name: string) => style.getPropertyValue(name).trim();
		const [accent, fg, subtle, border] = [color('--cc-accent'), color('--cc-fg'), color('--cc-fg-subtle'), color('--cc-border-strong') || color('--cc-border')];
		canvas.width = size.width * ratio;
		canvas.height = size.height * ratio;
		g.setTransform(ratio * view.zoom, 0, 0, ratio * view.zoom, ratio * (size.width / 2 - view.x * view.zoom), ratio * (size.height / 2 - view.y * view.zoom));
		const q = search.trim().toLowerCase();
		const near = new Set<GraphNode>();
		if (over) for (const [a, b] of graph.edges) if (a === over || b === over) near.add(a).add(b);
		g.lineWidth = 1 / view.zoom;
		for (const [a, b] of graph.edges) {
			g.strokeStyle = over && (a === over || b === over) ? accent : border;
			g.beginPath();
			g.moveTo(a.x, a.y);
			g.lineTo(b.x, b.y);
			g.stroke();
		}
		for (const n of graph.nodes) {
			const hit = q ? n.id.toLowerCase().includes(q) : over ? n === over || near.has(n) : true;
			g.globalAlpha = hit ? 1 : 0.2;
			g.fillStyle = n.id === lastActive || (q && hit) ? accent : n.exists ? subtle : 'transparent';
			g.beginPath();
			g.arc(n.x, n.y, radius(n), 0, Math.PI * 2);
			g.fill();
			if (!n.exists) {
				g.strokeStyle = subtle;
				g.stroke();
			}
		}
		// Names where there is room for them.
		g.fillStyle = fg;
		g.textAlign = 'center';
		g.font = `${11 / view.zoom}px ${style.fontFamily}`;
		for (const n of graph.nodes) {
			const hit = q ? n.id.toLowerCase().includes(q) : n === over || near.has(n);
			if (!hit && (view.zoom < 0.7 || q || over) && n.links < 8) continue;
			g.globalAlpha = hit || (!q && !over) ? 0.9 : 0.2;
			g.fillText(title(n.id), n.x, n.y + radius(n) + 12 / view.zoom);
		}
		g.globalAlpha = 1;
	}

	const point = (event: { offsetX: number; offsetY: number }) => ({ x: (event.offsetX - size.width / 2) / view.zoom + view.x, y: (event.offsetY - size.height / 2) / view.zoom + view.y });
	function nodeAt(event: { offsetX: number; offsetY: number }): GraphNode | undefined {
		const p = point(event);
		let best: GraphNode | undefined;
		let distance = Infinity;
		for (const n of graph.nodes) {
			const d = Math.hypot(n.x - p.x, n.y - p.y);
			if (d < radius(n) + 6 / view.zoom && d < distance) [best, distance] = [n, d];
		}
		return best;
	}

	let drag: { node?: GraphNode; x: number; y: number; far: boolean } | undefined;
	function down(event: PointerEvent) {
		if (event.button !== 0) return;
		canvas!.setPointerCapture(event.pointerId);
		const node = nodeAt(event);
		if (node) node.held = true;
		drag = { node, x: event.offsetX, y: event.offsetY, far: false };
	}
	function move(event: PointerEvent) {
		if (!drag) {
			const now = nodeAt(event);
			if (now !== over) {
				over = now;
				canvas!.style.cursor = over ? 'pointer' : 'grab';
				canvas!.title = over ? over.id : '';
				run();
			}
			return;
		}
		if (Math.hypot(event.offsetX - drag.x, event.offsetY - drag.y) > 4) drag.far = true;
		if (!drag.far) return;
		moved = true;
		if (drag.node) {
			Object.assign(drag.node, point(event));
			heat = Math.max(heat, 0.3);
		} else {
			view = { ...view, x: view.x - (event.offsetX - drag.x) / view.zoom, y: view.y - (event.offsetY - drag.y) / view.zoom };
			drag.x = event.offsetX;
			drag.y = event.offsetY;
		}
		run();
	}
	function up() {
		const done = drag;
		drag = undefined;
		if (done?.node) {
			done.node.held = false;
			if (!done.far && done.node.exists) void app.run('file.openPath', index.path(done.node.id));
		}
	}
	function wheel(event: WheelEvent) {
		event.preventDefault();
		moved = true;
		const before = point(event);
		view = { ...view, zoom: Math.min(6, Math.max(0.05, view.zoom * Math.exp(-event.deltaY * 0.0015))) };
		const after = point(event);
		view = { ...view, x: view.x + before.x - after.x, y: view.y + before.y - after.y };
		run();
	}
</script>

<div class="graph" bind:clientWidth={size.width} bind:clientHeight={size.height}>
	{#if index.ready && !count}
		<EmptyState title="No notes to show">Notes of the open folder appear here, with their links.</EmptyState>
	{/if}
	<canvas bind:this={canvas} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={() => ((over = undefined), run())} onwheel={wheel} aria-label="Graph of {count} notes. The Links panel shows the same links as a list."></canvas>
	<div class="bar">
		<input type="search" placeholder="Find" aria-label="Find a note" bind:value={search} />
		<label><input type="checkbox" bind:checked={withFiles} /> Pictures and other files</label>
		<label><input type="checkbox" bind:checked={alone} /> Without links</label>
		<button type="button" onclick={() => ((moved = false), fit(), run())}>Show All</button>
		<span>{index.busy ? 'Reading…' : `${count} notes`}</span>
	</div>
</div>

<style>
	.graph {
		position: relative;
		height: 100%;
		overflow: hidden;
		background: var(--cc-bg-editor);
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		cursor: grab;
		touch-action: none;
	}
	.bar {
		position: absolute;
		top: var(--cc-space-2);
		left: var(--cc-space-2);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-1) var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		font-size: var(--cc-font-size-xs);
	}
	label {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.bar input[type='search'],
	.bar button {
		height: 24px;
		padding: 0 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	span {
		color: var(--cc-fg-subtle);
	}
</style>
