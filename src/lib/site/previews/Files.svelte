<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import FileText from '@lucide/svelte/icons/file-text';
	import Folder from '@lucide/svelte/icons/folder';
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Music from '@lucide/svelte/icons/music';
	import Star from '@lucide/svelte/icons/star';
	import Picture from './Picture.svelte';

	let { id }: { id: string } = $props();

	const PLACES: Record<string, [string, string][]> = {
		Documents: [['Trip', 'Folder'], ['Letter.docx', '18 KB'], ['Budget.csv', '4 KB']],
		Pictures: [['Holiday', 'Folder'], ['balloon.png', '840 KB'], ['hills.jpg', '2.1 MB']],
		Music: [['song.mp3', '5.2 MB'], ['demo.mid', '12 KB']],
		'Drive (C:)': [['Program Files', 'Folder'], ['Users', 'Folder'], ['Windows', 'Folder']]
	};
	let where = $state('Pictures');
	let icons = $state(false);

	const LINES = [
		['notes/ideas.md', 'A trip by red balloon'],
		['notes/list.md', 'Buy a red scarf'],
		['main.ts', "const colour = 'red';"]
	] as const;
	let find = $state('red');
	let put = $state('blue');
	const hits = $derived(find ? LINES.filter(([, l]) => l.includes(find)) : []);

	const VERSIONS = [
		['Today 14:02', t('A trip by balloon.\nBring a warm coat.\nLeave at sunrise.')],
		['Today 11:47', t('A trip by balloon.\nBring a warm coat.')],
		['Yesterday', t('A trip by train.\nBring a warm coat.')],
		['Monday', t('A trip by train.')]
	] as const;
	let version = $state(0);
	let current = $state<string>(VERSIONS[0][1]);
	const old = $derived(VERSIONS[version]![1].split('\n'));

	let tool = $state<'rename' | 'same' | 'space'>('rename');
	let pattern = $state('Holiday {n}');
	const NAMES = ['IMG_2041.jpg', 'IMG_2042.jpg', 'IMG_2050.jpg', 'DSC0007.jpg'];

	const COLORS = { blue: '#4c7fd6', orange: '#ef9a55', green: '#4ba36f', pink: '#d9588f' };
	let shots = $state([
		{ color: 'blue', stars: 5 },
		{ color: 'orange', stars: 3 },
		{ color: 'green', stars: 4 },
		{ color: 'pink', stars: 2 },
		{ color: 'blue', stars: 1 },
		{ color: 'orange', stars: 4 },
		{ color: 'pink', stars: 5 },
		{ color: 'green', stars: 3 }
	] as { color: keyof typeof COLORS; stars: number }[]);
	let color = $state('');
	let least = $state(0);
	const shown = $derived(shots.filter((s) => (!color || s.color === color) && s.stars >= least));

	const KINDS = {
		'balloon.png': ['webp', 'jpg', 'avif', 'ico'],
		'clip.mov': ['mp4', 'webm', 'gif', 'mp3'],
		'song.wav': ['mp3', 'ogg', 'flac'],
		'data.json': ['yaml', 'csv']
	};
	let source = $state<keyof typeof KINDS>('balloon.png');
	let target = $state('webp');
	let progress = $state(-1);
	$effect(() => {
		if (progress < 0 || progress >= 100) return;
		const t = setTimeout(() => (progress = Math.min(100, progress + 10)), 60);
		return () => clearTimeout(t);
	});

	let steps = $state([
		{ name: 'Resize to 1920 wide', on: true },
		{ name: 'Convert to WebP', on: true },
		{ name: 'Rename to trip-1, trip-2…', on: false },
		{ name: 'Move to "ready"', on: true }
	]);
	const result = (name: string, i: number) =>
		(steps[3]!.on ? 'ready/' : '') + (steps[2]!.on ? `trip-${i + 1}` : name.replace('.jpg', '')) + (steps[1]!.on ? '.webp' : '.jpg');
</script>

