<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Box from '@lucide/svelte/icons/box';
	import Code from '@lucide/svelte/icons/code';
	import Download from '@lucide/svelte/icons/download';
	import Film from '@lucide/svelte/icons/film';
	import GitBranch from '@lucide/svelte/icons/git-branch';
	import Globe from '@lucide/svelte/icons/globe';
	import GraduationCap from '@lucide/svelte/icons/graduation-cap';
	import Image from '@lucide/svelte/icons/image';
	import Laptop from '@lucide/svelte/icons/laptop';
	import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
	import Lock from '@lucide/svelte/icons/lock';
	import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
	import Palette from '@lucide/svelte/icons/palette';
	import Puzzle from '@lucide/svelte/icons/puzzle';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
	import { REPOSITORY } from '#lib/app/release-notes.ts';
	import { appRunning, backToApp, SITE_ROOT } from '#lib/site/bridge.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';

	const fromApp = appRunning() || isTauri();

	const tools = [
		{ icon: Image, color: '#e2558f', title: 'Image editing', text: 'Layers, brushes, selections, reading text and one-click background removal, all on your own device.' },
		{ icon: Film, color: '#f08a3c', title: 'Video editing', text: 'Cut, trim and arrange clips on several tracks, with movement, transitions and captions from speech. Export to MP4, WebM and more.' },
		{ icon: Box, color: '#22b8a8', title: '3D models', text: 'Open and edit Blockbench and Minecraft models: cubes, groups, textures and animations.' },
		{ icon: Code, color: '#5b9bff', title: 'Code and notes', text: 'A code editor with search across files, and notes with links, a graph, tasks, math and diagrams.' },
		{ icon: GitBranch, color: '#7c6cf5', title: 'Source control', text: 'See changes, stage, commit and switch branches without leaving your work.' },
		{ icon: MonitorSmartphone, color: '#3fb950', title: 'Device sync', text: 'Pair your phone and computer: edit shared folders, send files and back up photos, encrypted.' }
	];

	const principles = [
		{ icon: Lock, title: 'Your files stay yours', text: 'No accounts, no uploads, no tracking. CreaCore works on the files on your device, even in the browser.' },
		{ icon: LayoutDashboard, title: 'Arrange it your way', text: 'Dock panels anywhere, split editors, save layouts and move or hide every toolbar button.' },
		{ icon: Puzzle, title: 'Only what you need', text: 'Every feature is a plugin. Turn them on and off without restarting.' },
		{ icon: Palette, title: 'Make it look right', text: 'A set of light and dark themes, and a theme editor to change every colour.' }
	];

	const platforms = [
		{ icon: Laptop, title: 'Desktop', text: 'Windows, macOS and Linux, with every feature.' },
		{ icon: Smartphone, title: 'Android', text: 'A phone layout made for touch, with sync to your computer.' },
		{ icon: Globe, title: 'Web', text: 'Runs entirely in your browser. Nothing to install.' }
	];
</script>

<svelte:head>
	<title>CreaCore: one workspace for every creative tool</title>
</svelte:head>

