<script lang="ts">
	import '#lib/site/site.css';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Menu from '@lucide/svelte/icons/menu';
	import X from '@lucide/svelte/icons/x';
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { openExternalUrl } from '#lib/app/native.ts';
	import { REPOSITORY } from '#lib/app/release-notes.ts';
	import { onBack } from '#lib/core/platform/back.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { appRunning, backToApp, SITE_ROOT } from '#lib/site/bridge.ts';
	import LanguageMenu from '#lib/site/LanguageMenu.svelte';
	import WindowControls from '#lib/shell/WindowControls.svelte';

	let { children } = $props();

	const links = [
		{ href: SITE_ROOT, label: 'Home' },
		{ href: `${SITE_ROOT}/tutorial`, label: 'Tutorial' },
		{ href: `${SITE_ROOT}/docs`, label: 'Documentation' },
		{ href: `${SITE_ROOT}/contact`, label: 'Contact' }
	];
	/** Opened from the app (or in the app): the way back says so. */
	const fromApp = appRunning() || isTauri();
	const backLabel = fromApp ? 'Back to CreaCore' : 'Open CreaCore';
	const year = new Date().getFullYear();

	let scroller = $state<HTMLElement>();
	let menuOpen = $state(false);
	let scrolled = $state(false);

	const active = (href: string) => (href === SITE_ROOT ? page.url.pathname === SITE_ROOT : page.url.pathname.startsWith(href));

	afterNavigate((nav) => {
		menuOpen = false;
		// The website scrolls inside its own layer, so a new page starts at the top (unless it goes to a heading).
		if (!page.url.hash && nav.type !== 'popstate') scroller?.scrollTo({ top: 0 });
	});

	onMount(() => {
		// The app's keyboard shortcuts stay with the app while the website is open.
		const keys = (event: KeyboardEvent) => {
			if (event.key === 'Escape' && menuOpen) menuOpen = false;
			event.stopPropagation();
		};
		window.addEventListener('keydown', keys, { capture: true });
		// The phone's back button (and the mouse's): back through the website, then to the app.
		const removeBack = onBack(() => {
			if (menuOpen) menuOpen = false;
			else if (page.url.pathname !== SITE_ROOT) history.back();
			else void backToApp();
			return true;
		}, 100);
		return () => {
			window.removeEventListener('keydown', keys, { capture: true });
			removeBack();
		};
	});

	/** Links to other sites open in the browser, not in the app's window. */
	function onClick(event: MouseEvent) {
		const link = (event.target as HTMLElement | null)?.closest('a');
		if (!link || !/^https?:/.test(link.href) || new URL(link.href).origin === location.origin) return;
		event.preventDefault();
		void openExternalUrl(link.href);
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="site" bind:this={scroller} onscroll={() => (scrolled = (scroller?.scrollTop ?? 0) > 8)} onclick={onClick}>
	<header class="nav" class:scrolled data-tauri-drag-region>
		<div class="nav-inner" data-tauri-drag-region>
			<a class="brand" href={SITE_ROOT} aria-label="CreaCore home">
				<img src="/favicon.png" alt="" width="28" height="28" />
				<span>CreaCore</span>
			</a>
			<nav class="links" class:open={menuOpen} aria-label="Website">
				{#each links as link (link.href)}
					<a href={link.href} class:active={active(link.href)} aria-current={active(link.href) ? 'page' : undefined}>{link.label}</a>
				{/each}
				<a href={REPOSITORY}>GitHub</a>
			</nav>
			<div class="nav-actions">
				<LanguageMenu />
				<button type="button" class="btn small primary back" aria-label={backLabel} onclick={() => backToApp()}>
					<ArrowLeft size={15} aria-hidden="true" />
					<span>{backLabel}</span>
				</button>
				<button type="button" class="menu-button" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>
					{#if menuOpen}<X size={20} />{:else}<Menu size={20} />{/if}
				</button>
			</div>
		</div>
		<div class="window"><WindowControls /></div>
	</header>

	<main>
		{@render children()}
	</main>

	<footer class="footer">
		<div class="container footer-grid">
			<div class="footer-brand">
				<a class="brand" href={SITE_ROOT}>
					<img src="/favicon.png" alt="" width="28" height="28" />
					<span>CreaCore</span>
				</a>
				<p class="muted">One workspace. Every creative tool you need. Your files stay on your devices.</p>
				<button type="button" class="btn small primary" onclick={() => backToApp()}>{backLabel}</button>
			</div>
			<div>
				<h4>Learn</h4>
				<a href="{SITE_ROOT}/tutorial">Tutorial</a>
				<a href="{SITE_ROOT}/docs">Documentation</a>
				<a href="{SITE_ROOT}/docs#shortcuts">Keyboard shortcuts</a>
			</div>
			<div>
				<h4>Project</h4>
				<a href={REPOSITORY}>Source code</a>
				<a href="{REPOSITORY}/releases">Downloads</a>
				<a href="{SITE_ROOT}/contact">Contact</a>
			</div>
			<div>
				<h4>Legal</h4>
				<a href="{SITE_ROOT}/terms">Terms of use</a>
				<a href="{SITE_ROOT}/privacy">Privacy</a>
				<a href="{REPOSITORY}/blob/master/THIRD_PARTY_NOTICES.md">Third-party notices</a>
			</div>
		</div>
		<div class="container footer-bottom">
			<span>© {year} CreaCore</span>
			<span>Made to be local-first: no accounts, no tracking.</span>
		</div>
	</footer>
</div>

<style>
	.nav {
		position: sticky;
		top: 0;
		z-index: 10;
		display: flex;
		align-items: stretch;
		height: 64px;
		border-bottom: 1px solid transparent;
		transition:
			background 0.2s ease,
			border-color 0.2s ease;
	}
	.nav.scrolled {
		background: rgba(9, 11, 16, 0.78);
		border-bottom-color: var(--site-border);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
	}
	.nav-inner {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 24px;
		max-width: var(--site-max);
		margin: 0 auto;
		padding: 0 24px;
	}
	.window {
		display: flex;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		color: var(--site-fg);
		font-weight: 750;
		font-size: 1.1rem;
		letter-spacing: -0.01em;
	}
	.brand:hover {
		text-decoration: none;
	}
	.links {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-right: auto;
	}
	.links a {
		padding: 8px 12px;
		border-radius: 999px;
		color: var(--site-fg-muted);
		font-size: 0.93rem;
		font-weight: 550;
	}
	.links a:hover {
		color: var(--site-fg);
		text-decoration: none;
		background: rgba(255, 255, 255, 0.05);
	}
	.links a.active {
		color: var(--site-fg);
		background: rgba(255, 255, 255, 0.08);
	}
	.nav-actions {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.menu-button {
		display: none;
		place-items: center;
		width: 40px;
		height: 40px;
		border: 1px solid var(--site-border);
		border-radius: 10px;
		background: transparent;
		color: var(--site-fg);
		cursor: pointer;
	}

	.footer {
		margin-top: 40px;
		border-top: 1px solid var(--site-border);
		background: #07080c;
	}
	.footer-grid {
		display: grid;
		grid-template-columns: 2fr 1fr 1fr 1fr;
		gap: 32px;
		padding-top: 56px;
		padding-bottom: 40px;
	}
	.footer-grid > div {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
	}
	.footer-brand p {
		max-width: 22rem;
		font-size: 0.93rem;
	}
	.footer h4 {
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--site-fg-subtle);
		margin-bottom: 4px;
	}
	.footer-grid a:not(.brand) {
		color: var(--site-fg-muted);
		font-size: 0.93rem;
	}
	.footer-grid a:not(.brand):hover {
		color: var(--site-fg);
	}
	.footer-bottom {
		display: flex;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
		padding-top: 20px;
		padding-bottom: 28px;
		border-top: 1px solid var(--site-border);
		color: var(--site-fg-subtle);
		font-size: 0.85rem;
	}

	@media (max-width: 860px) {
		.menu-button {
			display: grid;
		}
		.links {
			display: none;
			position: absolute;
			top: 64px;
			left: 12px;
			right: 12px;
			flex-direction: column;
			align-items: stretch;
			padding: 10px;
			border: 1px solid var(--site-border);
			border-radius: 14px;
			background: #0e1118;
			box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
		}
		.links.open {
			display: flex;
		}
		.links a {
			padding: 12px 14px;
			border-radius: 10px;
		}
		.nav {
			background: rgba(9, 11, 16, 0.85);
			backdrop-filter: blur(14px);
			-webkit-backdrop-filter: blur(14px);
		}
		.footer-grid {
			grid-template-columns: 1fr 1fr;
		}
		.footer-brand {
			grid-column: 1 / -1;
		}
	}
	@media (max-width: 520px) {
		.back span {
			display: none;
		}
		.nav-inner {
			padding: 0 14px;
			gap: 12px;
		}
	}
</style>
