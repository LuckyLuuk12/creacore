<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Box from '@lucide/svelte/icons/box';
	import Check from '@lucide/svelte/icons/check';
	import Code from '@lucide/svelte/icons/code';
	import Film from '@lucide/svelte/icons/film';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import FolderSearch from '@lucide/svelte/icons/folder-search';
	import GraduationCap from '@lucide/svelte/icons/graduation-cap';
	import Image from '@lucide/svelte/icons/image';
	import Music from '@lucide/svelte/icons/music';
	import NotebookPen from '@lucide/svelte/icons/notebook-pen';
	import Pickaxe from '@lucide/svelte/icons/pickaxe';
	import Rocket from '@lucide/svelte/icons/rocket';
	import Table from '@lucide/svelte/icons/table';
	import { onMount, tick, untrack } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { fade, fly } from 'svelte/transition';
	import { getApp } from '#lib/app/app-context.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
	import { SYSTEM_THEME } from '#lib/core/theme/theme-service.ts';
	import { detectLanguage, LANGUAGES, locale, type LanguageChoice } from '#lib/i18n/index.ts';
	import { switchLanguage } from '#lib/modules/workbench/language.ts';
	import { openSite } from '#lib/site/bridge.ts';
	import type { FirstStart } from './first-start';
	import { modulesFor, suggestUses, TELLING_NAMES, USES, type FileKinds, type Use } from './uses';

	/** `first`: nothing is open yet, so another language can load at once. */
	let { setup, first, close }: { setup: FirstStart; first: boolean; close: () => void } = $props();
	const app = getApp();

	/** The colours of the start page of the website; they read on light and dark themes. */
	const LOOKS: Record<Use['id'], { icon: typeof Image; from: string; to: string }> = {
		pictures: { icon: Image, from: '#e2558f', to: '#c160d8' },
		video: { icon: Film, from: '#f08a3c', to: '#e2558f' },
		music: { icon: Music, from: '#7c6cf5', to: '#c160d8' },
		notes: { icon: NotebookPen, from: '#d99a1f', to: '#f08a3c' },
		documents: { icon: BookOpen, from: '#e0584f', to: '#f08a3c' },
		code: { icon: Code, from: '#3f86f0', to: '#7c6cf5' },
		data: { icon: Table, from: '#1fa67a', to: '#22b8a8' },
		models: { icon: Box, from: '#22a5b8', to: '#3f86f0' },
		minecraft: { icon: Pickaxe, from: '#4f9e3a', to: '#1fa67a' }
	};
	const STEPS = ['Look', 'Uses', 'Ready'];

	let step = $state(0);
	let forward = $state(true);
	let heading = $state<HTMLElement>();
	let top = $state(0);

	async function go(to: number) {
		forward = to > step;
		step = to;
		await tick();
		heading?.focus();
	}

	// ---- language and theme ----
	const languages: { value: LanguageChoice; label: string }[] = [
		{ value: 'auto', label: `Automatic (${LANGUAGES[detectLanguage()]})` },
		...Object.entries(LANGUAGES).map(([value, label]) => ({ value: value as LanguageChoice, label }))
	];
	const language = $derived(app.settings.get('workbench.language'));
	const chooseLanguage = (choice: LanguageChoice) => (first ? void switchLanguage(app, choice) : app.settings.set('workbench.language', choice));

	const theme = $derived(app.settings.get('workbench.colorTheme') ?? SYSTEM_THEME);
	const FAVOURITES = ['dark', 'light', 'github-dark', 'dracula', 'nord', 'catppuccin-latte', 'rose-pine'];
	let allThemes = $state(false);
	const themes = $derived.by(() => {
		const all = app.theme.themes();
		const some = all.filter((t) => FAVOURITES.includes(t.id) || t.id === theme);
		return allThemes ? all : some;
	});
	const systemTheme = $derived.by(() => {
		const all = app.theme.themes();
		return [all.find((t) => t.id === 'dark')!, all.find((t) => t.id === 'light')!];
	});

	// ---- uses ----
	const chosen = new SvelteSet<string>(untrack(() => setup.state.value.uses));
	const counts = new SvelteMap<string, number>();
	let looking = $state<AbortController>();
	let looked = $state('');
	const canLook = isTauri() && !isMobile;
	const number = new Intl.NumberFormat(locale());

	async function look() {
		const run = (looking = new AbortController());
		const { invoke } = await import('#lib/core/platform/backend.ts');
		const id = crypto.randomUUID();
		run.signal.addEventListener('abort', () => void invoke('search_cancel', { id }));
		try {
			const found = await invoke<FileKinds>('file_kinds', { id, names: TELLING_NAMES });
			if (run.signal.aborted) return;
			const suggested = suggestUses(found);
			counts.clear();
			for (const [use, count] of suggested) {
				counts.set(use, count);
				chosen.add(use);
			}
			const files = number.format(found.files);
			looked = suggested.size ? `Looked at the names of ${files} files. Change the choice as you like.` : 'Not enough files there to suggest something. Pick what fits you.';
		} catch (error) {
			app.log.warn(`Looking at the kinds of files failed: ${String(error)}`);
			looked = 'Your folders could not be looked at. Pick what fits you.';
		} finally {
			if (looking === run) looking = undefined;
		}
	}

	// ---- plugins ----
	const left = new SvelteSet<string>();
	const plugins = $derived.by(() => {
		const all = app.modules.list();
		// Not in this version: some need the desktop app.
		return modulesFor(chosen).flatMap((id) => all.find((m) => m.id === id) ?? []);
	});
	let busy = $state(false);

	async function finish(then?: () => unknown) {
		if (busy) return;
		busy = true;
		looking?.abort();
		await setup.finish([...chosen], plugins.filter((m) => !m.enabled && !left.has(m.id)).map((m) => m.id));
		close();
		await then?.();
	}
	async function skip() {
		looking?.abort();
		await setup.finish(setup.state.value.uses, []);
		close();
	}

	onMount(() => {
		// The title bar stays: the window can be moved and closed. What is under this cannot be reached.
		const bar = document.querySelector('.titlebar-row');
		const size = new ResizeObserver(() => (top = bar?.getBoundingClientRect().bottom ?? 0));
		if (bar) size.observe(bar);
		const under = [...document.querySelectorAll<HTMLElement>('.shell > :not(.titlebar-row)')].filter((el) => !el.inert);
		for (const el of under) el.inert = true;
		heading?.focus();
		return () => {
			size.disconnect();
			looking?.abort();
			for (const el of under) el.inert = false;
		};
	});
