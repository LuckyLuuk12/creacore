<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Check from '@lucide/svelte/icons/check';
	import Play from '@lucide/svelte/icons/play';
	import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
	import { backToApp, hasCommand, SITE_ROOT } from '#lib/site/bridge.ts';

	interface Step {
		id: string;
		title: string;
		text: string;
		tips: string[];
		action?: { label: string; command: string };
	}

	const mod = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

	const steps: Step[] = [
		{
			id: 'palette',
			title: 'Find anything with the command palette',
			text: 'Every action in CreaCore has a name. The command palette lists them all: type a few letters and press Enter. You never have to remember where a menu item lives.',
			tips: [`Open it with ${mod}+Shift+P or F1.`, `${mod}+P jumps straight to a file, an open editor or a layout.`, 'Next to each command you see its keyboard shortcut, if it has one.'],
			action: { label: 'Open the command palette', command: 'workbench.showCommands' }
		},
		{
			id: 'folder',
			title: 'Open a folder to work in',
			text: isTauri()
				? 'CreaCore works on the files on your device. Open a folder and its files appear in the Explorer on the left, ready to open in the right editor.'
				: 'In the browser, CreaCore keeps files in this browser\'s own storage, or works on a real folder on your computer (in Chrome and Edge). Nothing is uploaded.',
			tips: [
				'Double-click a file to open it; images, videos, models, notes and code each get their own editor.',
				'Right-click files for New File, Rename, Move and Delete.',
				isTauri() ? 'Recent folders are on the welcome page for next time.' : 'Upload and download move files in and out of browser storage.'
			],
			action: { label: 'Open a folder', command: 'workspace.openFolder' }
		},
		{
			id: 'create',
			title: 'Make something',
			text: 'Start a new image to try the image editor: paint with brushes, add layers and text, select and move parts, and remove a background with one click.',
			tips: ['Pick a tool, and its options appear above the canvas.', 'Undo and redo keep working after you close and reopen the image.', 'Videos, 3D models and notes work the same way: open the file and start editing.'],
			action: { label: 'Create a new image', command: 'graphics.newImage' }
		},
		{
			id: 'layout',
			title: 'Arrange your workspace',
			text: 'Editors open as tabs. Drag a tab to the side of another to see them next to each other, or drag panels to the left, right or bottom. CreaCore remembers the layout for each kind of editor.',
			tips: [`Split the current editor with ${mod}+\\.`, `${mod}+J hides or shows the bottom panel.`, 'Lost a panel? View, Appearance, Reset Layout puts everything back.'],
			action: { label: 'Split the editor', command: 'editor.splitRight' }
		},
		{
			id: 'theme',
			title: 'Make it yours',
			text: 'Switch between light and dark, or open the theme editor and change any colour. Right-click the toolbar to move, hide or show its buttons.',
			tips: [`Settings are one shortcut away: ${mod}+,.`, 'The theme button in the toolbar flips between light and dark.', 'Every change applies immediately; there is nothing to save.'],
			action: { label: 'Open the theme editor', command: 'preferences.openThemeEditor' }
		},
		{
			id: 'plugins',
			title: 'Turn features on and off',
			text: 'Each feature of CreaCore is a plugin. Turn off what you never use to keep things calm, and turn on extras such as Spotify or Device Sync when you want them. No restart needed.',
			tips: [`Open Plugins with ${mod}+Shift+X.`, 'A plugin that is off adds nothing: no buttons, no menus, no background work.'],
			action: { label: 'Open Plugins', command: 'preferences.openPlugins' }
		},
		{
			id: 'sync',
			title: isMobile ? 'Connect your computer' : 'Connect your phone',
			text: 'With Device Sync on, a phone and a computer (or the browser) can pair by scanning a code, then browse and edit each other\'s shared folders and send files. Connections are encrypted and you choose what each device may do.',
			tips: ['Turn on the Device Sync plugin first, then open Devices.', 'Only devices you approve can connect, and only to the folders you share.'],
			action: { label: 'Open Devices', command: 'sync.show' }
		},
		{
			id: 'shortcuts',
			title: 'Learn the shortcuts',
			text: 'The keyboard shortcuts list shows every shortcut, and lets you change them. Click one, press the new keys, done.',
			tips: ['Search by command name or by the keys themselves.', 'The documentation has a short list of the ones worth knowing.'],
			action: { label: 'Show keyboard shortcuts', command: 'preferences.openKeybindings' }
		}
	];

	const KEY = 'creacore.site.tutorial';
	let done = $state<string[]>(read());

	function read(): string[] {
		try {
			const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
			return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
		} catch {
			return [];
		}
	}

	function toggle(id: string) {
		done = done.includes(id) ? done.filter((d) => d !== id) : [...done, id];
		try {
			localStorage.setItem(KEY, JSON.stringify(done));
		} catch {
			// Progress is a nicety; without storage it lasts until the page closes.
		}
	}

	async function tryIt(step: Step) {
		if (!step.action) return;
		if (!done.includes(step.id)) toggle(step.id);
		await backToApp(step.action.command);
	}

	const progress = $derived(Math.round((done.filter((d) => steps.some((s) => s.id === d)).length / steps.length) * 100));
