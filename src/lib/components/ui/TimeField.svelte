<script lang="ts">
	import { readTime } from '#lib/core/dates/dates.ts';

	/** A time of day, typed as "9", "0930", "9:30 pm". Saved as "09:30". */
	interface Props {
		value: string | undefined;
		onchange: (time: string | undefined) => void;
		label?: string;
		disabled?: boolean;
	}
	let { value, onchange, label = 'Time', disabled = false }: Props = $props();

	function commit(input: HTMLInputElement) {
		const next = input.value.trim() ? readTime(input.value) : undefined;
		if (input.value.trim() && !next) input.value = value ?? '';
		else {
			input.value = next ?? '';
			if (next !== (value || undefined)) onchange(next);
		}
	}
</script>

<input
	class="time"
	type="text"
	value={value ?? ''}
	placeholder="--:--"
	aria-label={label}
	{disabled}
	autocomplete="off"
	onfocus={(e) => e.currentTarget.select()}
	onblur={(e) => commit(e.currentTarget)}
	onkeydown={(e) => e.key === 'Enter' && commit(e.currentTarget)}
/>

<style>
	.time {
		box-sizing: border-box;
		width: 64px;
		height: 26px;
		padding: 0 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
		font-variant-numeric: tabular-nums;
	}
</style>
