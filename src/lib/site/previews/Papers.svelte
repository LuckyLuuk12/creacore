<script lang="ts">
	import Picture from './Picture.svelte';

	let { id }: { id: string } = $props();

	// notes
	let note = $state('# Balloon trip\n\nLeave **early**, the wind is calm.\n\n> [!tip] Bring a coat\n\n- [x] Map\n- [ ] Snacks');
	const blocks = $derived(
		note.split('\n').flatMap((l): { kind: string; text: string; done?: boolean }[] => {
			const m = /^(#{1,3}) (.*)|^> \[!(\w+)\] ?(.*)|^- \[([ x])\] (.*)|^[-*] (.*)|^(.+)/.exec(l);
			if (!m) return [];
			if (m[1]) return [{ kind: 'h', text: m[2]! }];
			if (m[3]) return [{ kind: 'callout', text: m[4] || m[3] }];
			if (m[5]) return [{ kind: 'task', text: m[6]!, done: m[5] === 'x' }];
			if (m[7]) return [{ kind: 'li', text: m[7] }];
			return [{ kind: 'p', text: m[8]! }];
		})
	);
	const spans = (t: string) => t.split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\])/).filter(Boolean);

	// links
	const NODES = [
		{ n: 'Trip', x: 160, y: 100 },
		{ n: 'Wind', x: 70, y: 50 },
		{ n: 'Packing', x: 250, y: 45 },
		{ n: 'Friends', x: 265, y: 150 },
		{ n: 'Weather', x: 40, y: 145 },
		{ n: 'Food', x: 165, y: 178 }
	];
	const EDGES = [[0, 1], [0, 2], [0, 3], [1, 4], [2, 5], [3, 5], [0, 5]] as const;
	let over = $state(0);
	const linked = $derived(EDGES.flatMap(([a, b]) => (a === over ? [b] : b === over ? [a] : [])) as number[]);

	// tasks
	const COLUMNS = ['To Do', 'Doing', 'Done'];
	let cards = $state([
		{ text: 'Find a balloon', col: 2, from: 'ideas.md' },
		{ text: 'Check the wind', col: 1, from: 'trip.md' },
		{ text: 'Buy snacks', col: 0, from: 'trip.md' }
	]);
	let fresh = $state('');

	// boards
	let things = $state([
		{ x: 24, y: 28, kind: 'note' },
		{ x: 168, y: 100, kind: 'picture' },
		{ x: 40, y: 180, kind: 'link' }
	]);
	let held = $state<{ i: number; dx: number; dy: number }>();
	const middle = (i: number) => ({ x: things[i]!.x + 70, y: things[i]!.y + 36 });

	// diagrams
	let text = $state('Idea --> Draw\nDraw --> Edit\nIdea --> Write\nWrite --> Edit');
	const graph = $derived.by(() => {
		const edges = [...text.matchAll(/^\s*(\w[\w ]*?)\s*-+>\s*(\w[\w ]*?)\s*$/gm)].map((m) => [m[1]!, m[2]!] as const).slice(0, 12);
		const level = new Map<string, number>();
		for (const [a, b] of edges) for (const n of [a, b]) if (!level.has(n)) level.set(n, 0);
		for (let round = 0; round < level.size; round++) for (const [a, b] of edges) if (a !== b && level.get(b)! <= level.get(a)! && level.get(a)! < level.size) level.set(b, level.get(a)! + 1);
		const rows = Map.groupBy([...level.keys()], (n) => level.get(n)!);
		const spots = new Map<string, { x: number; y: number }>();
		[...rows.keys()].sort((a, b) => a - b).forEach((r, y) => rows.get(r)!.forEach((n, i, all) => spots.set(n, { x: ((i + 1) * 300) / (all.length + 1), y: 26 + y * 58 })));
		return { edges, spots, height: Math.max(200, rows.size * 58) };
	});

	// pdf
	let marked = $state<number[]>([1]);
	let remark = $state(false);
	let signed = $state(false);
	const LINES = ['Rental agreement', 'One hot air balloon, red and orange.', 'To be returned before sunset.', 'The wind is not included.'];

	// ebooks
	let size = $state(16);
	let serif = $state(true);
	let paper = $state('#f4ecd8');
	const PAPERS = [['#ffffff', '#22252d', 'White'], ['#f4ecd8', '#4a3b28', 'Sepia'], ['#17181c', '#c5cad6', 'Dark']] as const;

	// mail
	let pictures = $state(false);

	// calendar
	const EVENTS: Record<number, string> = { 4: 'Balloon check', 11: 'Balloon check', 14: 'Trip with friends', 18: 'Balloon check', 25: 'Balloon check' };
	let day = $state(14);
