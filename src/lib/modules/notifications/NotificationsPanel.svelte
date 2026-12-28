<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import NotificationIcon from '#lib/shell/NotificationIcon.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';

	let {}: PanelProps = $props();
	const app = getApp();

	// Viewing the notification center marks everything as read.
	$effect(() => {
		if (app.notifications.unreadCount() > 0) app.notifications.markAllRead();
	});

	const time = (t: number) => new Date(t).toLocaleTimeString(locale(), { hour12: false });
</script>

<div class="notifications">
	<div class="toolbar">
		<span class="count">{app.notifications.all().length} notification(s)</span>
		<IconButton icon={Trash2} label="Clear all notifications" onclick={() => app.notifications.clearAll()} />
	</div>
	<div class="list">
		{#each app.notifications.all() as n (n.id)}
			<div class="item severity-{n.severity}">
				<NotificationIcon notification={n} />
				<div class="content">
					<div class="title">{n.title}</div>
					{#if n.message}<div class="message">{n.message}</div>{/if}
					{#if n.progress}
						<progress max="1" value={n.progress.fraction ?? undefined}></progress>
						{#if n.progress.message}<div class="message">{n.progress.message}</div>{/if}
					{/if}
				</div>
				<span class="time">{time(n.createdAt)}</span>
				<IconButton
					icon={X}
					size={13}
					label={n.progress?.cancellable ? 'Cancel' : 'Dismiss'}
					onclick={() => app.notifications.dismiss(n.id)}
				/>
			</div>
		{:else}
			<EmptyState title="No notifications" />
		{/each}
	</div>
</div>

<style>
	.notifications {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--cc-space-1) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.list {
		flex: 1;
		overflow: auto;
	}
	.item {
		display: flex;
		align-items: flex-start;
		gap: var(--cc-space-3);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.content {
		flex: 1;
		min-width: 0;
	}
	.title {
		font-size: var(--cc-font-size-sm);
	}
	.message {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		white-space: pre-wrap;
		user-select: text;
		-webkit-user-select: text;
	}
	.time {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		padding-top: 2px;
	}
	progress {
		width: 100%;
		height: 4px;
		accent-color: var(--cc-accent);
	}
</style>
