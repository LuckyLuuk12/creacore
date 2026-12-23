<script lang="ts" module>
	export type SplitMode = 'source' | 'split' | 'view';
	/** Each open document remembers its mode while the app runs. */
	const modes = new Map<string, SplitMode>();
	export const SPLIT_OPTIONS = [
		{ value: 'view', label: 'View' },
		{ value: 'split', label: 'Source and View' },
		{ value: 'source', label: 'Source' }
	];
</script>

<script lang="ts">
	import Code from '@lucide/svelte/icons/code';
	import Columns from '@lucide/svelte/icons/columns-2';
	import Eye from '@lucide/svelte/icons/eye';
	import Redo from '@lucide/svelte/icons/redo-2';
	import Undo from '@lucide/svelte/icons/undo-2';
	import { untrack, type Component, type Snippet } from 'svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorHandle } from '#lib/workspace/registry/editor-registry.ts';
	import { redoText, undoText } from './edits';
	import type { TextFileModel } from './model.svelte';
	import TextFileEditor from './TextFileEditor.svelte';

	/**
	 * A text file with another way to look at it: the source, the view, or
	 * both. Every such editor has the same three buttons in the same place,
	 * and its own tools beside them.
	 */
	interface Props {
		editor: EditorHandle;
		/** Names the bar where its parts can be hidden. */
		id: string;
		label: string;
		mode?: SplitMode;
		viewIcon?: Component;
		viewLabel?: string;
		/** The view changes the text, so undo belongs here too. */
		edits?: boolean;
		tools?: Snippet;
		view: Snippet;
	}
	let { editor, id, label, mode: initial = 'view', viewIcon = Eye, viewLabel = 'View', edits = false, tools, view }: Props = $props();
	const model = $derived(editor.document.model as TextFileModel);

	let mode = $state<SplitMode>(untrack(() => modes.get(editor.document.id) ?? initial));
	$effect(() => {
		modes.set(editor.document.id, mode);
	});
	// Something wants to show a line of the source (a search result, a definition).
	$effect(() => {
		if (!model.showSource) return;
		model.showSource = false;
		if (mode === 'view') mode = 'source';
	});

	let body = $state<HTMLDivElement>();
	let width = $state(0);
	const stacked = $derived(width > 0 && width < 620);
	let split = $state(0.42);
	function resize(event: PointerEvent) {
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const box = body!.getBoundingClientRect();
		const move = (e: PointerEvent) => {
			const at = stacked ? (e.clientY - box.top) / box.height : (e.clientX - box.left) / box.width;
			split = Math.min(0.85, Math.max(0.15, at));
		};
		const up = () => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', up);
			handle.removeEventListener('pointercancel', up);
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', up);
		handle.addEventListener('pointercancel', up);
	}
</script>

<div class="split-editor">
	<HideableGroup group={`${id}.toolbar`} {label}>
		<div class="bar">
			<Hideable id={`${id}.modes`} label="View Modes">
				<span class="set">
					<IconButton icon={Code} size={15} label="Source" active={mode === 'source'} onclick={() => (mode = 'source')} />
					<IconButton icon={Columns} size={15} label={`Source and ${viewLabel}`} active={mode === 'split'} onclick={() => (mode = 'split')} />
					<IconButton icon={viewIcon} size={15} label={viewLabel} active={mode === 'view'} onclick={() => (mode = 'view')} />
				</span>
			</Hideable>
			{#if edits && mode !== 'source' && !model.readOnly}
				<Hideable id={`${id}.undo`} label="Undo and Redo">
					<span class="set">
						<IconButton icon={Undo} size={15} label="Undo" onclick={() => undoText(editor)} />
						<IconButton icon={Redo} size={15} label="Redo" onclick={() => redoText(editor)} />
					</span>
				</Hideable>
			{/if}
			{#if mode !== 'source'}{@render tools?.()}{/if}
		</div>
	</HideableGroup>
	<div class="body" class:stacked bind:this={body} bind:clientWidth={width} style:--split="{split * 100}%">
		<div class="source" class:hidden={mode === 'view'} class:half={mode === 'split'}>
			<TextFileEditor {editor} />
		</div>
		{#if mode === 'split'}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="divider" onpointerdown={resize}></div>
		{/if}
		{#if mode !== 'source'}
			<div class="view">{@render view()}</div>
		{/if}
	</div>
</div>

<style>
	.split-editor {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--cc-bg-editor);
	}
	.bar {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--cc-space-2);
		min-height: 32px;
		padding: 0 var(--cc-space-2);
		overflow-x: auto;
		scrollbar-width: none;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.bar > :global(*) {
		flex: none;
	}
	.set {
		display: inline-flex;
		gap: 2px;
	}
	.body {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.stacked {
		flex-direction: column;
	}
	.source,
	.view {
		flex: 1;
		min-width: 0;
		min-height: 0;
	}
	.source.half {
		flex: none;
		width: var(--split);
	}
	.stacked .source.half {
		width: auto;
		height: var(--split);
	}
	.source.hidden {
		display: none;
	}
	.divider {
		flex: none;
		width: 5px;
		margin-left: -2px;
		border-left: var(--cc-border-width) solid var(--cc-border);
		cursor: ew-resize;
		touch-action: none;
	}
	.stacked .divider {
		width: auto;
		height: 7px;
		margin: 0;
		border-top: var(--cc-border-width) solid var(--cc-border);
		border-left: none;
		cursor: ns-resize;
	}
	.divider:hover {
		background: color-mix(in srgb, var(--cc-accent) 40%, transparent);
	}
</style>
