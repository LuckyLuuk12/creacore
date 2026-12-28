<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import { getApp } from '#lib/app/app-context.ts';
	import { git, nativeErrorMessage, type GitBlameLine } from '#lib/app/native-project.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { FileHistoryModel } from './state.svelte';
	import { keepScroll } from '#lib/shell/keep-scroll.ts';

	/** The lines of a file with the commit that last changed each. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as FileHistoryModel);
	let lines = $state.raw<GitBlameLine[]>();
	let error = $state<string>();
	const ROW = 19;
	let top = $state(0);
	let height = $state(600);
	const first = $derived(Math.max(0, Math.floor(top / ROW) - 10));
	const shown = $derived(lines?.slice(first, first + Math.ceil(height / ROW) + 20) ?? []);
	const newest = $derived(lines?.reduce((t, l) => Math.max(t, l.date), 0) ?? 0);
	const oldest = $derived(lines?.reduce((t, l) => Math.min(t, l.date), Infinity) ?? 0);

	async function load() {
		try {
			lines = await git.blame(model.root, model.path);
			error = undefined;
		} catch (e) {
			error = nativeErrorMessage(e);
		}
	}
	$effect(() => {
		void load();
		const sub = app.project.onDidChangeFiles(() => void load());
		return () => sub.dispose();
	});
	const uncommitted = (l: GitBlameLine) => /^0+$/.test(l.hash);
	/** Recent lines stand out. */
	const age = (l: GitBlameLine) => (newest > oldest ? (l.date - oldest) / (newest - oldest) : 1);
	const date = (t: number) => new Date(t * 1000).toLocaleDateString(locale());
</script>

{#if error}
	<EmptyState title="Cannot show this">{error}</EmptyState>
{:else}
	<div class="blame" bind:clientHeight={height} {@attach keepScroll} onscroll={(e) => (top = e.currentTarget.scrollTop)}>
		<div style:height="{(lines?.length ?? 0) * ROW}px">
			<div style:transform="translateY({first * ROW}px)">
				{#each shown as l, i (first + i)}
					{@const at = first + i}
					{@const same = at > 0 && lines?.[at - 1]?.hash === l.hash}
					<div class="line" class:start={!same}>
						<button type="button" style:--age={age(l)} tabindex={same ? -1 : 0} title="{l.summary}&#10;{l.author}, {date(l.date)}" disabled={uncommitted(l)} onclick={() => app.run('git.fileHistory', model.path, l.hash)}>
							{#if !same || i === 0}<span class="who">{uncommitted(l) ? 'Not committed' : l.author}</span><span>{uncommitted(l) ? '' : date(l.date)}</span>{/if}
						</button>
						<span class="number">{at + 1}</span>
						<code>{l.text}</code>
					</div>
				{/each}
			</div>
		</div>
	</div>
{/if}

<style>
	.blame {
		height: 100%;
		overflow: auto;
		background: var(--cc-bg-editor);
	}
	.line {
		display: flex;
		width: max-content;
		min-width: 100%;
		height: 19px;
		line-height: 19px;
	}
	.line.start {
		box-shadow: inset 0 1px 0 var(--cc-border);
	}
	button {
		position: sticky;
		left: 0;
		display: flex;
		flex: 0 0 210px;
		gap: var(--cc-space-2);
		padding: 0 var(--cc-space-2);
		border: none;
		border-left: 3px solid color-mix(in srgb, var(--cc-accent) calc(var(--age) * 100%), var(--cc-border));
		background: var(--cc-bg-panel);
		color: var(--cc-fg-muted);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		text-align: left;
		cursor: pointer;
	}
	button:disabled {
		cursor: default;
	}
	.who {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.number {
		flex: 0 0 48px;
		padding-right: var(--cc-space-3);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		text-align: right;
	}
	code {
		font-family: var(--cc-font-mono);
		font-size: 12px;
		tab-size: 4;
		white-space: pre;
	}
</style>
