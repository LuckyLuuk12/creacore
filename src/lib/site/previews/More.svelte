<script lang="ts">
	import File from '@lucide/svelte/icons/file';
	import Monitor from '@lucide/svelte/icons/monitor';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import Blocks from './Blocks.svelte';

	let { id }: { id: string } = $props();

	// midi
	const PARTS = [
		{ name: 'Piano', color: '#4c8dff', notes: [[5, 3], [15, 5], [25, 4], [40, 6], [55, 5], [70, 2], [85, 4]] },
		{ name: 'Bass', color: '#3fb950', notes: [[5, 9], [30, 8], [55, 9], [80, 7]] },
		{ name: 'Flute', color: '#e2558f', notes: [[20, 1], [45, 0], [65, 1], [88, 0]] }
	];
	let muted = $state<string[]>([]);
	let time = $state(0);
	let playing = $state(false);
	$effect(() => {
		if (!playing) return;
		const t = setInterval(() => (time = time >= 100 ? 0 : time + 0.5), 40);
		return () => clearInterval(t);
	});

	// live-share
	let inside = $state(false);
	let note = $state('Shopping for the party');
	let turn = $state('');
	$effect(() => {
		if (!inside) return;
		const words = ' balloons, cake, music';
		const t = setInterval(() => (turn = words.slice(0, (turn.length + 1) % (words.length + 12))), 160);
		return () => clearInterval(t);
	});

	// assistant
	let step = $state<'ask' | 'wait' | 'yes' | 'no'>('ask');

	// spotify
	const SONGS = ['Above the Clouds', 'Blue Morning', 'Carry Me', 'Drift', 'Evening Wind'];
	const START = [SONGS[2]!, SONGS[0]!, SONGS[4]!, SONGS[1]!, SONGS[3]!];
	let past = $state<{ how: string; order: string[] }[]>([{ how: 'As it was', order: START }]);
	const order = $derived(past.at(-1)!.order);
	function shuffled() {
		const list = [...order];
		for (let i = list.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[list[i], list[j]] = [list[j]!, list[i]!];
		}
		return list;
	}

	// nbt
	let wall = $state('#a97a4a');
	const WALLS = [['#a97a4a', 'Oak Planks'], ['#8b8f98', 'Stone'], ['#d9cda3', 'Sandstone']] as const;
	const house = $derived([
		...[-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((z) => (x || z ? [0, 1].filter((y) => !(x === 0 && z === 1)).map((y) => ({ x: x * 34, y: 40 - y * 34, z: z * 34, w: 34, h: 34, d: 34, color: wall })) : []))),
		{ x: 0, y: -26, z: 0, w: 124, h: 26, d: 124, color: '#8a3d3d' },
		{ x: 0, y: -52, z: 0, w: 76, h: 26, d: 76, color: '#9b4646' }
	]);

	// datapacks
	const ITEMS = { planks: '#b58a55', stick: '#8a6136', diamond: '#5fd6d3' };
	type Item = keyof typeof ITEMS;
	let grid = $state<(Item | '')[]>(['diamond', 'diamond', 'diamond', '', 'stick', '', '', '', '']);
	let item = $state<Item>('stick');
	const RECIPES: Record<string, string> = {
		'diamond,diamond,diamond,,stick,,,stick,': 'Diamond Pickaxe',
		',diamond,,,diamond,,,stick,': 'Diamond Sword',
		',diamond,,,stick,,,stick,': 'Diamond Shovel',
		'planks,planks,planks,,stick,,,stick,': 'Wooden Pickaxe',
		'planks,planks,planks,planks,,planks,planks,planks,planks': 'Chest'
	};
	const made = $derived(RECIPES[grid.join(',')]);

	// resource pack
	let problems = $state([
		{ text: 'Texture "block/balloon.png" is missing', fix: 'Pick a file' },
		{ text: 'Sound "burner.ogg" is not in sounds.json', fix: 'Add it' },
		{ text: 'Dutch has no text for "item.basket"', fix: 'Translate' }
	]);

	// sync
	let paired = $state(false);
	let sending = $state(-1);
	$effect(() => {
		if (sending < 0 || sending >= 100) return;
		const t = setTimeout(() => (sending = Math.min(100, sending + 5)), 35);
		return () => clearTimeout(t);
	});

	// accounts
	let accounts = $state([
		{ name: 'GitHub', on: true },
		{ name: 'GitLab', on: false },
		{ name: 'Another git host', on: false }
	]);

	// discord
	let show = $state({ file: true, project: true });
	let paused = $state(false);
</script>