{#if id === 'files'}
	<div class="side list">
		{#each Object.keys(PLACES) as p (p)}<button type="button" class:on={where === p} onclick={() => (where = p)}>{#if p.startsWith('Drive')}<HardDrive size={15} />{:else}<Folder size={15} />{/if}{p}</button>{/each}
	</div>
	<div class="col">
		<div class="bar"><span class="small">{where}</span><button type="button" class="grow" class:on={!icons} onclick={() => (icons = false)}>Details</button><button type="button" class:on={icons} onclick={() => (icons = true)}>Icons</button></div>
		<div class="pad" class:tiles={icons}>
			{#each PLACES[where]! as [name, size] (name)}
				<div class={icons ? 'tile' : 'row line'}>
					{#if name === 'balloon.png' && icons}<span class="thumb"><Picture /></span>
					{:else if size === 'Folder'}<Folder size={icons ? 40 : 16} />{:else if /png|jpg/.test(name)}<ImageIcon size={icons ? 40 : 16} />{:else if /mp3|mid/.test(name)}<Music size={icons ? 40 : 16} />{:else}<FileText size={icons ? 40 : 16} />{/if}
					<span>{name}</span>{#if !icons}<span class="grow dim small">{size}</span>{/if}
				</div>
			{/each}
		</div>
	</div>
{:else if id === 'search'}
	<div class="col">
		<div class="bar"><input bind:value={find} aria-label="Find" placeholder="Find" /><input bind:value={put} aria-label="Replace with" placeholder="Replace with" /><span class="dim small">{hits.length} files</span></div>
		<div class="pad col gap">
			{#each hits as [file, line] (file)}
				{@const at = line.indexOf(find)}
				<div><div class="dim small">{file}</div><div class="mono">{line.slice(0, at)}<del>{find}</del><ins>{put}</ins>{line.slice(at + find.length)}</div></div>
			{:else}<span class="dim">Nothing found</span>{/each}
		</div>
	</div>
{:else if id === 'history'}
	<div class="col">
		<div class="bar"><input class="fill" type="range" min="0" max={VERSIONS.length - 1} bind:value={version} aria-label="Version" /><strong>{VERSIONS[version]![0]}</strong></div>
		<div class="two fill">
			<div class="pad"><div class="dim small">This version</div><pre>{#each old as l, i (i)}<div class:minus={!current.split('\n').includes(l)}>{l}</div>{/each}</pre></div>
			<div class="pad"><div class="dim small">Now</div><pre>{#each current.split('\n') as l, i (i)}<div class:plus={!old.includes(l)}>{l}</div>{/each}</pre></div>
		</div>
		<div class="pad"><button type="button" class="main" disabled={current === VERSIONS[version]![1]} onclick={() => (current = VERSIONS[version]![1])}>Put this version back</button></div>
	</div>
{:else if id === 'file-tools'}
	<div class="col">
		<div class="bar">
			{#each [['rename', 'Rename'], ['same', 'Find duplicates'], ['space', 'Used space']] as const as [t, name] (t)}<button type="button" class:on={tool === t} onclick={() => (tool = t)}>{name}</button>{/each}
		</div>
		<div class="pad col gap">
			{#if tool === 'rename'}
				<label>New name <input bind:value={pattern} /> <span class="dim small">{'{n}'} is a number</span></label>
				<table><tbody>{#each NAMES as n, i (n)}<tr><td class="dim">{n}</td><td>{pattern.replaceAll('{n}', String(i + 1)) || n.replace('.jpg', '')}.jpg</td></tr>{/each}</tbody></table>
			{:else if tool === 'same'}
				<div class="box pad"><strong>2 files with the same contents</strong> <span class="chip">840 KB each</span><div class="mono dim">pictures/balloon.png<br />old/copy (3).png</div></div>
				<div class="box pad"><strong>3 files with the same contents</strong> <span class="chip">5.2 MB each</span><div class="mono dim">music/song.mp3<br />backup/song.mp3<br />backup/2/song.mp3</div></div>
			{:else}
				{#each [['videos', 78, '14.2 GB'], ['pictures', 34, '6.1 GB'], ['music', 12, '2.0 GB'], ['notes', 1, '4 MB']] as const as [n, w, s] (n)}
					<div class="use"><span>{n}</span><i style="width: {w}%"></i><span class="dim small">{s}</span></div>
				{/each}
			{/if}
		</div>
	</div>
{:else if id === 'media'}
	<div class="col">
		<div class="bar">
			{#each Object.entries(COLORS) as [name, c] (name)}<button type="button" class="swatch" class:on={color === name} style="background: {c}" aria-label="Only {name}" onclick={() => (color = color === name ? '' : name)}></button>{/each}
			<label class="grow">At least <select bind:value={least}>{#each [0, 1, 2, 3, 4, 5] as n (n)}<option value={n}>{n} stars</option>{/each}</select></label>
		</div>
		<div class="pad shots">
			{#each shown as s (s)}
				<div class="shot"><div class="thumb" style="filter: hue-rotate({{ blue: 0, orange: 170, green: 290, pink: 100 }[s.color]}deg)"><Picture /></div>
					<div class="stars">{#each [1, 2, 3, 4, 5] as n (n)}<button type="button" class="plain" aria-label="{n} stars" onclick={() => (s.stars = n)}><Star size={13} fill={n <= s.stars ? '#e3a03c' : 'none'} color={n <= s.stars ? '#e3a03c' : '#6b7386'} /></button>{/each}</div>
				</div>
			{:else}<span class="dim">Nothing fits</span>{/each}
		</div>
	</div>
{:else if id === 'converter'}
	<div class="side list">
		{#each Object.keys(KINDS) as k (k)}<button type="button" class:on={source === k} onclick={() => ((source = k as keyof typeof KINDS), (target = KINDS[source][0]!), (progress = -1))}>{k}</button>{/each}
	</div>
	<div class="col pad gap">
		<div class="row"><span class="dim">Convert to</span>{#each KINDS[source] as k (k)}<button type="button" class:on={target === k} onclick={() => ((target = k), (progress = -1))}>{k.toUpperCase()}</button>{/each}</div>
		<div class="row big"><span class="box pad">{source}</span><span class="dim">becomes</span><span class="box pad">{source.replace(/\.\w+$/, '')}.{target}</span></div>
		<div class="row"><button type="button" class="main" onclick={() => (progress = 0)}>Convert</button><span aria-live="polite">{progress >= 100 ? 'Done. The original is still there.' : ''}</span></div>
		{#if progress >= 0}<div class="meter"><i style="width: {progress}%"></i></div>{/if}
	</div>
{:else if id === 'automations'}
	<div class="col pad gap">
		{#each steps as s, i (s.name)}<label class="box pad"><span class="chip">{i + 1}</span>{s.name}<input class="grow" type="checkbox" bind:checked={s.on} /></label>{/each}
	</div>
	<div class="col pad"><div class="dim small">What will be made</div>
		<pre>{#each NAMES.slice(0, 3) as n, i (n)}<div>{result(n, i)}</div><div class="dim small">{steps[0]!.on ? '1920 × 1280' : '6000 × 4000'}</div>{/each}</pre>
	</div>
{/if}

<style>
	.gap {
		gap: 12px;
	}
	.line {
		padding: 6px 4px;
		border-bottom: 1px solid var(--pv-line);
	}
	.tiles,
	.shots {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 12px;
	}
	.tile {
		display: grid;
		justify-items: center;
		gap: 6px;
		font-size: 12px;
	}
	.thumb {
		display: block;
		width: 100%;
		height: 62px;
		border-radius: 6px;
		overflow: hidden;
	}
	.stars {
		display: flex;
	}
	.stars button {
		min-height: 24px;
		padding: 0 2px;
	}
	.swatch {
		width: 28px;
		padding: 0;
	}
	.swatch.on {
		outline: 2px solid #fff;
	}
	del {
		background: rgba(244, 112, 103, 0.3);
	}
	ins {
		background: rgba(63, 185, 80, 0.3);
		text-decoration: none;
	}
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
	}
	.two > div + div {
		border-left: 1px solid var(--pv-line);
	}
	.minus {
		background: rgba(244, 112, 103, 0.22);
	}
	.plus {
		background: rgba(63, 185, 80, 0.22);
	}
	.use {
		display: grid;
		grid-template-columns: 70px 1fr 60px;
		gap: 10px;
		align-items: center;
	}
	.use i,
	.meter i {
		display: block;
		height: 14px;
		border-radius: 4px;
		background: var(--pv-accent);
	}
	.meter {
		border-radius: 4px;
		background: var(--pv-raised);
	}
	.big {
		font-size: 15px;
	}
	label.box {
		padding: 9px 12px;
	}
</style>
