<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Check from '@lucide/svelte/icons/check';
	import Play from '@lucide/svelte/icons/play';
	import Power from '@lucide/svelte/icons/power';
	import { page } from '$app/state';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { backToApp, hasCommand, pluginState, SITE_ROOT, turnOnPlugin } from '#lib/site/bridge.ts';
	import Preview from '#lib/site/previews/Preview.svelte';
	import { TOPIC_GROUPS, TOPICS, type Topic } from '#lib/site/topics.ts';

	const KEY = 'creacore.site.tutorial';
	let done = $state<string[]>(read());
	let query = $state('');
	let failed = $state('');
	let top = $state<HTMLElement>();
	let list = $state<HTMLElement>();

	const topic = $derived(TOPICS.find((t) => `#${t.id}` === page.url.hash) ?? TOPICS[0]!);
	const index = $derived(TOPICS.indexOf(topic));
	const group = $derived(TOPIC_GROUPS.find((g) => g.topics.includes(topic))!);
	const plugin = $derived(pluginState(topic.modules[0]!));
	const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean));
	const groups = $derived(
		TOPIC_GROUPS.map((g) => ({ ...g, topics: g.topics.filter((t) => words.every((w) => `${t.title} ${t.text} ${t.tips.join(' ')}`.toLowerCase().includes(w))) })).filter((g) => g.topics.length)
	);
	const count = $derived(TOPICS.filter((t) => done.includes(t.id)).length);

	// Another topic: from its top, below the bar. The first one shown stays with the page's heading, unless it was asked for.
	let shown = '';
	$effect(() => {
		const id = topic.id;
		if (shown ? shown !== id : page.url.hash) top?.scrollIntoView({ behavior: 'instant' });
		shown = id;
		failed = '';
		// Only the list itself scrolls, to keep the page where it is.
		const link = list?.querySelector<HTMLElement>(`a[href="#${id}"]`);
		if (!list || !link) return;
		const y = link.getBoundingClientRect().top - list.getBoundingClientRect().top;
		if (y < 0 || y > list.clientHeight - 40) list.scrollTop += y - list.clientHeight / 2;
	});

	function read(): string[] {
		try {
			const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
			return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
		} catch {
			return [];
		}
	}

	function mark(id: string, on = true) {
		done = on ? [...done.filter((d) => d !== id), id] : done.filter((d) => d !== id);
		try {
			localStorage.setItem(KEY, JSON.stringify(done));
		} catch {
			// Progress is a nicety; without storage it lasts until the page closes.
		}
	}

	async function tryIt(t: Topic) {
		mark(t.id);
		await backToApp(t.action!.command);
	}

	async function turnOn(t: Topic) {
		failed = '';
		try {
			await turnOnPlugin(t.modules[0]!);
		} catch (error) {
			failed = `That did not work: ${error instanceof Error ? error.message : String(error)}`;
		}
	}
</script>

<svelte:head>
	<title>{topic.title} · CreaCore Tutorial</title>
</svelte:head>

<section class="page-hero">
	<div class="container">
		<span class="eyebrow">Tutorial</span>
		<h1>See what CreaCore can do</h1>
		<p class="lead">Every feature in a few lines, with a small preview to play with. Start with the first steps, or pick what you need. In the app, right-click a button and choose Show in Tutorial to come straight to its part.</p>
		<div class="progress" role="progressbar" aria-valuenow={count} aria-valuemin="0" aria-valuemax={TOPICS.length} aria-label="Tutorial progress">
			<div class="bar"><span style="width: {(count / TOPICS.length) * 100}%"></span></div>
			<span class="muted">{count} of {TOPICS.length} seen</span>
		</div>
	</div>
</section>

