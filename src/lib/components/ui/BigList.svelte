<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * Rows of one height, of which only those in view exist. Browsers cannot
	 * scroll over more than some millions of pixels, so for more rows the
	 * scroll bar moves in larger steps than the wheel does.
	 */
	interface Props {
		count: number;
		rowHeight: number;
		row: Snippet<[index: number]>;
		/** Rows that are in view. */
		first?: number;
		visible?: number;
		/** Whether the last row is in view. */
		atEnd?: boolean;
		label: string;
		role?: string;
		onkeydown?: (event: KeyboardEvent) => void;
	}
	let { count, rowHeight, row, first = $bindable(0), visible = $bindable(0), atEnd = $bindable(true), label, role = 'group', onkeydown }: Props = $props();

	const LIMIT = 8_000_000;
	let scroller = $state<HTMLDivElement>();
	let height = $state(0);
	/** Where the view is, in pixels of all rows. */
	let y = $state(0);
	const total = $derived(count * rowHeight);
	const space = $derived(Math.min(total, LIMIT));
	const scale = $derived(total > LIMIT ? (total - height) / (LIMIT - height) : 1);
	const max = $derived(Math.max(0, total - height));
	const from = $derived(Math.max(0, Math.floor(Math.min(y, max) / rowHeight) - 4));
	const shown = $derived(Math.max(0, Math.min(count - from, Math.ceil(height / rowHeight) + 9)));
	$effect(() => {
		first = Math.floor(Math.min(y, max) / rowHeight);
		visible = Math.max(1, Math.floor(height / rowHeight));
		atEnd = y >= max - rowHeight;
	});

	let own = -1;
	function moveTo(next: number) {
		y = Math.max(0, Math.min(max, next));
		if (!scroller) return;
		own = Math.round(y / scale);
		scroller.scrollTop = own;
		own = scroller.scrollTop;
	}
	function scrolled() {
		// What we set ourselves is known more exactly than the scroll bar can say.
		if (scale !== 1 && Math.abs(scroller!.scrollTop - own) < 1) return;
		own = -1;
		y = scroller!.scrollTop * scale;
	}
	function wheel(event: WheelEvent) {
		if (scale === 1 || event.ctrlKey || event.shiftKey) return;
		event.preventDefault();
		moveTo(y + event.deltaY * (event.deltaMode === 1 ? rowHeight : event.deltaMode === 2 ? height : 1));
	}
	/** Brings a row into view: only as far as needed, or in the middle. */
	export function show(index: number, middle = false) {
		const top = index * rowHeight;
		if (!middle && top >= y && top + rowHeight <= y + height) return;
		moveTo(middle ? top - height / 2 : top < y ? top : top + rowHeight - height);
	}
	export function toEnd() {
		moveTo(count * rowHeight);
	}
	export function focus() {
		scroller?.focus({ preventScroll: true });
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_no_static_element_interactions -->
<div class="scroller" bind:this={scroller} bind:clientHeight={height} {role} aria-label={label} tabindex="0" onscroll={scrolled} onwheel={wheel} {onkeydown}>
	<div class="space" style:height="{space}px">
		<div class="window" style:height="{height}px">
			<div class="rows" style:transform="translateY({from * rowHeight - Math.min(y, max)}px)">
				{#each { length: shown } as _, i (from + i)}{@render row(from + i)}{/each}
			</div>
		</div>
	</div>
</div>

<style>
	.scroller {
		height: 100%;
		overflow: auto;
		outline: none;
	}
	.space {
		width: max-content;
		min-width: 100%;
	}
	.window {
		position: sticky;
		top: 0;
		overflow-y: clip;
	}
</style>
