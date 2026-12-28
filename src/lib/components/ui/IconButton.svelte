<script lang="ts">
	import type { Component } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { ButtonDisplay } from '#lib/core/customization/customization-service.ts';
	import { getButtonPlace } from '#lib/shell/customize/button-display.ts';
	import { keyNames } from '#lib/i18n/keys.ts';

	interface Props extends HTMLButtonAttributes {
		icon: Component;
		/** Accessible label, also used as tooltip. */
		label: string;
		/** Tooltip, when it says more than the label. */
		tooltip?: string;
		/** Short text for when the button shows text; otherwise its place's name or the label. */
		text?: string;
		/** Icon, text or both. Users choose this for buttons in a customizable place (right-click). */
		display?: ButtonDisplay;
		/** Keybinding hint appended to the tooltip. */
		shortcut?: string;
		active?: boolean;
		size?: number;
	}

	let { icon: Icon, label, tooltip = label, text, display, shortcut: keys, active = false, size = 16, class: className, ...rest }: Props = $props();

	const shortcut = $derived(keys && keyNames(keys));
	const place = getButtonPlace();
	$effect(() => place?.mount());
	const shown = $derived(display ?? place?.display() ?? 'icon');
	const words = $derived(text ?? place?.text() ?? label.split(':')[0]!);
</script>

<button
	type="button"
	class={['cc-icon-button', shown !== 'icon' && 'with-text', className]}
	class:active
	aria-label={label}
	aria-pressed={active || undefined}
	title={shortcut ? `${tooltip} (${shortcut})` : tooltip}
	data-shortcut={shortcut}
	{...rest}
>
	{#if shown !== 'text'}<Icon {size} aria-hidden="true" />{/if}
	{#if shown !== 'icon'}<span class="words">{words}</span>{/if}
</button>

<style>
	.cc-icon-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-2);
		width: var(--cc-size-control);
		height: var(--cc-size-control);
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		transition:
			background-color var(--cc-duration-fast) ease-out,
			color var(--cc-duration-fast) ease-out;
	}
	/* Places give their icon buttons a width of their own. */
	.cc-icon-button.with-text {
		width: auto !important;
		padding: 0 var(--cc-space-2);
	}
	.cc-icon-button :global(svg) {
		flex: none;
	}
	.words {
		font-size: var(--cc-font-size-sm);
		white-space: nowrap;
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