</script>

{#snippet swatch(tokens: Record<string, string>)}
	<span class="mini" style:background={tokens['--cc-bg-editor']}>
		<span class="mini-side" style:background={tokens['--cc-bg-panel']}></span>
		<span class="mini-lines">
			<i style:background={tokens['--cc-accent']} style:width="55%"></i>
			<i style:background={tokens['--cc-fg']} style:width="80%"></i>
			<i style:background={tokens['--cc-fg-muted']} style:width="40%"></i>
		</span>
	</span>
{/snippet}

<div class="first" style:top="{top}px" role="dialog" aria-modal="true" aria-label="Set up CreaCore" transition:fade={{ duration: 180 }}>
	<div class="glow a" aria-hidden="true"></div>
	<div class="glow b" aria-hidden="true"></div>

	<header>
		<ol class="steps" aria-label="Steps">
			{#each STEPS as name, i (name)}
				<li class:on={i === step} class:past={i < step} aria-current={i === step ? 'step' : undefined}><span class="sr">{name}</span></li>
			{/each}
		</ol>
		<button type="button" class="quiet" onclick={skip}>Skip</button>
	</header>

	<main>
		{#key step}
			<div class="page" in:fly={{ x: forward ? 28 : -28, duration: 220 }}>
				{#if step === 0}
					<img class="logo" src="/favicon.png" alt="" width="68" height="68" />
					<h1 bind:this={heading} tabindex="-1">Welcome to <span class="gradient">CreaCore</span></h1>
					<p class="lead">One place for your pictures, videos, notes, code and more. Your files stay on your own device.</p>

					<div class="field">
						<span class="label">Language</span>
						<Select value={language} options={languages} onchange={chooseLanguage} label="Language" style="width: 240px" />
					</div>

					<div class="field">
						<span class="label" id="first-theme">Theme</span>
						<div class="themes" class:all={allThemes} role="group" aria-labelledby="first-theme">
							<button type="button" class="theme" aria-pressed={theme === SYSTEM_THEME} onclick={() => app.settings.set('workbench.colorTheme', SYSTEM_THEME)}>
								<span class="both">{#each systemTheme as t (t.id)}{@render swatch(app.theme.resolvedTokens(t))}{/each}</span>
								<span class="name">System</span>
							</button>
							{#each themes as t (t.id)}
								<button type="button" class="theme" aria-pressed={theme === t.id} onclick={() => app.settings.set('workbench.colorTheme', t.id)}>
									{@render swatch(app.theme.resolvedTokens(t))}
									<span class="name">{t.label}</span>
								</button>
							{/each}
						</div>
						<button type="button" class="quiet" onclick={() => (allThemes = !allThemes)}>{#if allThemes}Fewer themes{:else}All themes{/if}</button>
					</div>
				{:else if step === 1}
					<h1 bind:this={heading} tabindex="-1">What do you <span class="gradient">work with?</span></h1>
					<p class="lead">Pick as many as you like. CreaCore turns on the extra tools for them. You can change this at any time under Plugins.</p>

					{#if canLook}
						<div class="look">
							<button type="button" class="pill" disabled={!!looking} onclick={look}>
								<FolderSearch size={17} aria-hidden="true" />
								{#if looking}Looking…{:else}Suggest from my files{/if}
							</button>
							<p role="status">{looked || 'Counts the kinds of files on your desktop and in your documents, by their names. No file is opened, and nothing leaves this computer.'}</p>
						</div>
					{/if}

					<div class="uses" class:looking={!!looking}>
						{#each USES as use (use.id)}
							{@const look = LOOKS[use.id]}
							{@const count = counts.get(use.id)}
							<button
								type="button"
								class="use"
								style:--from={look.from}
								style:--to={look.to}
								aria-pressed={chosen.has(use.id)}
								onclick={() => (chosen.has(use.id) ? chosen.delete(use.id) : chosen.add(use.id))}
							>
								<span class="tile"><look.icon size={21} aria-hidden="true" /></span>
								<span class="words">
									<strong>{use.title}</strong>
									<span>{use.text}</span>
									{#if count}<span class="count">{count === 1 ? '1 file' : `${number.format(count)} files`}</span>{/if}
								</span>
								<span class="tick" aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
							</button>
						{/each}
					</div>
				{:else}
					<h1 bind:this={heading} tabindex="-1">You are <span class="gradient">ready to go</span></h1>
					{#if plugins.length}
						<p class="lead">These plugins fit what you picked. Leave out what you do not need.</p>
						<ul class="plugins">
							{#each plugins as plugin (plugin.id)}
								<li>
									<label class:off={left.has(plugin.id)} title={plugin.description}>
										<input
											type="checkbox"
											checked={plugin.enabled || !left.has(plugin.id)}
											disabled={plugin.enabled || busy}
											onchange={(e) => (e.currentTarget.checked ? left.delete(plugin.id) : left.add(plugin.id))}
										/>
										<span><strong>{plugin.name}</strong>{#if plugin.enabled}<em>Already on</em>{/if}<small>{plugin.description}</small></span>
									</label>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="lead">All the basics are on already. CreaCore offers more when you open a file that needs it.</p>
					{/if}

					<h2>Where do you want to begin?</h2>
					<div class="begin">
						<button type="button" disabled={busy} onclick={() => finish(() => app.run('workspace.openFolder'))}>
							<FolderOpen size={22} aria-hidden="true" /><strong>Open a folder</strong><span>Your files, next to the editor</span>
						</button>
						<button type="button" disabled={busy} onclick={() => finish(() => openSite('tutorial'))}>
							<GraduationCap size={22} aria-hidden="true" /><strong>See the tutorial</strong><span>Short lessons to play with</span>
						</button>
						<button type="button" disabled={busy} onclick={() => finish()}>
							<Rocket size={22} aria-hidden="true" /><strong>Just start</strong><span>Look around by yourself</span>
						</button>
					</div>
				{/if}
			</div>
		{/key}
	</main>

	<footer>
		{#if step > 0}<button type="button" class="quiet" disabled={busy} onclick={() => go(step - 1)}><ArrowLeft size={16} aria-hidden="true" /> Back</button>{/if}
		{#if step < 2}
			<button type="button" class="next" onclick={() => go(step + 1)}>Continue <ArrowRight size={16} aria-hidden="true" /></button>
		{/if}
	</footer>
</div>

<style>
	.first {
		--gradient: linear-gradient(100deg, var(--cc-accent) 0%, color-mix(in oklab, var(--cc-accent) 45%, #a855d8) 100%);
		--card: color-mix(in srgb, var(--cc-bg-panel) 82%, transparent);
		position: fixed;
		inset: 0;
		/* Below menus and dialogs. */
		z-index: 900;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--cc-bg-editor);
		color: var(--cc-fg);
		font-size: 14px;
		line-height: 1.5;
	}
	.glow {
		position: absolute;
		width: 720px;
		height: 720px;
		border-radius: 50%;
		pointer-events: none;
	}
	.glow.a {
		top: -380px;
		left: -160px;
		background: radial-gradient(closest-side, color-mix(in srgb, var(--cc-accent) 24%, transparent), transparent);
	}
	.glow.b {
		right: -220px;
		bottom: -420px;
		background: radial-gradient(closest-side, color-mix(in srgb, #a855d8 20%, transparent), transparent);
	}
	header,
	footer {
		position: relative;
		display: flex;
		flex: none;
		align-items: center;
		justify-content: center;
		min-height: 64px;
		padding: 0 24px;
	}
	header > .quiet {
		position: absolute;
		right: 20px;
	}
	footer {
		gap: 12px;
		min-height: 76px;
		padding-bottom: env(safe-area-inset-bottom);
		border-top: 1px solid var(--cc-border);
		background: color-mix(in srgb, var(--cc-bg-editor) 80%, transparent);
	}
	.steps {
		display: flex;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.steps li {
		width: 8px;
		height: 8px;
		border-radius: 99px;
		background: var(--cc-border-strong);
		transition:
			width 0.25s ease,
			background 0.25s ease;
	}
	.steps .past {
		background: var(--cc-accent);
	}
	.steps .on {
		width: 30px;
		background: var(--gradient);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	main {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
		overflow: hidden auto;
	}
	/* In the middle when there is room, from the top when there is not. */
	.page {
		display: flex;
		flex-direction: column;
		align-items: center;
		width: min(980px, 100%);
		margin: auto;
		padding: 8px 24px 32px;
		text-align: center;
	}
	.logo {
		margin-bottom: 18px;
		filter: drop-shadow(0 10px 30px color-mix(in srgb, var(--cc-accent) 45%, transparent));
	}
	h1 {
		margin: 0;
		outline: none;
		font-size: clamp(30px, 5vw, 46px);
		font-weight: 800;
		line-height: 1.12;
		letter-spacing: -0.03em;
	}
	h2 {
		margin: 30px 0 14px;
		font-size: 18px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}
	.gradient {
		background: var(--gradient);
		background-clip: text;
		-webkit-background-clip: text;
		color: transparent;
	}
	.lead {
		max-width: 620px;
		margin: 14px 0 0;
		color: var(--cc-fg-muted);
		font-size: 16px;
	}
	button {
		font: inherit;
		color: inherit;
		cursor: pointer;
	}
	button:disabled {
		cursor: default;
		opacity: 0.6;
	}
	button:focus-visible,
	label:focus-within:has(:focus-visible) {
		outline: 2px solid var(--cc-focus-ring);
		outline-offset: 2px;
	}
	.quiet {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 36px;
		padding: 0 14px;
		border: 0;
		border-radius: 99px;
		background: none;
		color: var(--cc-fg-muted);
	}
	.quiet:hover:enabled {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.next {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 42px;
		padding: 0 24px;
		border: 0;
		border-radius: 99px;
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
		font-weight: 650;
		box-shadow: 0 8px 28px -8px color-mix(in srgb, var(--cc-accent) 70%, transparent);
		transition: transform 0.15s ease;
	}
	.next:hover {
		background: var(--cc-accent-hover);
		transform: translateY(-1px);
	}

	/* ---- look ---- */
	.field {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		margin-top: 28px;
	}
	.label {
		color: var(--cc-fg-muted);
		font-size: 12px;
		font-weight: 650;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.themes {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 10px;
		max-width: 500px;
	}
	.themes.all {
		max-width: 860px;
	}
	.theme {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 112px;
		padding: 6px 6px 7px;
		border: 1px solid var(--cc-border);
		border-radius: 12px;
		background: var(--card);
		transition: border-color 0.15s ease;
	}
	.theme:hover {
		border-color: var(--cc-border-strong);
	}
	.theme[aria-pressed='true'] {
		border-color: var(--cc-accent);
		box-shadow: 0 0 0 1px var(--cc-accent);
	}
	.name {
		overflow: hidden;
		font-size: 12px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mini {
		display: flex;
		flex: 1;
		height: 52px;
		min-height: 52px;
		overflow: hidden;
		border-radius: 7px;
	}
	.both {
		display: flex;
		overflow: hidden;
		border-radius: 7px;
	}
	.both .mini {
		border-radius: 0;
	}
	.mini-side {
		flex: none;
		width: 26%;
	}
	.mini-lines {
		display: flex;
		flex: 1;
		flex-direction: column;
		justify-content: center;
		gap: 6px;
		padding: 0 8px;
	}
	.mini-lines i {
		height: 4px;
		border-radius: 9px;
	}

	/* ---- uses ---- */
	.look {
		display: flex;
		align-items: center;
		gap: 16px;
		max-width: 760px;
		margin-top: 22px;
		padding: 10px 18px 10px 10px;
		border: 1px solid var(--cc-border);
		border-radius: 16px;
		background: var(--card);
		text-align: left;
	}
	.look p {
		margin: 0;
		color: var(--cc-fg-muted);
		font-size: 12.5px;
	}
	.pill {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 8px;
		min-height: 38px;
		padding: 0 16px;
		border: 1px solid color-mix(in srgb, var(--cc-accent) 55%, transparent);
		border-radius: 10px;
		background: var(--cc-accent-muted);
		font-weight: 600;
	}
	.pill:hover:enabled {
		border-color: var(--cc-accent);
	}
	.uses {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 12px;
		width: 100%;
		margin-top: 22px;
		transition: opacity 0.2s ease;
	}
	.uses.looking {
		opacity: 0.55;
	}
	.use {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 14px;
		padding: 16px;
		border: 1px solid var(--cc-border);
		border-radius: 16px;
		background: var(--card);
		text-align: left;
		transition:
			transform 0.15s ease,
			border-color 0.15s ease,
			background 0.15s ease;
	}
	.use:hover {
		border-color: var(--cc-border-strong);
		transform: translateY(-2px);
	}
	.use[aria-pressed='true'] {
		border-color: var(--from);
		background: color-mix(in srgb, var(--from) 13%, var(--cc-bg-panel));
		box-shadow: 0 0 0 1px var(--from);
	}
	.tile {
		display: grid;
		flex: none;
		place-items: center;
		width: 42px;
		height: 42px;
		border-radius: 12px;
		background: linear-gradient(135deg, var(--from), var(--to));
		color: #fff;
	}
	.words {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		min-width: 0;
		padding-right: 14px;
		color: var(--cc-fg-muted);
		font-size: 13px;
	}
	.words strong {
		color: var(--cc-fg);
		font-size: 14.5px;
		font-weight: 650;
	}
	.count {
		margin-top: 5px;
		padding: 1px 9px;
		border-radius: 99px;
		background: color-mix(in srgb, var(--from) 22%, transparent);
		color: var(--cc-fg);
		font-size: 11.5px;
	}
	.tick {
		position: absolute;
		top: 12px;
		right: 12px;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 1.5px solid var(--cc-border-strong);
		border-radius: 50%;
		color: transparent;
	}
	.use[aria-pressed='true'] .tick {
		border-color: transparent;
		background: var(--from);
		color: #fff;
	}

	/* ---- ready ---- */
	.plugins {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
		width: 100%;
		margin: 22px 0 0;
		padding: 0;
		list-style: none;
		text-align: left;
	}
	.plugins label {
		display: flex;
		gap: 10px;
		box-sizing: border-box;
		height: 100%;
		padding: 9px 12px;
		border: 1px solid var(--cc-border);
		border-radius: 12px;
		background: var(--card);
		cursor: pointer;
	}
	.plugins label.off > span {
		opacity: 0.55;
	}
	.plugins input {
		flex: none;
		width: 16px;
		height: 16px;
		margin: 3px 0 0;
		accent-color: var(--cc-accent);
	}
	.plugins strong {
		font-weight: 650;
	}
	.plugins em {
		margin-left: 8px;
		color: var(--cc-success);
		font-size: 12px;
		font-style: normal;
	}
	.plugins small {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 1;
		line-clamp: 1;
		color: var(--cc-fg-muted);
		font-size: 12.5px;
	}
	.begin {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 12px;
		width: 100%;
	}
	.begin button {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 18px 14px;
		border: 1px solid var(--cc-border);
		border-radius: 16px;
		background: var(--card);
		transition:
			transform 0.15s ease,
			border-color 0.15s ease;
	}
	.begin button:hover:enabled {
		border-color: var(--cc-accent);
		transform: translateY(-2px);
	}
	.begin :global(svg) {
		margin-bottom: 4px;
		color: var(--cc-accent);
	}
	.begin span {
		color: var(--cc-fg-muted);
		font-size: 13px;
	}

	@media (max-width: 860px) {
		.uses,
		.plugins {
			grid-template-columns: repeat(2, 1fr);
		}
	}
	@media (max-width: 620px) {
		.uses,
		.plugins,
		.begin {
			grid-template-columns: 1fr;
		}
		.page {
			padding: 0 16px 24px;
		}
		.lead {
			font-size: 15px;
		}
		.look {
			flex-direction: column;
			align-items: stretch;
			padding: 10px;
		}
		.use {
			padding: 12px;
		}
		.theme {
			width: 100px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.first *,
		.first {
			transition: none !important;
			animation: none !important;
		}
	}
</style>