<div class="container layout" bind:this={top}>
	<aside aria-label="Topics">
		<input type="search" bind:value={query} placeholder="Search the tutorial" aria-label="Search the tutorial" />
		<nav bind:this={list}>
			{#each groups as g (g.title)}
				<h2>{g.title}</h2>
				{#each g.topics as t (t.id)}
					<a href="#{t.id}" class:current={t === topic} aria-current={t === topic ? 'true' : undefined}>{t.title}{#if done.includes(t.id)}<Check size={14} aria-label="Seen" />{/if}</a>
				{/each}
			{:else}
				<p class="muted">Nothing about that. The <a href="{SITE_ROOT}/docs">documentation</a> may know more.</p>
			{/each}
		</nav>
		<select aria-label="Topic" value={topic.id} onchange={(e) => (location.hash = e.currentTarget.value)}>
			{#each TOPIC_GROUPS as g (g.title)}<optgroup label={g.title}>{#each g.topics as t (t.id)}<option value={t.id}>{t.title}</option>{/each}</optgroup>{/each}
		</select>
	</aside>

	<article>
		<span class="eyebrow">{group.title}</span>
		<h2>{topic.title}</h2>
		<p class="muted text">{topic.text}</p>
		<Preview id={topic.id} title={topic.title} />
		<p class="hint"><strong>Try it here:</strong> {topic.hint}</p>
		<ul>
			{#each topic.tips as tip (tip)}<li>{tip}</li>{/each}
		</ul>
		<div class="actions">
			{#if plugin === 'missing'}
				<span class="muted">{isTauri() ? 'Not available on this device.' : 'This one is only in the desktop app.'}</span>
			{:else if plugin === 'off'}
				<button type="button" class="btn small primary" onclick={() => turnOn(topic)}><Power size={13} aria-hidden="true" /> Turn on this plugin</button>
				<span class="muted">It is off now.</span>
			{:else if topic.action && hasCommand(topic.action.command)}
				<button type="button" class="btn small primary" onclick={() => tryIt(topic)}><Play size={13} aria-hidden="true" /> In the app: {topic.action.label}</button>
			{/if}
			<button type="button" class="btn small" aria-pressed={done.includes(topic.id)} onclick={() => mark(topic.id, !done.includes(topic.id))}>{done.includes(topic.id) ? 'Mark as not seen' : 'Mark as seen'}</button>
		</div>
		{#if failed}<p role="alert">{failed}</p>{/if}
		<div class="steps">
			{#if TOPICS[index - 1]}<a href="#{TOPICS[index - 1]!.id}"><ArrowLeft size={16} aria-hidden="true" /> {TOPICS[index - 1]!.title}</a>{/if}
			{#if TOPICS[index + 1]}<a class="next" href="#{TOPICS[index + 1]!.id}" onclick={() => mark(topic.id)}>{TOPICS[index + 1]!.title} <ArrowRight size={16} aria-hidden="true" /></a>
			{:else}<a class="next" href="{SITE_ROOT}/docs" onclick={() => mark(topic.id)}>Read the documentation <ArrowRight size={16} aria-hidden="true" /></a>{/if}
		</div>
	</article>
</div>

<style>
	.progress {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-top: 10px;
		font-size: 0.9rem;
	}
	.bar {
		width: min(320px, 50vw);
		height: 8px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.08);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--site-gradient);
		border-radius: inherit;
		transition: width 0.3s ease;
	}
	.layout {
		display: grid;
		grid-template-columns: 250px minmax(0, 1fr);
		gap: 48px;
		padding-top: 40px;
		padding-bottom: 72px;
		scroll-margin-top: 56px;
	}
	aside {
		position: sticky;
		top: 88px;
		align-self: start;
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-height: calc(100vh - 110px);
	}
	aside input,
	aside select {
		width: 100%;
		padding: 9px 14px;
		border: 1px solid var(--site-border-strong);
		border-radius: 10px;
		background: var(--site-bg-raised);
		color: var(--site-fg);
		font: inherit;
		font-size: 0.92rem;
	}
	aside select {
		display: none;
	}
	aside nav {
		display: flex;
		flex-direction: column;
		overflow-y: auto;
		font-size: 0.9rem;
	}
	aside h2 {
		margin: 16px 0 6px;
		font-size: 0.75rem;
		font-weight: 650;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--site-fg-subtle);
	}
	aside nav a {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 5px 12px;
		border-left: 2px solid var(--site-border);
		color: var(--site-fg-muted);
		line-height: 1.35;
	}
	aside nav a :global(svg) {
		flex: none;
		color: #3fb950;
	}
	aside nav a:hover {
		color: var(--site-fg);
		text-decoration: none;
	}
	aside nav a.current {
		border-left-color: var(--site-blue);
		color: var(--site-fg);
	}
	article {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
		max-width: 780px;
	}
	article h2 {
		font-size: clamp(1.5rem, 3vw, 2.1rem);
	}
	.text {
		max-width: 44rem;
	}
	.hint {
		font-size: 0.93rem;
	}
	.hint strong {
		color: var(--site-blue);
	}
	ul {
		margin: 0;
		padding-left: 18px;
		color: var(--site-fg-muted);
		font-size: 0.95rem;
	}
	li {
		margin: 4px 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		font-size: 0.9rem;
	}
	.steps {
		display: flex;
		justify-content: space-between;
		gap: 20px;
		padding-top: 20px;
		border-top: 1px solid var(--site-border);
		font-size: 0.93rem;
	}
	.steps a {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.steps .next {
		margin-left: auto;
		text-align: right;
	}
	@media (max-width: 860px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
			gap: 24px;
			padding-top: 24px;
		}
		aside {
			position: static;
		}
		aside nav,
		aside input {
			display: none;
		}
		aside select {
			display: block;
		}
	}
</style>