{#if id === 'midi'}
	<div class="col">
		<div class="bar"><button type="button" onclick={() => (playing = !playing)}>{#if playing}<Pause size={15} />Pause{:else}<Play size={15} />Play{/if}</button>{#each PARTS as p (p.name)}<button type="button" style="border-left: 4px solid {p.color}" class:off={muted.includes(p.name)} onclick={() => (muted = muted.includes(p.name) ? muted.filter((m) => m !== p.name) : [...muted, p.name])}>{p.name}{muted.includes(p.name) ? ' (muted)' : ''}</button>{/each}</div>
		<svg class="draw fill" viewBox="0 0 104 60" preserveAspectRatio="none" role="img" aria-label="Notes of each instrument">
			{#each PARTS as p (p.name)}{#each p.notes as [x, y], i (i)}{@const now = playing && !muted.includes(p.name) && time >= x! && time < x! + 9}<rect x={x} y={y! * 6 + 1} width="9" height="4.4" rx="0.8" fill={now ? '#fff' : p.color} opacity={muted.includes(p.name) ? 0.15 : 1} />{/each}{/each}
			<rect x={time} y="0" width="0.4" height="60" fill="#fff" />
		</svg>
	</div>
{:else if id === 'spotify'}
	<div class="col pad gap">
		<div class="row"><button type="button" class="main" onclick={() => past.push({ how: 'Shuffled', order: shuffled() })}>Shuffle</button><button type="button" onclick={() => past.push({ how: 'Sorted by name', order: [...order].sort() })}>Sort by name</button></div>
		<div>{#each order as s, i (s)}<div class="song"><span class="dim small">{i + 1}</span>{s}</div>{/each}</div>
	</div>
	<div class="side right list"><span class="dim small">Go back to</span>{#each past as p, i (i)}<button type="button" class:on={i === past.length - 1} onclick={() => (past = past.slice(0, i + 1))}>{p.how}</button>{/each}</div>
{:else if id === 'nbt'}
	<div class="col"><Blocks boxes={house} /></div>
	<div class="side right col gap"><span class="dim small">Replace the walls</span>{#each WALLS as [c, name] (c)}<button type="button" class:on={wall === c} onclick={() => (wall = c)}><i class="sw" style="background: {c}"></i>{name}</button>{/each}<span class="dim small">Needs 14 × {WALLS.find((w) => w[0] === wall)![1]}</span></div>
{:else if id === 'datapacks'}
	<div class="fill pad craft">
		<div class="row">{#each Object.entries(ITEMS) as [n, c] (n)}<button type="button" class:on={item === n} onclick={() => (item = n as Item)}><i class="sw" style="background: {c}"></i>{n}</button>{/each}</div>
		<div class="row"><div class="grid9">{#each grid as g, i (i)}<button type="button" aria-label="Square {i + 1}, {g || 'empty'}" onclick={() => (grid[i] = g === item ? '' : item)}>{#if g}<i class="sw large" style="background: {ITEMS[g]}"></i>{/if}</button>{/each}</div><span class="arrow">→</span><div class="made box" aria-live="polite">{made ?? 'Nothing yet'}</div></div>
		<span class="dim small">A pickaxe needs one more stick, at the bottom in the middle.</span>
	</div>
{:else if id === 'resource-pack'}
	<div class="col pad gap">
		{#each problems as p (p.text)}<div class="box pad row"><span class="amber">▲</span><span>{p.text}</span><button type="button" class="grow" onclick={() => (problems = problems.filter((x) => x !== p))}>{p.fix}</button></div>{:else}<div class="box pad green">✓ Everything the pack names is there</div>{/each}
		<div><button type="button" class="main" disabled={problems.length > 0}>Export as zip</button></div>
	</div>
{:else if id === 'sync'}
	<div class="col pad gap">
		<div class="devices">
			<div class="box pad"><Smartphone size={40} /><strong>Phone</strong><span class="small dim">{paired ? '418 205' : 'Shows a code'}</span></div>
			<div class="wire" class:on={paired}>{#if sending >= 0}<span style="left: {sending * 0.85}%"><File size={20} /></span>{/if}</div>
			<div class="box pad"><Monitor size={40} /><strong>Computer</strong><span class="small dim">{paired ? '418 205' : 'Scans it'}</span></div>
		</div>
		<div class="row center-row">{#if paired}<button type="button" class="main" onclick={() => (sending = 0)}>Send a photo</button><button type="button" onclick={() => ((paired = false), (sending = -1))}>Forget device</button>{:else}<button type="button" class="main" onclick={() => (paired = true)}>Pair</button>{/if}</div>
		<p class="dim small mid" aria-live="polite">{!paired ? 'Not connected' : sending >= 100 ? 'The photo is in Downloads on the computer' : 'Connected: both show the same six digits'}</p>
	</div>
{:else if id === 'live-share'}
	<div class="col pad gap">
		{#if inside}
			<div class="box pad row"><strong>Grace</strong><span class="dim small">Can edit</span><button type="button" class="grow" onclick={() => ((inside = false), (turn = ''))}>Remove</button></div>
			<div class="row"><span class="small dim">You</span><input class="grow" aria-label="You" bind:value={note} /></div>
			<div class="box pad" aria-live="off"><div>{note}</div><div>Grace:{turn}|</div></div>
		{:else}
			<div class="box pad col gap"><strong>Grace wants to join</strong><span class="small dim">Both see 418 205</span><button type="button" class="main" onclick={() => (inside = true)}>Same code: let in</button></div>
		{/if}
	</div>
{:else if id === 'assistant'}
	<div class="col pad gap">
		{#if step === 'ask'}
			<div class="box pad row"><span>Add candles to the shopping list</span><button type="button" class="main grow" onclick={() => (step = 'wait')}>Send</button></div>
		{:else}
			<div class="box pad">Add candles to the shopping list</div>
			<span class="small dim">Read shopping.md</span>
			{#if step === 'wait'}
				<div class="box pad col gap">
					<strong>Change shopping.md?</strong>
					<div><div class="dim">- Balloons</div><div class="dim">- Cake</div><div class="plus">+ - Candles</div></div>
					<div class="row"><button type="button" class="main" onclick={() => (step = 'yes')}>Accept</button><button type="button" onclick={() => (step = 'no')}>Refuse</button></div>
				</div>
			{:else}
				<div>{step === 'yes' ? 'Candles are on the list now.' : 'Nothing was changed. What do you want instead?'}</div>
				<div><button type="button" onclick={() => (step = 'ask')}>Start again</button></div>
			{/if}
		{/if}
	</div>
{:else if id === 'accounts'}
	<div class="col pad gap">{#each accounts as a (a.name)}<div class="box pad row"><strong>{a.name}</strong><span class="dim small">{a.on ? 'Signed in: push and publish work' : 'Not signed in'}</span><button type="button" class="grow" class:main={!a.on} onclick={() => (a.on = !a.on)}>{a.on ? 'Sign out' : 'Sign in'}</button></div>{/each}</div>
{:else if id === 'discord'}
	<div class="col pad gap"><label><input type="checkbox" bind:checked={show.file} />Show the kind of file</label><label><input type="checkbox" bind:checked={show.project} />Show the project</label><label><input type="checkbox" bind:checked={paused} />Pause</label></div>
	<div class="col pad center"><div class="status box pad">{#if paused}<span class="dim">Nothing is shown</span>{:else}<img src="/favicon.png" alt="" width="48" height="48" /><div><strong>CreaCore</strong><div class="small">{show.file ? 'Editing an image' : 'Working'}</div>{#if show.project}<div class="small dim">in balloon-club</div>{/if}</div>{/if}</div></div>
{/if}

<style>
	.plus {
		color: #3fb950;
	}
	.gap {
		gap: 10px;
	}
	.side.col {
		flex: none;
	}
	.off {
		opacity: 0.5;
	}
	.song {
		display: flex;
		gap: 12px;
		padding: 7px 4px;
		border-bottom: 1px solid var(--pv-line);
	}
	.sw {
		display: inline-block;
		width: 16px;
		height: 16px;
		border-radius: 3px;
	}
	.sw.large {
		width: 34px;
		height: 34px;
	}
	.craft {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.grid9 {
		display: grid;
		grid-template-columns: repeat(3, 54px);
		gap: 4px;
	}
	.grid9 button {
		justify-content: center;
		height: 54px;
	}
	.arrow {
		font-size: 28px;
	}
	.made {
		display: grid;
		place-items: center;
		min-width: 110px;
		min-height: 80px;
		padding: 10px;
		text-align: center;
	}
	.amber {
		color: var(--pv-amber);
	}
	.green {
		color: var(--pv-green);
	}
	.devices {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
	}
	.devices > .box {
		display: grid;
		justify-items: center;
		gap: 4px;
		min-width: 110px;
	}
	.wire {
		position: relative;
		height: 24px;
		background: linear-gradient(var(--pv-line), var(--pv-line)) center / 100% 2px no-repeat;
	}
	.wire.on {
		background-image: linear-gradient(var(--pv-green), var(--pv-green));
	}
	.wire span {
		position: absolute;
		top: 1px;
	}
	.center-row {
		justify-content: center;
	}
	.mid {
		text-align: center;
	}
	.status {
		display: flex;
		gap: 14px;
		align-items: center;
		min-width: 220px;
		min-height: 80px;
	}
</style>