</script>

<svelte:head>
	<title>Tutorial · CreaCore</title>
</svelte:head>

<section class="page-hero">
	<div class="container">
		<span class="eyebrow">Tutorial</span>
		<h1>Get to know CreaCore in five minutes</h1>
		<p class="lead">Eight short steps. Each "Try it" button takes you into the app and does it there; come back here from Help, Tutorial.</p>
		<div class="progress" role="progressbar" aria-valuenow={progress} aria-valuemin="0" aria-valuemax="100" aria-label="Tutorial progress">
			<div class="bar"><span style="width: {progress}%"></span></div>
			<span class="muted">{progress}% done</span>
		</div>
	</div>
</section>

<section class="section steps-section">
	<div class="container">
		<ol class="steps">
			{#each steps as step, i (step.id)}
				{@const isDone = done.includes(step.id)}
				<li class="step card" class:done={isDone}>
					<div class="number" aria-hidden="true">
						{#if isDone}<Check size={18} />{:else}{i + 1}{/if}
					</div>
					<div class="body">
						<h2>{step.title}</h2>
						<p class="muted">{step.text}</p>
						<ul>
							{#each step.tips as tip (tip)}<li>{tip}</li>{/each}
						</ul>
						<div class="actions">
							{#if step.action}
								{@const available = hasCommand(step.action.command)}
								<button
									type="button"
									class="btn small primary"
									disabled={!available}
									title={available ? undefined : 'Turn on the plugin for this first, in Plugins'}
									onclick={() => tryIt(step)}
								>
									<Play size={13} aria-hidden="true" /> Try it: {step.action.label}
								</button>
							{/if}
							<button type="button" class="btn small" aria-pressed={isDone} onclick={() => toggle(step.id)}>
								{isDone ? 'Done' : 'Mark as done'}
							</button>
						</div>
					</div>
				</li>
			{/each}
		</ol>

		<div class="next card">
			<div>
				<h2>Want the details?</h2>
				<p class="muted">The documentation covers every part of the app, the plugins, Device Sync and the web version.</p>
			</div>
			<a class="btn primary" href="{SITE_ROOT}/docs">Read the documentation <ArrowRight size={16} aria-hidden="true" /></a>
		</div>
	</div>
</section>

<style>
	.progress {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-top: 10px;
		font-size: 0.9rem;
	}
	.bar {
		width: min(320px, 60vw);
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
	.steps-section {
		padding-top: 56px;
	}
	.steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 18px;
		max-width: 860px;
	}
	.step {
		display: grid;
		grid-template-columns: 48px 1fr;
		gap: 20px;
		transition: border-color 0.2s ease;
	}
	.step.done {
		border-color: rgba(63, 185, 80, 0.35);
	}
	.number {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 50%;
		background: rgba(91, 155, 255, 0.14);
		color: var(--site-blue);
		font-weight: 750;
		font-size: 1.05rem;
	}
	.step.done .number {
		background: rgba(63, 185, 80, 0.16);
		color: #3fb950;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}
	.body h2 {
		font-size: 1.3rem;
	}
	.body ul {
		margin: 0;
		padding-left: 18px;
		color: var(--site-fg-muted);
		font-size: 0.93rem;
	}
	.body li {
		margin: 4px 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-top: 6px;
	}
	.next {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px;
		flex-wrap: wrap;
		max-width: 860px;
		margin-top: 40px;
	}
	.next h2 {
		font-size: 1.4rem;
		margin-bottom: 6px;
	}
	@media (max-width: 560px) {
		.step {
			grid-template-columns: 1fr;
			gap: 12px;
		}
	}
</style>
