<script lang="ts">
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import Bug from '@lucide/svelte/icons/bug';
	import Code from '@lucide/svelte/icons/code';
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import { REPOSITORY } from '#lib/app/release-notes.ts';
	import { SITE_ROOT } from '#lib/site/bridge.ts';

	const ways = [
		{
			icon: Bug,
			color: '#e2558f',
			title: 'Report a problem',
			text: 'Something broken or confusing? Open an issue with what you did, what happened and, if you can, the log from the Output panel.',
			href: `${REPOSITORY}/issues/new`,
			label: 'Open an issue'
		},
		{
			icon: Lightbulb,
			color: '#f0b429',
			title: 'Suggest an idea',
			text: 'A tool you miss, a workflow that could be smoother, a plugin you would build? Ideas are welcome as issues too.',
			href: `${REPOSITORY}/issues`,
			label: 'See the issues'
		},
		{
			icon: ShieldCheck,
			color: '#3fb950',
			title: 'Report a security issue',
			text: 'Please do not post security problems publicly. Report them privately through GitHub, and they will be looked at first.',
			href: `${REPOSITORY}/security/advisories/new`,
			label: 'Report privately'
		},
		{
			icon: Code,
			color: '#5b9bff',
			title: 'Contribute',
			text: 'CreaCore is open source. Read the code, try a change, or send a pull request.',
			href: REPOSITORY,
			label: 'View the source'
		}
	];
</script>

<svelte:head>
	<title>Contact · CreaCore</title>
</svelte:head>

<section class="page-hero">
	<div class="container">
		<span class="eyebrow">Contact</span>
		<h1>Get in touch</h1>
		<p class="lead">CreaCore is built in the open on GitHub. That is the best place for questions, problems and ideas, and where you can follow what happens to them.</p>
	</div>
</section>

<section class="section">
	<div class="container">
		<div class="ways">
			{#each ways as way (way.title)}
				<article class="card way">
					<div class="icon-badge" style="background: {way.color}"><way.icon size={22} aria-hidden="true" /></div>
					<h2>{way.title}</h2>
					<p class="muted">{way.text}</p>
					<a class="btn small" href={way.href}>{way.label} <ArrowUpRight size={14} aria-hidden="true" /></a>
				</article>
			{/each}
		</div>
		<p class="muted note">
			Before you write, the <a href="{SITE_ROOT}/docs#trouble">troubleshooting tips</a> may already have the answer. Never send passwords, tokens or private files in an issue: issues
			are public.
		</p>
	</div>
</section>

<style>
	.ways {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 18px;
	}
	.way {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
	}
	.way h2 {
		font-size: 1.3rem;
	}
	.way .btn {
		margin-top: auto;
	}
	.note {
		margin-top: 32px;
		font-size: 0.93rem;
	}
	@media (max-width: 720px) {
		.ways {
			grid-template-columns: 1fr;
		}
	}
</style>
