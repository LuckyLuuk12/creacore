<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { setButtonPlace } from './button-display';

	/** Lets the user choose how the icon buttons inside are shown: icon, text or both. */
	let { id, label, children }: { id: string; label: string; children: Snippet } = $props();

	const app = getApp();
	let count = $state(0);

	setButtonPlace({
		display: () => app.customization.displayOf(id),
		text: () => (count === 1 ? label : undefined),
		mount: () => {
			untrack(() => count++);
			const registration = app.customization.registerButton(id);
			return () => {
				count--;
				registration.dispose();
			};
		}
	});
</script>

{@render children()}
