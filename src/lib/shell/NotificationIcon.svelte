<script lang="ts">
	import Info from '@lucide/svelte/icons/info';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import type { Notification } from '#lib/core/notifications/notification-service.ts';

	let { notification }: { notification: Notification } = $props();
	const icons = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert };
	const Icon = $derived(notification.progress ? LoaderCircle : icons[notification.severity]);
</script>

<span class="icon severity-{notification.severity}" class:spinning={!!notification.progress}>
	<Icon size={16} aria-label={notification.severity} />
</span>

<style>
	.icon {
		display: inline-grid;
		flex: none;
		padding-top: 1px;
	}
	.severity-info {
		color: var(--cc-info);
	}
	.severity-success {
		color: var(--cc-success);
	}
	.severity-warning {
		color: var(--cc-warning);
	}
	.severity-error {
		color: var(--cc-danger);
	}
	.spinning :global(svg) {
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spinning :global(svg) {
			animation: none;
		}
	}
</style>
