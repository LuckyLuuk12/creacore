<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { parseConflicts, resolveConflict, type ConflictPiece } from './conflicts';
	import { gitModel } from './state.svelte';

	/** Solves the merge conflicts of one file: both versions side by side, a choice for each, and the result as the file's text. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const document = $derived(editor.document);
	const file = $derived(document.model as TextFileModel);
	const pieces = $derived(parseConflicts(file.text));
	const conflicts = $derived(pieces.filter((p): p is ConflictPiece => p.kind === 'conflict'));
	let undo = $state.raw<string[]>([]);
	let opened = $state.raw<ReadonlySet<number>>(new Set());
	let editing = $state<{ line: number; text: string }>();
	const EDGE = 4;

	function write(text: string) {
		file.text = text;
		document.dirty = true;
		app.documents.notifyContentChanged(document);
	}
	function choose(conflict: ConflictPiece, lines: readonly string[]) {
		undo = [...undo, file.text];
		editing = undefined;
		opened = new Set();
		write(resolveConflict(file.text, conflict, lines));
	}
	function back() {
		const text = undo.at(-1);
		if (text === undefined) return;
		undo = undo.slice(0, -1);
		editing = undefined;
		write(text);
	}
	function edit(conflict: ConflictPiece) {
		const lines = [...conflict.ours, ...conflict.theirs];
		editing = { line: conflict.line, text: lines.map((l) => l.replace(/\r$/, '')).join('\n') };
	}
	function useEdited(conflict: ConflictPiece) {
		if (!editing) return;
		const cr = file.text.includes('\r\n') ? '\r' : '';
		choose(conflict, editing.text ? editing.text.split('\n').map((l) => l + cr) : []);
	}
	async function finish() {
		try {
			await app.documents.save(document.id);
			if (document.resource) await gitModel()?.stage([document.resource], gitModel()?.repositoryOf(document.resource));
			app.notifications.success('Conflicts solved', 'The file is staged. Commit when all files are done.');
		} catch (error) {
			app.reportError(error, 'Could not save the file');
		}
	}
</script>

<div class="merge">
	<header>
		<span class="grow">{conflicts.length ? `${conflicts.length} ${conflicts.length === 1 ? 'conflict' : 'conflicts'} left` : file.loaded ? 'No conflicts left. Check the result and mark it as solved.' : 'Loading…'}</span>
		<Button size="sm" disabled={!undo.length} onclick={back}>Undo Choice</Button>
		<Button size="sm" onclick={() => document.resource && app.run('file.openPath', document.resource)}>Open as Text</Button>
		<Button size="sm" variant="primary" disabled={!!conflicts.length || !file.loaded} onclick={finish}>Mark as Solved</Button>
	</header>
	<div class="body">
		{#each pieces as piece, i (`${piece.kind}:${piece.line}`)}
			{#if piece.kind === 'text'}
				{#if piece.lines.length > EDGE * 2 + 2 && !opened.has(piece.line)}
					{#if i > 0}<pre>{piece.lines.slice(0, EDGE).join('\n')}</pre>{/if}
					<button type="button" class="more" onclick={() => (opened = new Set([...opened, piece.line]))}>Show {piece.lines.length - (i > 0 ? EDGE : 0) - (i < pieces.length - 1 ? EDGE : 0)} lines without conflicts</button>
					{#if i < pieces.length - 1}<pre>{piece.lines.slice(-EDGE).join('\n')}</pre>{/if}
				{:else}
					<pre>{piece.lines.join('\n')}</pre>
				{/if}
			{:else}
				<section aria-label="Conflict at line {piece.line + 1}">
					<div class="sides">
						<div class="ours"><h4>Ours <small>{piece.oursName}</small></h4><pre>{piece.ours.join('\n') || ' '}</pre></div>
						<div class="theirs"><h4>Theirs <small>{piece.theirsName}</small></h4><pre>{piece.theirs.join('\n') || ' '}</pre></div>
					</div>
					{#if piece.base}<details><summary>Before both changes</summary><pre>{piece.base.join('\n') || ' '}</pre></details>{/if}
					{#if editing?.line === piece.line}
						<textarea aria-label="Result of this conflict" rows={Math.min(24, editing.text.split('\n').length + 1)} bind:value={editing.text}></textarea>
						<div class="actions"><Button size="sm" variant="primary" onclick={() => useEdited(piece)}>Use This</Button><Button size="sm" onclick={() => (editing = undefined)}>Cancel</Button></div>
					{:else}
						<div class="actions">
							<Button size="sm" onclick={() => choose(piece, piece.ours)}>Use Ours</Button>
							<Button size="sm" onclick={() => choose(piece, piece.theirs)}>Use Theirs</Button>
							<Button size="sm" onclick={() => choose(piece, [...piece.ours, ...piece.theirs])}>Use Both</Button>
							<Button size="sm" onclick={() => edit(piece)}>Write It Myself</Button>
						</div>
					{/if}
				</section>
			{/if}
		{/each}
	</div>
</div>

<style>
	.merge {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	header,
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
	}
	header {
		flex: none;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.grow {
		flex: 1;
	}
	.body {
		flex: 1;
		overflow: auto;
	}
	pre,
	textarea {
		box-sizing: border-box;
		margin: 0;
		padding: 2px var(--cc-space-3);
		color: var(--cc-fg);
		font-family: var(--cc-font-mono);
		font-size: 12px;
		line-height: 1.5;
		tab-size: 4;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	textarea {
		display: block;
		width: calc(100% - 2 * var(--cc-space-3));
		margin: var(--cc-space-2) var(--cc-space-3) 0;
		padding: var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		resize: vertical;
	}
	.more {
		display: block;
		width: 100%;
		padding: 4px var(--cc-space-3);
		border: none;
		background: var(--cc-bg-panel);
		color: var(--cc-fg-subtle);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		text-align: left;
		cursor: pointer;
	}
	section {
		margin: var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-git-conflict);
		border-radius: var(--cc-radius-md);
		overflow: hidden;
	}
	.sides {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
	}
	.ours {
		background: color-mix(in srgb, #3fb950 12%, transparent);
	}
	.theirs {
		background: color-mix(in srgb, #4c8dff 14%, transparent);
	}
	h4 {
		margin: 0;
		padding: var(--cc-space-1) var(--cc-space-3);
		font-size: var(--cc-font-size-xs);
	}
	small {
		color: var(--cc-fg-subtle);
		font-weight: normal;
	}
	details {
		padding: var(--cc-space-1) 0;
		color: var(--cc-fg-muted);
	}
	summary {
		padding: 0 var(--cc-space-3);
		cursor: pointer;
	}
</style>
