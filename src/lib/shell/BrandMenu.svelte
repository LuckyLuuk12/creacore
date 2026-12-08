<script lang="ts">
	import { Popover } from 'bits-ui';
	import { onMount } from 'svelte';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Download from '@lucide/svelte/icons/download';
	import { getApp } from '#lib/app/app-context.ts';
	import { updates } from '#lib/app/updates.svelte.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import Button from '#lib/components/ui/Button.svelte';

	/**
	 * The logo and name at the start of the title bar. Clicking opens a small
	 * card with the version and the update buttons; a dot marks a waiting update.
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

	function install() {
		updates.install(() => app.flush()).catch((error: unknown) => app.reportError(error, 'The update could not be installed'));
	}
</script>

<Popover.Root>
	<Popover.Trigger class="cc-brand-trigger" aria-label="CreaCore {version}, updates">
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
		width: 280px;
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
	.actions {
		display: flex;
		gap: var(--cc-space-2);
		justify-content: flex-end;
	}
	.actions :global(svg) {
		margin-right: 4px;
		vertical-align: -2px;
	}
</style>
