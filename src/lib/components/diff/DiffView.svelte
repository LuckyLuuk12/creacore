<script lang="ts">
	import { highlightLines, type Token } from '#lib/modules/text-files/code/highlight.ts';

	/** A unified diff (`text`) with line numbers and the syntax colours of `path`'s language. */
	let { text, path, empty = 'No differences, or the file is binary.' }: { text: string; path: string; empty?: string } = $props();

	/** `side` and `at`: the line's place in the old or new text rebuilt from the hunks, for highlighting. */
	type Line = { kind: 'add' | 'del' | 'hunk' | 'meta' | 'ctx'; text: string; old?: number; new?: number; side?: 'old' | 'new'; at?: number };
	const parsed = $derived.by(() => {
		const lines: Line[] = [];
		const oldSide: string[] = [];
		const newSide: string[] = [];
		if (!text) return { lines, old: '', next: '' };
		let oldNo = 0;
		let newNo = 0;
		// Inside a hunk, "--- x" is the removed line "-- x", not a file header.
		let inHunk = false;
		for (const raw of text.split('\n')) {
			if (raw.startsWith('diff ')) inHunk = false;
			const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
			if (hunk) {
				oldNo = Number(hunk[1]);
				newNo = Number(hunk[2]);
				inHunk = true;
				lines.push({ kind: 'hunk', text: raw });
			} else if (!inHunk || raw.startsWith('\\')) {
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
		const file = path;
		let cancelled = false;
		void Promise.all([highlightLines(old, file), highlightLines(next, file)])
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

{#if lines.length === 0}
	<p class="message">{empty}</p>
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

<style>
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
