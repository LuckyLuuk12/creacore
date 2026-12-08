<script lang="ts">
	import type { Component } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	interface Props extends HTMLButtonAttributes {
		icon: Component;
		/** Accessible label, also used as tooltip. */
		label: string;
		/** Keybinding hint appended to the tooltip. */
		shortcut?: string;
		active?: boolean;
		size?: number;
	}

	let { icon: Icon, label, shortcut, active = false, size = 16, class: className, ...rest }: Props = $props();
</script>

<button
	type="button"
	class={['cc-icon-button', className]}
	class:active
	aria-label={label}
	aria-pressed={active || undefined}
	title={shortcut ? `${label} (${shortcut})` : label}
	{...rest}
>
	<Icon {size} aria-hidden="true" />
</button>

<style>
	.cc-icon-button {
		display: inline-grid;
		place-items: center;
		width: var(--cc-size-control);
		height: var(--cc-size-control);
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.cc-icon-button:hover:not(:disabled) {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.cc-icon-button.active {
		background: var(--cc-bg-active);
		color: var(--cc-fg);
	}
	.cc-icon-button:disabled {
		opacity: 0.4;
	}
</style>
