<script lang="ts">
	import { Popover } from 'bits-ui';
	import { onMount } from 'svelte';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Download from '@lucide/svelte/icons/download';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { getApp } from '#lib/app/app-context.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import { REPOSITORY, releaseNotes, type ReleaseNotes } from '#lib/app/release-notes.ts';
	import { updates } from '#lib/app/updates.svelte.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import type { HoverMenus } from './hover-menus.svelte.ts';

	let { menus }: { menus: HoverMenus } = $props();
	const ID = 'brand';
	const isOpen = () => menus.open === ID;

	/**
	 * The logo and name at the start of the title bar. Clicking opens a small
	 * card with the version, the update buttons, credits and the release notes
	 * (of the waiting update, else of this version); a dot marks a waiting update.
	 */
	const app = getApp();
	const version = $derived(app.info?.version ?? '');

	const STATUS: Record<typeof updates.status, string> = {
		idle: 'Updates have not been checked yet.',
		unconfigured: 'This build does not receive updates.',
		checking: 'Checking for updates…',
		upToDate: 'You have the latest version.',
		available: '',
		installing: 'Installing the update…',
		error: 'Could not check for updates.'
	};
	const message = $derived(
		updates.status === 'available' && updates.update
			? `Version ${updates.update.version} is available.`
			: updates.status === 'installing' && updates.progress !== undefined
				? `Installing the update… ${Math.round(updates.progress * 100)}%`
				: STATUS[updates.status]
	);

	onMount(() => {
		// A quiet check, so the dot can show; failures only show when the card is opened.
		if (isTauri() && updates.status === 'idle') void updates.check();
	});

	// ---- release notes -----------------------------------------------------------------

	let notesOpen = $state(false);
	let notes = $state<ReleaseNotes>();
	let notesHtml = $state('');
	let notesState = $state<'idle' | 'loading' | 'done' | 'error'>('idle');
	/** The version the shown notes were asked for. */
	let notesFor = '';
	const notesVersion = $derived(updates.update?.version ?? version);

	async function loadNotes(forVersion: string, given?: string) {
		notesFor = forVersion;
		notesState = 'loading';
		try {
			const found = await releaseNotes(forVersion, given);
			// The renderer and sanitizer only load when the notes are first opened.
			const [{ renderMarkdown }, { default: DOMPurify }] = await Promise.all([import('#lib/modules/markdown/render.ts'), import('dompurify')]);
			if (forVersion !== notesVersion) return;
			notes = found;
			notesHtml = found?.body.trim()
				? DOMPurify.sanitize(renderMarkdown(found.body, { breaks: true }).html, { FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'script', 'img'] })
				: '';
			notesState = 'done';
		} catch {
			notesState = 'error';
		}
	}

	$effect(() => {
		const v = notesVersion;
		// Once when first opened, and again when an update turns up.
		if (notesOpen && v && v !== notesFor) void loadNotes(v, updates.update?.notes);
	});

	/** Links open in the browser, never in the app. */
	function openLink(event: MouseEvent) {
		const href = (event.target as HTMLElement).closest('a')?.getAttribute('href');
		if (!href) return;
		event.preventDefault();
		if (/^https?:\/\//i.test(href)) void openExternalUrl(href);
	}

	function install() {
		updates.install(() => app.prepareRestart()).catch((error: unknown) => app.reportError(error, 'The update could not be installed'));
	}
</script>

<Popover.Root bind:open={isOpen, (v) => menus.change(ID, v ? ID : '')}>
	<Popover.Trigger
		class="cc-brand-trigger"
		aria-label="CreaCore {version}, updates"
		onpointerenter={(e: PointerEvent) => e.pointerType === 'mouse' && menus.enter(ID)}
		onpointerleave={() => menus.leave()}
		onpointerdowncapture={(e: PointerEvent) => menus.press(ID, e)}
		onclickcapture={(e: MouseEvent) => menus.click(e)}
	>
		<img src="/favicon.png" alt="" width="16" height="16" />
		<span class="cc-brand-name">CreaCore</span>
		{#if updates.status === 'available'}<span class="cc-brand-dot" title="Update available"></span>{/if}
	</Popover.Trigger>
	<Popover.Portal>
		<Popover.Content class="cc-menu-content cc-brand-card" align="start" sideOffset={4}>
			<div class="head">
				<img src="/favicon.png" alt="" width="36" height="36" />
				<div>
					<div class="cc-brand-name big">CreaCore</div>
					<div class="version">Version {version}</div>
				</div>
			</div>
			<p class="status" class:error={updates.status === 'error'} aria-live="polite">
				{message}
				{#if updates.status === 'error' && updates.error}<span class="detail">{updates.error}</span>{/if}
			</p>
			<div class="actions">
				<Button size="sm" disabled={updates.status === 'checking' || updates.status === 'installing'} onclick={() => void updates.check()}>
					<RefreshCw size={13} aria-hidden="true" /> Check for Updates
				</Button>
				<Button size="sm" variant="primary" disabled={updates.status !== 'available'} onclick={install}>
					<Download size={13} aria-hidden="true" /> Update Now
				</Button>
			</div>

			<section class="release">
				<button type="button" class="toggle" aria-expanded={notesOpen} onclick={() => (notesOpen = !notesOpen)}>
					<span>Release Notes{#if notesVersion}<span class="muted">&nbsp;· v{notesVersion}</span>{/if}</span>
					<ChevronDown size={14} aria-hidden="true" class={notesOpen ? 'open' : ''} />
				</button>
				{#if notesOpen}
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
					<div class="notes" onclick={openLink}>
						{#if notesState === 'loading' || notesState === 'idle'}
							<p class="muted">Loading the release notes…</p>
						{:else if notesState === 'error'}
							<p class="muted">Could not reach GitHub. <button type="button" class="link" onclick={() => void loadNotes(notesVersion, updates.update?.notes)}>Try again</button></p>
						{:else if notesHtml}
							{#if notes && notes.version !== notesVersion}<p class="muted">No notes for v{notesVersion}; these are of v{notes.version}.</p>{/if}
							<div class="body">{@html notesHtml}</div>
						{:else}
							<p class="muted">This release has no notes.</p>
						{/if}
						<div class="links">
							<a href={notes?.url ?? `${REPOSITORY}/releases`}>See Release <ExternalLink size={12} aria-hidden="true" /></a>
							{#if notes?.changelog}<a href={notes.changelog} title="All changes since the previous release">Full Changelog <ExternalLink size={12} aria-hidden="true" /></a>{/if}
						</div>
					</div>
				{/if}
			</section>

			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
			<footer onclick={openLink}>
				<span>Brought to you by <a href="https://kablan.nl">Luuk Kablan</a></span>
				<a class="github" href={REPOSITORY} title="CreaCore on GitHub">
					<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"
						><path
							fill="currentColor"
							d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
						/></svg
					>
					GitHub
				</a>
			</footer>
		</Popover.Content>
	</Popover.Portal>
</Popover.Root>

<style>
	:global(.cc-brand-trigger) {
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: 24px;
		padding: 0 var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		cursor: pointer;
	}
	:global(.cc-brand-trigger:hover),
	:global(.cc-brand-trigger[data-state='open']) {
		background: var(--cc-bg-active);
	}
	:global(.cc-brand-name) {
		background: var(--cc-brand-gradient);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		font-size: var(--cc-font-size-sm);
		font-weight: var(--cc-font-weight-semibold);
	}
	:global(.cc-brand-name.big) {
		font-size: var(--cc-font-size-xl);
		line-height: 1.1;
	}
	:global(.cc-brand-dot) {
		position: absolute;
		top: 3px;
		right: 2px;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--cc-success);
		box-shadow: 0 0 0 2px var(--cc-bg-titlebar);
	}
	:global(.cc-brand-card) {
		width: min(320px, calc(100vw - 16px));
		padding: var(--cc-space-4);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
	}
	.version {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.status {
		margin: var(--cc-space-4) 0;
		color: var(--cc-fg-muted);
	}
	.status.error {
		color: var(--cc-danger);
	}
	.detail {
		display: block;
		margin-top: var(--cc-space-1);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		word-break: break-word;
	}
	/* Two equal buttons over the full width; the button's own gap spaces the icon. */
	.actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--cc-space-2);
	}
	.actions :global(svg) {
		flex: none;
	}
	.release {
		margin-top: var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.toggle {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		padding: var(--cc-space-2) 0;
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
		font-weight: var(--cc-font-weight-semibold);
		cursor: pointer;
	}
	.toggle :global(svg) {
		color: var(--cc-fg-muted);
		transition: transform 120ms ease;
	}
	.toggle :global(svg.open) {
		transform: rotate(180deg);
	}
	.muted {
		color: var(--cc-fg-muted);
		font-weight: normal;
	}
	.notes {
		font-size: var(--cc-font-size-xs);
	}
	.notes p {
		margin: 0 0 var(--cc-space-2);
	}
	.body {
		max-height: 240px;
		overflow: auto;
		padding: var(--cc-space-2) var(--cc-space-3);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg);
		line-height: 1.5;
		overflow-wrap: anywhere;
	}
	.body :global(:first-child) {
		margin-top: 0;
	}
	.body :global(:last-child) {
		margin-bottom: 0;
	}
	.body :global(h1),
	.body :global(h2),
	.body :global(h3),
	.body :global(h4) {
		margin: var(--cc-space-3) 0 var(--cc-space-1);
		font-size: var(--cc-font-size-sm);
	}
	.body :global(p),
	.body :global(ul),
	.body :global(ol) {
		margin: 0 0 var(--cc-space-2);
	}
	.body :global(ul),
	.body :global(ol) {
		padding-left: 1.25em;
	}
	.body :global(code) {
		padding: 0 3px;
		border-radius: 3px;
		background: var(--cc-bg-active);
		font-family: var(--cc-font-mono, monospace);
	}
	.body :global(pre) {
		overflow: auto;
		padding: var(--cc-space-2);
		background: var(--cc-bg-active);
	}
	.notes :global(a),
	footer a,
	.link {
		color: var(--cc-accent);
		text-decoration: none;
		cursor: pointer;
	}
	.notes :global(a:hover),
	footer a:hover,
	.link:hover {
		text-decoration: underline;
	}
	.link {
		padding: 0;
		border: none;
		background: none;
		font: inherit;
	}
	.links {
		display: flex;
		gap: var(--cc-space-4);
		margin-top: var(--cc-space-2);
	}
	.links a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--cc-space-2);
		margin-top: var(--cc-space-3);
		padding-top: var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.github {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
</style>
