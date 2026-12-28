<script lang="ts">
	import { onMount } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileCode from '@lucide/svelte/icons/file-code';
	import FileText from '@lucide/svelte/icons/file-text';
	import Folder from '@lucide/svelte/icons/folder';
	import FolderTree from '@lucide/svelte/icons/folder-tree';
	import GitBranch from '@lucide/svelte/icons/git-branch';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Images from '@lucide/svelte/icons/images';
	import Palette from '@lucide/svelte/icons/palette';
	import Search from '@lucide/svelte/icons/search';
	import Settings from '@lucide/svelte/icons/settings';
	import Terminal from '@lucide/svelte/icons/terminal';
	import { MOD } from '../topics';
	import { t } from '#lib/i18n/index.ts';
	import { keyNames } from '#lib/i18n/keys.ts';
	import Picture from './Picture.svelte';

	let { id }: { id: string } = $props();

	const COMMANDS: [string, string][] = [
		['Select Theme', ''],
		['Open Theme Editor', ''],
		['Split Editor Right', `${MOD}+\\`],
		['Find in Files', `${MOD}+Shift+F`],
		['New Image', ''],
		['Go to File', `${MOD}+P`],
		['Open Settings', `${MOD}+,`],
		['Toggle Full Screen', 'F11'],
		['Show All Commands', `${MOD}+Shift+P`]
	];
	let query = $state('');
	let ran = $state('');
	const found = $derived(COMMANDS.filter(([name]) => query.toLowerCase().split(/\s+/).every((w) => name.toLowerCase().includes(w))));

	const FILES = [
		{ name: 'pictures', folder: true, depth: 0 },
		{ name: 'balloon.png', depth: 1, in: 'pictures', editor: 'Image editor' },
		{ name: 'notes', folder: true, depth: 0 },
		{ name: 'ideas.md', depth: 1, in: 'notes', editor: 'Notes' },
		{ name: 'main.ts', depth: 0, editor: 'Code editor' }
	];
	let shut = $state<string[]>([]);
	let file = $state('balloon.png');

	let split = $state(false);
	let place = $state<'left' | 'right' | 'bottom'>('left');

	const BUTTONS = [
		{ id: 'Explorer', icon: FolderTree },
		{ id: 'Search', icon: Search },
		{ id: 'Git', icon: GitBranch },
		{ id: 'Media', icon: Images },
		{ id: 'Terminal', icon: Terminal },
		{ id: 'Theme', icon: Palette },
		{ id: 'Settings', icon: Settings }
	];
	let order = $state(BUTTONS.map((b) => b.id));
	let hidden = $state<string[]>([]);
	let texts = $state<string[]>([]);
	let menu = $state<{ of: string; x: number; y: number }>();
	let bar = $state<HTMLElement>();
	const button = (name: string) => BUTTONS.find((b) => b.id === name)!;
	function openMenu(event: MouseEvent, of: string) {
		event.preventDefault();
		event.stopPropagation();
		const box = bar!.getBoundingClientRect();
		menu = { of, x: Math.min(event.clientX - box.left, box.width - 190), y: event.clientY - box.top + 6 };
	}
	function shift(by: number) {
		const from = order.indexOf(menu!.of);
		const to = from + by;
		if (to >= 0 && to < order.length) order.splice(to, 0, ...order.splice(from, 1));
		menu = undefined;
	}
	const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

	let light = $state(false);
	let accent = $state('#4c8dff');
	let off = $state(['Media']);
	let last = $state<{ keys: string; name: string }>();

	onMount(() => {
		if (id !== 'shortcuts') return;
		const press = (e: KeyboardEvent) => {
			const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
			const keys = [e.ctrlKey || e.metaKey ? MOD : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
			const hit = COMMANDS.find(([, k]) => k === keys) ?? (key === 'F1' ? COMMANDS.at(-1) : undefined);
			if (!hit) return;
			e.preventDefault();
			last = { keys, name: hit[0] };
		};
		window.addEventListener('keydown', press, true);
		return () => window.removeEventListener('keydown', press, true);
	});
</script>

<svelte:window onclick={() => (menu = undefined)} />

{#if id === 'palette'}
	<div class="fill pad finder">
		<form
			class="box"
			onsubmit={(e) => {
				e.preventDefault();
				if (found[0]) ran = found[0][0];
			}}
		>
			<input bind:value={query} placeholder="Type a command" aria-label="Type a command" />
			<div class="list">
				{#each found.slice(0, 6) as [name, keys], i (name)}
					<button type={i ? 'button' : 'submit'} class:on={i === 0} onclick={() => (ran = name)}>{name}<span class="grow dim small">{keyNames(keys)}</span></button>
				{:else}<span class="dim pad">No command with that name</span>{/each}
			</div>
		</form>
		<p class="dim small" aria-live="polite">{ran ? `CreaCore would now run "${ran}".` : ' '}</p>
	</div>
{:else if id === 'explorer'}
	<div class="side list">
		{#each FILES as f (f.name)}
			{#if !f.in || !shut.includes(f.in)}
				<button type="button" class:on={file === f.name} style="padding-left: {8 + f.depth * 16}px" onclick={() => (f.folder ? (shut = toggle(shut, f.name)) : (file = f.name))}>
					{#if f.folder}{#if shut.includes(f.name)}<ChevronRight size={14} />{:else}<ChevronDown size={14} />{/if}<Folder size={15} />{:else if f.name.endsWith('png')}<ImageIcon size={15} />{:else if f.name.endsWith('md')}<FileText size={15} />{:else}<FileCode size={15} />{/if}
					{f.name}
				</button>
			{/if}
		{/each}
	</div>
	<div class="col">
		<div class="bar small"><strong>{file}</strong><span class="chip grow">{t(FILES.find((f) => f.name === file)?.editor ?? '')}</span></div>
		{#if file === 'balloon.png'}<div class="fill crop"><Picture /></div>
		{:else if file === 'ideas.md'}<div class="pad"><h3>Ideas</h3><p>A trip by <strong>balloon</strong></p><label><input type="checkbox" checked /> Find a balloon</label><label><input type="checkbox" /> Find some wind</label></div>
		{:else}<pre class="pad"><span class="v">const</span> name = <span class="g">'balloon'</span>;{'\n'}<span class="v">console</span>.log(name);</pre>{/if}
	</div>
{:else if id === 'layout'}
	<div class="col">
		<div class="bar">
			<button type="button" class:on={split} onclick={() => (split = !split)}>Split editor</button>
			<span class="dim small grow">Panel:</span>
			{#each ['left', 'right', 'bottom'] as const as p (p)}<button type="button" class:on={place === p} onclick={() => (place = p)}>{p}</button>{/each}
		</div>
		<div class="fill bench {place}">
			<div class="panel"><FolderTree size={15} /> Explorer</div>
			<div class="editors">
				<div class="pane"><Picture /></div>
				{#if split}<pre class="pane pad"># Ideas{'\n'}- balloon{'\n'}- wind</pre>{/if}
			</div>
		</div>
	</div>
{:else if id === 'buttons'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="col" bind:this={bar} oncontextmenu={(e) => e.preventDefault()}>
		<div class="bar">
			{#each order.filter((o) => !hidden.includes(o)) as name (name)}
				{@const Icon = button(name).icon}
				<button type="button" title={name} aria-label={name} aria-haspopup="menu" onclick={(e) => openMenu(e, name)} oncontextmenu={(e) => openMenu(e, name)}><Icon size={17} />{#if texts.includes(name)}{name}{/if}</button>
			{/each}
			{#if hidden.length}<button type="button" class="plain dim grow" onclick={() => (hidden = [])}>Show {hidden.length} hidden</button>{/if}
		</div>
		<div class="fill crop"><Picture /></div>
		{#if menu}
			<div class="menu box list" role="menu" style="left: {menu.x}px; top: {menu.y}px">
				<button type="button" role="menuitem" onclick={() => (hidden = [...hidden, menu!.of])}>Hide "{menu.of}"</button>
				<button type="button" role="menuitem" onclick={() => shift(-1)}>Move Left</button>
				<button type="button" role="menuitem" onclick={() => shift(1)}>Move Right</button>
				<button type="button" role="menuitem" onclick={() => (texts = toggle(texts, menu!.of))}>{texts.includes(menu.of) ? 'Icon Only' : 'Icon and Text'}</button>
			</div>
		{/if}
	</div>
{:else if id === 'theme'}
	<div class="col">
		<div class="bar">
			<button type="button" onclick={() => (light = !light)}>{light ? 'Light' : 'Dark'}</button>
			{#each ['#4c8dff', '#22b8a8', '#e2558f', '#e3a03c'] as c (c)}<button type="button" class="dot" class:on={accent === c} style="background: {c}" aria-label="Colour {c}" onclick={() => (accent = c)}></button>{/each}
			<label class="grow">Your own <input type="color" bind:value={accent} /></label>
		</div>
		<div class="fill themed" class:light style="--a: {accent}">
			<div class="t-side"><b>Explorer</b><span class="sel">balloon.png</span><span>ideas.md</span><span>main.ts</span></div>
			<div class="t-main"><h3>Ideas</h3><p>A trip by balloon. <u>Read more</u></p><span class="t-btn">Save</span></div>
			<div class="t-status">General</div>
		</div>
	</div>
{:else if id === 'plugins'}
	<div class="strip">
		{#each BUTTONS.filter((b) => !off.includes(b.id)) as b (b.id)}{@const Icon = b.icon}<span title={b.id}><Icon size={18} /></span>{/each}
	</div>
	<div class="col pad gap">
		{#each ['Search', 'Git', 'Media', 'Terminal'] as name (name)}
			<label class="box pad"><strong>{name}</strong><span class="dim small">{off.includes(name) ? 'Off: nothing of it is in the window' : 'On'}</span><input class="grow" type="checkbox" role="switch" checked={!off.includes(name)} onchange={() => (off = toggle(off, name))} /></label>
		{/each}
	</div>
{:else if id === 'shortcuts'}
	<div class="col">
		<div class="bar" aria-live="polite">{#if last}<kbd>{keyNames(last.keys)}</kbd> {last.name}{:else}<span class="dim">Press a shortcut</span>{/if}</div>
		<div class="list pad">
			{#each COMMANDS.filter(([, k]) => k) as [name, keys] (name)}
				<button type="button" class:on={last?.name === name} onclick={() => (last = { keys, name })}>{name}<span class="grow"><kbd>{keyNames(keys)}</kbd></span></button>
			{/each}
		</div>
	</div>
{/if}

<style>
	.finder form {
		max-width: 440px;
		margin: 0 auto 10px;
		padding: 8px;
	}
	.finder input {
		width: 100%;
		margin-bottom: 6px;
	}
	.finder p {
		text-align: center;
	}
	.crop {
		overflow: hidden;
	}
	.crop > :global(svg) {
		display: block;
		height: 280px;
	}
	.v {
		color: var(--pv-violet);
	}
	.g {
		color: var(--pv-green);
	}
	.bench,
	.editors {
		display: flex;
	}
	.bench.bottom {
		flex-direction: column-reverse;
	}
	.bench.right {
		flex-direction: row-reverse;
	}
	.panel {
		flex: 0 0 90px;
		padding: 10px;
		background: var(--pv-side);
		font-size: 12px;
	}
	.bench:not(.bottom) .panel {
		flex-basis: 120px;
	}
	.editors {
		flex: 1;
		gap: 2px;
		min-width: 0;
		min-height: 180px;
		background: var(--pv-line);
	}
	.pane {
		flex: 1;
		min-width: 0;
		background: var(--pv-bg);
		overflow: hidden;
	}
	.menu {
		position: absolute;
		z-index: 2;
		width: 190px;
		padding: 4px;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
	}
	.dot {
		width: 28px;
		padding: 0;
		border-radius: 50% !important;
	}
	.dot.on {
		outline: 2px solid #fff;
	}
	input[type='color'] {
		width: 34px;
		height: 26px;
		padding: 0;
		border: 0;
		background: none;
	}
	.themed {
		display: grid;
		grid-template: 1fr 26px / 150px 1fr;
		background: #1a1b1f;
		color: #e2e6ef;
		transition:
			background 0.2s,
			color 0.2s;
	}
	.themed.light {
		background: #fff;
		color: #23262e;
	}
	.themed h3 {
		color: inherit;
	}
	.t-side {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 10px;
		background: rgba(128, 140, 170, 0.14);
	}
	.t-side span {
		padding: 3px 8px;
		border-radius: 5px;
	}
	.t-side .sel {
		background: color-mix(in srgb, var(--a) 30%, transparent);
	}
	.t-main {
		padding: 16px;
	}
	.t-main u {
		color: var(--a);
	}
	.t-btn {
		display: inline-block;
		margin-top: 12px;
		padding: 5px 16px;
		border-radius: 6px;
		background: var(--a);
		color: #fff;
	}
	.t-status {
		grid-column: 1 / 3;
		padding: 3px 12px;
		background: color-mix(in srgb, var(--a) 45%, #20222a);
		color: #fff;
		font-size: 12px;
	}
	.strip {
		display: flex;
		flex-direction: column;
		gap: 16px;
		width: 48px;
		padding: 14px 0;
		align-items: center;
		background: var(--pv-side);
	}
	.gap {
		gap: 8px;
	}
	.gap label {
		padding: 10px 14px;
	}
</style>
