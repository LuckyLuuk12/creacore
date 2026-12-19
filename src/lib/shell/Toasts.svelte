<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import NotificationIcon from './NotificationIcon.svelte';

	const app = getApp();
	const MAX_VISIBLE = 4;
	const toasts = $derived(app.notifications.toasts().slice(0, MAX_VISIBLE));
</script>

<div class="toasts" aria-live="polite" aria-relevant="additions">
	{#each toasts as n (n.id)}
		<div
			class="toast severity-{n.severity}"
			role={n.severity === 'error' ? 'alert' : 'status'}
			onpointerenter={() => app.notifications.holdToast(n.id)}
			onpointerleave={() => app.notifications.releaseToast(n.id)}
		>
			<NotificationIcon notification={n} />
			<div class="content">
				<div class="title">{n.title}</div>
				{#if n.message}<div class="message">{n.message}</div>{/if}
				{#if n.progress}
					<progress max="1" value={n.progress.fraction ?? undefined} aria-label="Progress"></progress>
					{#if n.progress.message}<div class="message">{n.progress.message}</div>{/if}
				{/if}
				{#if n.actions.length || n.progress?.cancellable}
					<div class="actions">
						{#each n.actions as action (action.label)}
							<Button
								size="sm"
								variant={action.primary ? 'primary' : 'secondary'}
								onclick={async () => {
									await action.run();
									app.notifications.hideToast(n.id);
								}}>{action.label}</Button
							>
						{/each}
						{#if n.progress?.cancellable}
							<Button size="sm" onclick={() => app.notifications.cancel(n.id)}>Cancel</Button>
						{/if}
					</div>
				{/if}
			</div>
			<IconButton
				icon={X}
				size={13}
				label={n.progress ? 'Hide' : 'Dismiss'}
				onclick={() => app.notifications.hideToast(n.id)}
			/>
		</div>
	{/each}
</div>

<style>
	.toasts {
		position: fixed;
		right: var(--cc-space-4);
		bottom: calc(var(--cc-size-statusbar) + var(--cc-bottom-bar, 0px) + var(--cc-space-4));
		z-index: var(--cc-z-toast);
		display: flex;
		flex-direction: column-reverse;
		gap: var(--cc-space-2);
		width: min(360px, calc(100vw - 2 * var(--cc-space-4)));
		pointer-events: none;
	}
	.toast {
		display: flex;
		align-items: flex-start;
		gap: var(--cc-space-3);
		padding: var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-left: 3px solid var(--cc-info);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		box-shadow: var(--cc-shadow);
		pointer-events: auto;
	}
	.severity-success {
		border-left-color: var(--cc-success);
	}
	.severity-warning {
		border-left-color: var(--cc-warning);
	}
	.severity-error {
		border-left-color: var(--cc-danger);
	}
	.content {
		flex: 1;
		min-width: 0;
	}
	.title {
		font-size: var(--cc-font-size-sm);
		font-weight: var(--cc-font-weight-medium);
	}
	.message {
		margin-top: 2px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		white-space: pre-wrap;
		word-break: break-word;
		user-select: text;
		-webkit-user-select: text;
	}
	progress {
		width: 100%;
		height: 4px;
		margin-top: var(--cc-space-2);
		accent-color: var(--cc-accent);
	}
	.actions {
		display: flex;
		gap: var(--cc-space-2);
		margin-top: var(--cc-space-2);
	}
</style>
