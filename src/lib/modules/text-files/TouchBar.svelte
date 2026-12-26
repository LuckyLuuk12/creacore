<script lang="ts">
	import { cursorCharLeft, cursorCharRight, indentLess, indentMore, redo, selectAll, undo } from '@codemirror/commands';
	import type { EditorView } from '@codemirror/view';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import IndentDecrease from '@lucide/svelte/icons/indent-decrease';
	import IndentIncrease from '@lucide/svelte/icons/indent-increase';
	import Redo from '@lucide/svelte/icons/redo-2';
	import Search from '@lucide/svelte/icons/search';
	import TextSelect from '@lucide/svelte/icons/text-select';
	import Undo from '@lucide/svelte/icons/undo-2';
	import WholeWord from '@lucide/svelte/icons/whole-word';
	import { openSearchPanel } from '@codemirror/search';
	import IconButton from '#lib/components/ui/IconButton.svelte';

	/** What a phone's keyboard has no keys for. */
	let { view }: { view: () => EditorView | undefined } = $props();

	function selectWord(target: EditorView): boolean {
		const { head } = target.state.selection.main;
		const range = target.state.wordAt(head);
		if (range) target.dispatch({ selection: { anchor: range.from, head: range.to } });
		return !!range;
	}

	const ACTIONS = [
		{ label: 'Undo', icon: Undo, run: undo },
		{ label: 'Redo', icon: Redo, run: redo },
		{ label: 'Select Word', icon: WholeWord, run: selectWord },
		{ label: 'Select All', icon: TextSelect, run: selectAll },
		{ label: 'Indent', icon: IndentIncrease, run: indentMore },
		{ label: 'Outdent', icon: IndentDecrease, run: indentLess },
		{ label: 'Cursor Left', icon: ArrowLeft, run: cursorCharLeft },
		{ label: 'Cursor Right', icon: ArrowRight, run: cursorCharRight },
		{ label: 'Find', icon: Search, run: openSearchPanel }
	];
</script>

<div class="touch-bar" role="toolbar" aria-label="Text">
	{#each ACTIONS as action (action.label)}
		<!-- The text keeps the focus, so the keyboard stays open. -->
		<IconButton
			icon={action.icon}
			label={action.label}
			size={18}
			onpointerdown={(e: PointerEvent) => e.preventDefault()}
			onmousedown={(e: MouseEvent) => e.preventDefault()}
			onclick={() => {
				const target = view();
				if (target) action.run(target);
			}}
		/>
	{/each}
</div>

<style>
	.touch-bar {
		display: flex;
		flex: none;
		justify-content: space-between;
		overflow-x: auto;
		padding: 0 var(--cc-space-2);
		border-top: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel, var(--cc-bg-editor));
		scrollbar-width: none;
	}
</style>