</script>

{#snippet rich(t: string)}{#each spans(t) as s, i (i)}{#if s.startsWith('**')}<strong>{s.slice(2, -2)}</strong>{:else if s.startsWith('[[')}<u>{s.slice(2, -2)}</u>{:else}{s}{/if}{/each}{/snippet}

{#if id === 'notes'}
	<div class="two fill">
		<textarea class="flat" bind:value={note} aria-label="Note" spellcheck="false"></textarea>
		<div class="pad read">
			{#each blocks as b, i (i)}
				{#if b.kind === 'h'}<h3>{@render rich(b.text)}</h3>
				{:else if b.kind === 'callout'}<div class="callout-pv">{@render rich(b.text)}</div>
				{:else if b.kind === 'task'}<label><input type="checkbox" checked={b.done} disabled />{@render rich(b.text)}</label>
				{:else if b.kind === 'li'}<div>• {@render rich(b.text)}</div>
				{:else}<p>{@render rich(b.text)}</p>{/if}
			{/each}
		</div>
	</div>
{:else if id === 'links'}
	<svg class="draw fill" viewBox="0 0 320 200" role="img" aria-label="Notes and their links">
		{#each EDGES as [a, b], i (i)}<path d="M{NODES[a]!.x} {NODES[a]!.y}L{NODES[b]!.x} {NODES[b]!.y}" stroke={a === over || b === over ? '#4c8dff' : '#3b4152'} stroke-width={a === over || b === over ? 2 : 1} />{/each}
		{#each NODES as n, i (n.n)}
			<g class="node" role="presentation" opacity={i === over || linked.includes(i) ? 1 : 0.4} onpointerenter={() => (over = i)} onpointerdown={() => (over = i)}>
				<circle cx={n.x} cy={n.y} r={i === over ? 11 : 8} fill={i === over ? '#4c8dff' : '#a78bfa'} /><text x={n.x} y={n.y + 22} text-anchor="middle" font-size="10" fill="#e2e6ef">{n.n}</text>
			</g>
		{/each}
	</svg>
	<div class="side right"><strong>{NODES[over]!.n}</strong><div class="dim small">Linked notes</div>{#each linked as l (l)}<div>{NODES[l]!.n}</div>{/each}</div>
{:else if id === 'tasks'}
	<div class="col">
		<form
			class="bar"
			onsubmit={(e) => {
				e.preventDefault();
				if (fresh.trim()) cards.push({ text: fresh.trim(), col: 0, from: 'today.md' });
				fresh = '';
			}}
		><input class="fill" bind:value={fresh} placeholder="New task" aria-label="New task" /><button type="submit" class="main">Add</button></form>
		<div class="board fill">
			{#each COLUMNS as c, i (c)}
				<div class="lane"><div class="dim small">{c}</div>
					{#each cards.filter((k) => k.col === i) as k (k)}<button type="button" class="task" onclick={() => (k.col = (k.col + 1) % 3)}><span>{k.text}</span><span class="dim small mono">{k.col === 2 ? '- [x]' : '- [ ]'} {k.from}</span></button>{/each}
				</div>
			{/each}
		</div>
	</div>
{:else if id === 'boards'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="fill plane"
		onpointermove={(e) => {
			if (!held) return;
			const box = e.currentTarget.getBoundingClientRect();
			things[held.i]!.x = Math.max(0, Math.min(box.width - 140, e.clientX - box.left - held.dx));
			things[held.i]!.y = Math.max(0, Math.min(box.height - 72, e.clientY - box.top - held.dy));
		}}
		onpointerup={() => (held = undefined)}
		onpointerleave={() => (held = undefined)}
	>
		<svg class="lines" aria-hidden="true">{#each [[0, 1], [2, 1]] as const as [a, b] (a)}{@const p = middle(a)}{@const q = middle(b)}<path d="M{p.x} {p.y} C{(p.x + q.x) / 2} {p.y} {(p.x + q.x) / 2} {q.y} {q.x} {q.y}" fill="none" stroke="#a78bfa" stroke-width="2" />{/each}</svg>
		{#each things as t, i (t.kind)}
			<div class="thing box grab {t.kind}" style="left: {t.x}px; top: {t.y}px" onpointerdown={(e) => (held = { i, dx: e.clientX - e.currentTarget.getBoundingClientRect().left, dy: e.clientY - e.currentTarget.getBoundingClientRect().top })}>
				{#if t.kind === 'note'}<strong>Idea</strong><div class="small">Fly over the hills</div>{:else if t.kind === 'picture'}<Picture />{:else}<span class="dim small">Link</span><div class="small">Weather for Sunday</div>{/if}
			</div>
		{/each}
	</div>
{:else if id === 'diagrams'}
	<div class="two fill">
		<textarea class="flat" bind:value={text} aria-label="Diagram as text" spellcheck="false"></textarea>
		<svg class="draw" viewBox="0 0 300 {graph.height}" role="img" aria-label="The diagram">
			{#each graph.edges as [a, b], i (i)}{@const p = graph.spots.get(a)!}{@const q = graph.spots.get(b)!}<path d="M{p.x} {p.y + 14}L{q.x} {q.y - 16}" stroke="#98a1b3" /><circle cx={q.x} cy={q.y - 16} r="3" fill="#98a1b3" />{/each}
			{#each graph.spots as [n, p] (n)}<rect x={p.x - 36} y={p.y - 14} width="72" height="28" rx="6" fill="#2b3a66" stroke="#4c8dff" /><text x={p.x} y={p.y + 4} text-anchor="middle" font-size="12" fill="#fff">{n}</text>{/each}
		</svg>
	</div>
{:else if id === 'pdf'}
	<div class="col">
		<div class="bar"><button type="button" class:on={remark} onclick={() => (remark = !remark)}>Note</button><button type="button" class:on={signed} onclick={() => (signed = !signed)}>Signature</button><span class="dim small grow">Click a line to mark it</span></div>
		<div class="fill desk"><div class="sheet">
			{#each LINES as l, i (l)}<button type="button" class="ln" class:head={i === 0} class:mark={marked.includes(i)} onclick={() => (marked = marked.includes(i) ? marked.filter((m) => m !== i) : [...marked, i])}>{l}</button>{/each}
			{#if remark}<div class="sticky">Ask about rain!</div>{/if}
			<div class="sign">Signed: {#if signed}<em>A. Pilot</em>{/if}</div>
		</div></div>
	</div>
{:else if id === 'ebooks'}
	<div class="col">
		<div class="bar"><label>Size <input type="range" min="12" max="26" bind:value={size} /></label><button type="button" onclick={() => (serif = !serif)}>{serif ? 'Serif' : 'Sans'}</button>{#each PAPERS as [c, , name] (c)}<button type="button" class:on={paper === c} onclick={() => (paper = c)}>{name}</button>{/each}</div>
		<div class="fill page" style="background: {paper}; color: {PAPERS.find((p) => p[0] === paper)![1]}; font-size: {size}px; font-family: {serif ? 'Georgia, serif' : 'inherit'}"><b>Chapter 1</b><p>The balloon rose before the town was awake. Below, the hills lay folded like a blanket somebody had kicked off in the night.</p><small>3 of 212</small></div>
	</div>
{:else if id === 'mail'}
	<div class="col">
		<div class="bar"><div><strong>Your balloon is ready</strong><div class="dim small">From Balloon Shop · with ticket.pdf</div></div><button type="button" class="grow" class:on={pictures} onclick={() => (pictures = !pictures)}>{pictures ? 'Leave pictures out' : 'Load pictures'}</button></div>
		<div class="fill mailpage"><p>Hello! Your balloon is waiting for you.</p>{#if pictures}<div class="pic"><Picture /></div>{:else}<div class="pic none">Picture from the internet, not loaded</div>{/if}</div>
		<div class="bar small" aria-live="polite">{pictures ? 'The shop now knows that you opened this message.' : 'The shop does not know that you opened this message.'}</div>
	</div>
{:else if id === 'calendar'}
	<div class="fill pad month">
		{#each ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as d (d)}<span class="dim small">{d}</span>{/each}
		{#each Array.from({ length: 30 }, (_, i) => i + 1) as d (d)}<button type="button" class:on={day === d} onclick={() => (day = d)}>{d}{#if EVENTS[d]}<i></i>{/if}</button>{/each}
	</div>
	<div class="side right"><strong>June {day}</strong>{#if EVENTS[day]}<p>{EVENTS[day]}</p><p class="dim small">{day === 14 ? '06:00 to 10:00' : 'Repeats every week'}</p>{:else}<p class="dim">Nothing</p>{/if}</div>
{/if}

<style>
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
	}
	.flat {
		border-width: 0 1px 0 0 !important;
		border-radius: 0 !important;
		padding: 14px !important;
		min-height: 280px;
	}
	.read {
		display: flex;
		flex-direction: column;
		gap: 9px;
		overflow: auto;
	}
	.read u {
		color: var(--pv-accent);
	}
	.callout-pv {
		padding: 8px 12px;
		border-left: 3px solid var(--pv-green);
		background: rgba(63, 185, 80, 0.12);
	}
	.node {
		cursor: pointer;
	}
	.board {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
		padding: 10px;
	}
	.lane {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px;
		border-radius: 8px;
		background: var(--pv-side);
	}
	.task {
		flex-direction: column;
		align-items: flex-start !important;
		gap: 0 !important;
		overflow-wrap: anywhere;
	}
	.plane {
		position: relative;
		min-height: 285px;
		overflow: hidden;
		touch-action: none;
		background: radial-gradient(#343947 1px, transparent 1px) 0 0 / 18px 18px;
	}
	.lines {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.thing {
		position: absolute;
		width: 140px;
		height: 72px;
		padding: 8px 12px;
		overflow: hidden;
	}
	.thing.note {
		background: #57491f;
	}
	.thing.picture {
		padding: 0;
	}
	.desk {
		display: grid;
		place-items: center;
		padding: 14px;
		background: #111216;
	}
	.sheet {
		position: relative;
		width: min(320px, 100%);
		padding: 20px;
		background: #fff;
		color: #23262e;
	}
	.sheet .ln {
		display: block;
		width: 100%;
		padding: 2px 4px;
		border-radius: 0;
		background: none;
		color: inherit;
	}
	.sheet .head {
		font-size: 17px;
		font-weight: 700;
	}
	.sheet .mark {
		background: #ffe66d;
	}
	.sticky {
		position: absolute;
		top: 12px;
		right: -8px;
		padding: 8px;
		background: #ffd166;
		font-size: 12px;
		transform: rotate(4deg);
	}
	.sign {
		margin-top: 22px;
		border-bottom: 1px solid #888;
		min-height: 30px;
	}
	.sign em {
		font:
			italic 22px 'Segoe Script',
			cursive;
		color: #2546b8;
	}
	.page {
		padding: 22px 12%;
		line-height: 1.6;
	}
	.page p {
		margin: 10px 0;
	}
	.mailpage {
		padding: 16px;
		background: #fff;
		color: #23262e;
	}
	.pic {
		width: 230px;
		max-width: 100%;
		height: 120px;
		margin-top: 10px;
		overflow: hidden;
	}
	.pic.none {
		display: grid;
		place-items: center;
		padding: 10px;
		border: 1px dashed #999;
		color: #666;
		font-size: 12px;
		text-align: center;
	}
	.month {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		gap: 4px;
		align-content: start;
	}
	.month span {
		text-align: center;
	}
	.month button {
		flex-direction: column;
		justify-content: center;
		gap: 2px;
		min-height: 40px;
		padding: 2px;
	}
	.month i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--pv-amber);
	}
</style>
