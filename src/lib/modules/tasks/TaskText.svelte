<script lang="ts" module>
	import { renderInline } from '#lib/modules/markdown/render.ts';
	import DOMPurify from 'dompurify';

	const MARKUP = /[*_`[\]<>~=$\\&#]|https?:/;
	const known = new Map<string, string>();
	function html(text: string): string {
		let out = known.get(text);
		if (out === undefined) {
			out = DOMPurify.sanitize(renderInline(text), { ALLOWED_TAGS: ['a', 'b', 'strong', 'i', 'em', 's', 'del', 'code', 'mark', 'span', 'sub', 'sup', 'kbd'], ALLOWED_ATTR: ['href', 'class', 'data-href'] });
			if (known.size > 3000) known.clear();
			known.set(text, out);
		}
		return out;
	}
</script>

<script lang="ts">
	import { linkNumbers } from './task-line';

	/** The text of a task, with its Markdown. `onlink` opens what is clicked. */
	let { text, numbers, onlink }: { text: string; numbers: ReadonlyMap<number, unknown>; onlink: (href: string) => void } = $props();
	const plain = $derived(!MARKUP.test(text));
	function click(e: MouseEvent) {
		const a = (e.target as HTMLElement).closest('a');
		if (!a) return;
		e.preventDefault();
		e.stopPropagation();
		onlink(a.dataset.href ?? a.getAttribute('href') ?? '');
	}
</script>

{#if plain}{text}{:else}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<span class="cc-task-text" onclick={click}>{@html html(linkNumbers(text, (n) => numbers.has(n)))}</span>
{/if}

<style>
	:global(.cc-task-text a) {
		color: var(--cc-accent);
	}
	:global(.cc-task-text code) {
		padding: 0 4px;
		border-radius: 3px;
		background: var(--cc-bg-sunken);
		font-family: var(--cc-font-mono);
		font-size: 0.92em;
	}
	:global(.cc-task-text mark) {
		background: color-mix(in srgb, #ffd43b 45%, transparent);
		color: inherit;
	}
</style>
