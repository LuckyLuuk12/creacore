<script lang="ts">
	import Search from '@lucide/svelte/icons/search';

	interface Props {
		value: string;
		placeholder?: string;
		autofocus?: boolean;
		label?: string;
	}

	let { value = $bindable(), placeholder = 'Search', label = 'Search', autofocus = false }: Props = $props();
	let input: HTMLInputElement | undefined = $state();

	$effect(() => {
		if (autofocus) input?.focus();
	});
</script>

<label class="search">
	<Search size={14} aria-hidden="true" />
	<span class="cc-sr-only">{label}</span>
	<input bind:this={input} bind:value type="search" {placeholder} spellcheck="false" autocomplete="off" />
</label>

<style>
	.search {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: var(--cc-size-control);
		padding: 0 var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg-subtle);
	}
	.search:focus-within {
		border-color: var(--cc-focus-ring);
	}
	input {
		flex: 1;
		min-width: 0;
		border: none;
		outline: none;
		background: transparent;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
	}
	input::-webkit-search-cancel-button {
		filter: grayscale(1);
	}
</style>