<section class="hero">
	<div class="glow" aria-hidden="true"></div>
	<div class="container hero-inner">
		<span class="eyebrow"><WandSparkles size={14} aria-hidden="true" /> Open source · local-first</span>
		<h1>One workspace.<br /><span class="gradient-text">Every creative tool.</span></h1>
		<p class="lead">
			CreaCore brings image editing, video, 3D models, code and notes together in one calm, configurable editor, on your computer, your phone or in
			the browser.
		</p>
		<div class="cta">
			<a class="btn primary" href="{SITE_ROOT}/tutorial"><GraduationCap size={17} aria-hidden="true" /> Start the tutorial</a>
			{#if fromApp}
				<button type="button" class="btn" onclick={() => backToApp()}>Back to CreaCore <ArrowRight size={16} aria-hidden="true" /></button>
			{:else}
				<button type="button" class="btn" onclick={() => backToApp()}>Open in the browser <ArrowRight size={16} aria-hidden="true" /></button>
				<a class="btn" href="{REPOSITORY}/releases"><Download size={16} aria-hidden="true" /> Download</a>
			{/if}
		</div>

		<!-- A sketch of the workbench, drawn with CSS. -->
		<div class="mock" aria-hidden="true">
			<div class="mock-bar"><span></span><span></span><span></span><i></i></div>
			<div class="mock-body">
				<div class="mock-rail"><b></b><b></b><b></b><b></b></div>
				<div class="mock-side">
					<em style="width: 70%"></em><em style="width: 55%"></em><em style="width: 80%"></em><em style="width: 45%"></em><em style="width: 62%"></em>
				</div>
				<div class="mock-main">
					<div class="mock-tabs"><u class="on"></u><u></u><u></u></div>
					<div class="mock-canvas">
						<div class="blob a"></div>
						<div class="blob b"></div>
						<div class="blob c"></div>
					</div>
					<div class="mock-timeline"><s style="left: 4%; width: 30%"></s><s style="left: 38%; width: 22%"></s><s style="left: 64%; width: 28%"></s></div>
				</div>
			</div>
		</div>
	</div>
</section>

<section class="section">
	<div class="container">
		<div class="section-head center">
			<span class="eyebrow">What's inside</span>
			<h2>Stop switching between apps</h2>
			<p class="lead">The tools you reach for every day, sharing one set of files, one layout and one set of shortcuts.</p>
		</div>
		<div class="grid">
			{#each tools as tool (tool.title)}
				<article class="card feature">
					<div class="icon-badge" style="background: {tool.color}"><tool.icon size={22} aria-hidden="true" /></div>
					<h3>{tool.title}</h3>
					<p class="muted">{tool.text}</p>
				</article>
			{/each}
		</div>
	</div>
</section>

<section class="section band">
	<div class="container split">
		<div class="section-head">
			<span class="eyebrow">How it feels</span>
			<h2>Simple on the surface.<br />Configurable all the way down.</h2>
			<p class="lead">
				CreaCore starts small and grows with you. Everything you see can be moved, hidden or swapped, and nothing runs unless you turn it on.
			</p>
			<a class="more" href="{SITE_ROOT}/docs">Read the documentation <ArrowRight size={15} aria-hidden="true" /></a>
		</div>
		<div class="principles">
			{#each principles as item (item.title)}
				<div class="principle">
					<item.icon size={20} aria-hidden="true" />
					<div>
						<h3>{item.title}</h3>
						<p class="muted">{item.text}</p>
					</div>
				</div>
			{/each}
		</div>
	</div>
</section>

<section class="section">
	<div class="container">
		<div class="section-head center">
			<span class="eyebrow">Everywhere you work</span>
			<h2>One app, three ways to run it</h2>
		</div>
		<div class="platforms">
			{#each platforms as item (item.title)}
				<div class="card platform">
					<item.icon size={28} aria-hidden="true" />
					<h3>{item.title}</h3>
					<p class="muted">{item.text}</p>
				</div>
			{/each}
		</div>
	</div>
</section>

<section class="section">
	<div class="container">
		<div class="final">
			<h2>Ready to make something?</h2>
			<p class="lead">The tutorial takes about five minutes and shows you around with real buttons that open the real thing.</p>
			<div class="cta">
				<a class="btn primary" href="{SITE_ROOT}/tutorial">Start the tutorial <ArrowRight size={16} aria-hidden="true" /></a>
				<button type="button" class="btn" onclick={() => backToApp()}>{fromApp ? 'Back to CreaCore' : 'Open CreaCore'}</button>
			</div>
		</div>
	</div>
</section>

<style>
	.hero {
		position: relative;
		padding: 88px 0 40px;
		overflow: hidden;
	}
	.glow {
		position: absolute;
		inset: -200px -20% auto;
		height: 760px;
		background:
			radial-gradient(ellipse 50% 45% at 30% 40%, rgba(91, 155, 255, 0.28), transparent 70%),
			radial-gradient(ellipse 45% 40% at 70% 35%, rgba(124, 108, 245, 0.26), transparent 70%),
			radial-gradient(ellipse 30% 30% at 55% 70%, rgba(193, 96, 216, 0.16), transparent 70%);
		filter: blur(10px);
		pointer-events: none;
	}
	.hero-inner {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 24px;
	}
	.hero .lead {
		margin: 0 auto;
	}
	.cta {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 12px;
		margin-top: 8px;
	}

	.mock {
		width: 100%;
		max-width: 980px;
		margin-top: 48px;
		border: 1px solid var(--site-border-strong);
		border-radius: 18px;
		background: #0e1119;
		box-shadow:
			0 40px 120px -30px rgba(91, 155, 255, 0.35),
			0 0 0 1px rgba(255, 255, 255, 0.03) inset;
		overflow: hidden;
		text-align: left;
		transform: perspective(1600px) rotateX(6deg);
		transform-origin: top center;
	}
	.mock-bar {
		display: flex;
		align-items: center;
		gap: 7px;
		height: 34px;
		padding: 0 14px;
		border-bottom: 1px solid var(--site-border);
		background: #11141d;
	}
	.mock-bar span {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: rgba(255, 255, 255, 0.14);
	}
	.mock-bar i {
		margin-left: 16px;
		width: 160px;
		height: 8px;
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.08);
	}
	.mock-body {
		display: grid;
		grid-template-columns: 46px 200px 1fr;
		height: clamp(220px, 38vw, 400px);
	}
	.mock-rail {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		padding-top: 14px;
		border-right: 1px solid var(--site-border);
	}
	.mock-rail b {
		width: 20px;
		height: 20px;
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.1);
	}
	.mock-rail b:first-child {
		background: var(--site-blue);
	}
	.mock-side {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 18px 16px;
		border-right: 1px solid var(--site-border);
	}
	.mock-side em {
		display: block;
		height: 8px;
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.09);
	}
	.mock-main {
		display: grid;
		grid-template-rows: 32px 1fr 64px;
		min-width: 0;
	}
	.mock-tabs {
		display: flex;
		gap: 2px;
		padding: 0 8px;
		border-bottom: 1px solid var(--site-border);
		align-items: flex-end;
	}
	.mock-tabs u {
		width: 90px;
		height: 24px;
		border-radius: 6px 6px 0 0;
		background: rgba(255, 255, 255, 0.04);
	}
	.mock-tabs u.on {
		background: rgba(255, 255, 255, 0.1);
		box-shadow: inset 0 2px 0 var(--site-blue);
	}
	.mock-canvas {
		position: relative;
		margin: 18px;
		border-radius: 10px;
		background:
			linear-gradient(45deg, rgba(255, 255, 255, 0.025) 25%, transparent 25%, transparent 75%, rgba(255, 255, 255, 0.025) 75%),
			linear-gradient(45deg, rgba(255, 255, 255, 0.025) 25%, transparent 25%, transparent 75%, rgba(255, 255, 255, 0.025) 75%);
		background-size: 22px 22px;
		background-position:
			0 0,
			11px 11px;
		overflow: hidden;
	}
	.blob {
		position: absolute;
		border-radius: 50%;
		filter: blur(2px);
	}
	.blob.a {
		width: 38%;
		aspect-ratio: 1;
		left: 14%;
		top: 12%;
		background: radial-gradient(circle at 35% 35%, #8bb8ff, #5b9bff 45%, #3b5fd0);
	}
	.blob.b {
		width: 30%;
		aspect-ratio: 1;
		left: 46%;
		top: 30%;
		background: radial-gradient(circle at 35% 35%, #b4a9ff, #7c6cf5 50%, #4d3fc0);
		mix-blend-mode: screen;
	}
	.blob.c {
		width: 16%;
		aspect-ratio: 1;
		left: 70%;
		top: 8%;
		background: radial-gradient(circle at 35% 35%, #ff9ec4, #e2558f 55%, #a8326a);
	}
	.mock-timeline {
		position: relative;
		margin: 0 18px 14px;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.03);
	}
	.mock-timeline s {
		position: absolute;
		top: 12px;
		height: 22px;
		border-radius: 6px;
		background: linear-gradient(90deg, rgba(91, 155, 255, 0.55), rgba(124, 108, 245, 0.55));
	}

	.feature {
		transition:
			transform 0.2s ease,
			border-color 0.2s ease;
	}
	.feature:hover {
		transform: translateY(-3px);
		border-color: var(--site-border-strong);
	}
	.feature h3 {
		margin-bottom: 8px;
	}

	.band {
		border-top: 1px solid var(--site-border);
		border-bottom: 1px solid var(--site-border);
		background: linear-gradient(180deg, rgba(91, 155, 255, 0.04), rgba(124, 108, 245, 0.03));
	}
	.split {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 56px;
		align-items: center;
	}
	.split .section-head {
		margin-bottom: 0;
	}
	.more {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-weight: 600;
	}
	.principles {
		display: grid;
		gap: 26px;
	}
	.principle {
		display: flex;
		gap: 16px;
		color: var(--site-blue);
	}
	.principle h3 {
		margin-bottom: 4px;
	}

	.platforms {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 18px;
	}
	.platform {
		display: flex;
		flex-direction: column;
		gap: 10px;
		color: var(--site-violet);
	}

	.final {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
		padding: 64px 24px;
		border: 1px solid var(--site-border-strong);
		border-radius: 24px;
		background:
			radial-gradient(ellipse at 30% 0%, rgba(91, 155, 255, 0.2), transparent 60%),
			radial-gradient(ellipse at 80% 100%, rgba(124, 108, 245, 0.2), transparent 60%),
			var(--site-bg-raised);
		text-align: center;
	}

	@media (max-width: 860px) {
		.split,
		.platforms {
			grid-template-columns: 1fr;
		}
		.mock-body {
			grid-template-columns: 40px 1fr;
		}
		.mock-side {
			display: none;
		}
		.mock {
			transform: none;
		}
	}
</style>
