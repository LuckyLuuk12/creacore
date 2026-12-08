<script lang="ts">
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { getApp } from '#lib/app/app-context.ts';
	import { git, nativeErrorMessage } from '#lib/app/native-project.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { DiffModel } from './state.svelte';

	/** Read-only unified diff of one file (working tree or staged). */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as DiffModel);
	let text = $state<string | undefined>(undefined);
	let error = $state<string | undefined>(undefined);

	async function load() {
		error = undefined;
		try {
			text = await git.diff(model.root, model.path, model.staged);
		} catch (e) {
			error = nativeErrorMessage(e);
		}
	}

	$effect(() => {
		void model.path;
		void load();
	});

	// Refresh when files change on disk.
	$effect(() => {
		const sub = app.project.onDidChangeFiles(() => void load());
		return () => sub.dispose();
	});

	type Line = { kind: 'add' | 'del' | 'hunk' | 'meta' | 'ctx'; text: string; old?: number; new?: number };
	const lines = $derived.by((): Line[] => {
		if (!text) return [];
		const out: Line[] = [];
		let oldNo = 0;
		let newNo = 0;
		for (const raw of text.split('\n')) {
			const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
			if (hunk) {
				oldNo = Number(hunk[1]);
				newNo = Number(hunk[2]);
				out.push({ kind: 'hunk', text: raw });
			} else if (/^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|\\ No newline)/.test(raw)) {
				out.push({ kind: 'meta', text: raw });
			} else if (raw.startsWith('+')) out.push({ kind: 'add', text: raw.slice(1), new: newNo++ });
			else if (raw.startsWith('-')) out.push({ kind: 'del', text: raw.slice(1), old: oldNo++ });
			else if (raw.startsWith(' ')) out.push({ kind: 'ctx', text: raw.slice(1), old: oldNo++, new: newNo++ });
		}
		return out.filter((l) => l.kind !== 'meta');
	});
</script>

<div class="diff">
	<header>
		<span class="path" title={model.path}>{app.project.relative(model.path)}</span>
		<span class="kind">{model.staged ? 'Staged changes' : 'Working tree changes'}</span>
		<IconButton icon={RefreshCw} size={14} label="Refresh" onclick={load} />
	</header>
	{#if error}
		<p class="message">{error}</p>
	{:else if text === undefined}
		<p class="message">Loading…</p>
	{:else if lines.length === 0}
		<p class="message">No differences, or the file is binary.</p>
	{:else}
		<div class="lines" role="table" aria-label="Diff">
			{#each lines as line, i (i)}
				<div class="line {line.kind}" role="row">
					<span class="no" role="cell">{line.old ?? ''}</span>
					<span class="no" role="cell">{line.new ?? ''}</span>
					<span class="sign" role="cell">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ''}</span>
					<span class="code" role="cell">{line.text}</span>
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.diff {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
		height: 30px;
		flex: none;
		padding: 0 var(--cc-space-2) 0 var(--cc-space-4);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.kind {
		flex: 1;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.message {
		padding: var(--cc-space-4);
		color: var(--cc-fg-muted);
	}
	.lines {
		flex: 1;
		overflow: auto;
		font-family: var(--cc-font-mono, ui-monospace, Consolas, monospace);
		font-size: 12px;
		line-height: 19px;
	}
	.line {
		display: flex;
		min-width: max-content;
	}
	.no {
		width: 44px;
		flex: none;
		padding-right: 8px;
		color: var(--cc-fg-subtle);
		text-align: right;
		user-select: none;
	}
	.sign {
		width: 16px;
		flex: none;
		text-align: center;
		user-select: none;
	}
	.code {
		padding-right: var(--cc-space-4);
		white-space: pre;
	}
	.add {
		background: color-mix(in srgb, var(--cc-git-added) 16%, transparent);
	}
	.del {
		background: color-mix(in srgb, var(--cc-git-deleted) 16%, transparent);
	}
	.hunk {
		margin-top: 4px;
		background: var(--cc-accent-muted);
		color: var(--cc-fg-muted);
	}
	.hunk .code {
		padding-left: var(--cc-space-2);
	}
</style>
