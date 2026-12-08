<script lang="ts">
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { getApp } from '#lib/app/app-context.ts';
	import { git, nativeErrorMessage } from '#lib/app/native-project.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { highlightLines, type Token } from '#lib/modules/text-files/code/highlight.ts';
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

	/** `side` and `at`: the line's place in the old or new text rebuilt from the hunks, for highlighting. */
	type Line = { kind: 'add' | 'del' | 'hunk' | 'meta' | 'ctx'; text: string; old?: number; new?: number; side?: 'old' | 'new'; at?: number };
	const parsed = $derived.by(() => {
		const lines: Line[] = [];
		const oldSide: string[] = [];
		const newSide: string[] = [];
		if (!text) return { lines, old: '', next: '' };
		let oldNo = 0;
		let newNo = 0;
		for (const raw of text.split('\n')) {
			const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
			if (hunk) {
				oldNo = Number(hunk[1]);
				newNo = Number(hunk[2]);
				lines.push({ kind: 'hunk', text: raw });
			} else if (/^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|\\ No newline)/.test(raw)) {
				continue;
			} else if (raw.startsWith('+')) {
				lines.push({ kind: 'add', text: raw.slice(1), new: newNo++, side: 'new', at: newSide.length });
				newSide.push(raw.slice(1));
			} else if (raw.startsWith('-')) {
				lines.push({ kind: 'del', text: raw.slice(1), old: oldNo++, side: 'old', at: oldSide.length });
				oldSide.push(raw.slice(1));
			} else if (raw.startsWith(' ')) {
				lines.push({ kind: 'ctx', text: raw.slice(1), old: oldNo++, new: newNo++, side: 'new', at: newSide.length });
				oldSide.push(raw.slice(1));
				newSide.push(raw.slice(1));
			}
		}
		return { lines, old: oldSide.join('\n'), next: newSide.join('\n') };
	});
	const lines = $derived(parsed.lines);

	// Syntax colours: each side is rebuilt from the hunks and highlighted as code of the file's type.
	let tokens = $state.raw<{ old?: Token[][]; next?: Token[][] }>({});
	$effect(() => {
		const { old, next } = parsed;
		const path = model.path;
		let cancelled = false;
		void Promise.all([highlightLines(old, path), highlightLines(next, path)])
			.then(([o, n]) => {
				if (!cancelled) tokens = { old: o, next: n };
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	});
	const tokensOf = (line: Line): Token[] | undefined => {
		const side = line.side === 'old' ? tokens.old : tokens.next;
		return line.at === undefined ? undefined : side?.[line.at];
	};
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
				{@const parts = tokensOf(line)}
				<div class="line {line.kind}" role="row">
					<span class="no" role="cell">{line.old ?? ''}</span>
					<span class="no" role="cell">{line.new ?? ''}</span>
					<span class="sign" role="cell">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ''}</span>
					<span class="code" role="cell"
						>{#if parts}{#each parts as part, p (p)}<span class={part.cls}>{part.text}</span>{/each}{:else}{line.text}{/if}</span
					>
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
