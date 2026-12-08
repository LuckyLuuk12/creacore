<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { ScratchModel } from './model.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as ScratchModel);

	const stats = $derived({ lines: model.text.split('\n').length, chars: model.text.length });

	function onInput(event: Event & { currentTarget: HTMLTextAreaElement }) {
		model.text = event.currentTarget.value;
		editor.document.dirty = true;
		app.documents.notifyContentChanged(editor.document);
	}
</script>

<div class="scratch">
	<textarea
		value={model.text}
		oninput={onInput}
		spellcheck="false"
		aria-label={editor.document.title}
		placeholder="Scratch buffer. Text here is kept across restarts but not saved to a file."
	></textarea>
	<div class="footer">{stats.lines} lines · {stats.chars} characters</div>
</div>

<style>
	.scratch {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	textarea {
		flex: 1;
		resize: none;
		padding: var(--cc-space-4) var(--cc-space-5);
		border: none;
		outline: none;
		background: transparent;
		color: var(--cc-fg);
		font-family: var(--cc-font-mono);
		font-size: var(--cc-font-size-md);
		line-height: 1.6;
		tab-size: 4;
	}
	textarea::placeholder {
		color: var(--cc-fg-subtle);
	}
	.footer {
		padding: var(--cc-space-1) var(--cc-space-5);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
</style>
