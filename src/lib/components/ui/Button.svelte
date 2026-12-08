<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	interface Props extends HTMLButtonAttributes {
		variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
		size?: 'sm' | 'md';
		children: Snippet;
	}

	let { variant = 'secondary', size = 'md', type = 'button', children, class: className, ...rest }: Props = $props();
</script>

<button {type} class={['cc-button', `cc-button--${variant}`, `cc-button--${size}`, className]} {...rest}>
	{@render children()}
</button>

<style>
	.cc-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-2);
		height: var(--cc-size-control);
		padding: 0 var(--cc-space-4);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
		white-space: nowrap;
	}
	.cc-button--sm {
		height: 22px;
		padding: 0 var(--cc-space-3);
		font-size: var(--cc-font-size-xs);
	}
	.cc-button:hover:not(:disabled) {
		background: var(--cc-bg-hover);
	}
	.cc-button:active:not(:disabled) {
		background: var(--cc-bg-active);
	}
	.cc-button--primary {
		background: var(--cc-accent);
		border-color: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}
	.cc-button--primary:hover:not(:disabled) {
		background: var(--cc-accent-hover);
	}
	.cc-button--danger {
		color: var(--cc-danger);
	}
	.cc-button--ghost {
		border-color: transparent;
		background: transparent;
	}
	.cc-button:disabled {
		opacity: 0.5;
	}
</style>
