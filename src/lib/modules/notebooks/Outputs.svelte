<script lang="ts">
	import DOMPurify from 'dompurify';
	import type { Attachment } from 'svelte/attachments';
	import { openExternalUrl } from '#lib/app/native.ts';
	import MarkdownPreview from '#lib/modules/markdown/MarkdownPreview.svelte';
	import { ansiRuns } from '#lib/modules/text-files/ansi.ts';
	import { bestOf, isInteractive, joined, type MimeData, type Output } from './notebook';

	/** What a cell gave back. Nothing in it runs: scripts are left out. */
	let { outputs, path }: { outputs: readonly Output[]; path: string | undefined } = $props();

	const STYLE = `:host{display:block;contain:layout paint;overflow:auto;max-height:600px;font:13px var(--cc-font-ui,sans-serif);color:var(--cc-fg)}
table{border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{padding:3px 10px;text-align:right;border:none}thead tr{border-bottom:1px solid var(--cc-border-strong)}tbody tr:nth-child(even){background:color-mix(in srgb,var(--cc-fg) 5%,transparent)}a{color:var(--cc-accent)}img,svg{max-width:100%}`;
	/** HTML apart from the app: its styles stay inside, and it draws nothing outside its box. */
	const html =
		(text: string): Attachment<HTMLElement> =>
		(el) => {
			const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
			const style = document.createElement('style');
			style.textContent = STYLE;
			const body = document.createElement('div');
			body.innerHTML = DOMPurify.sanitize(text, { ADD_TAGS: ['style'], FORCE_BODY: true, FORBID_TAGS: ['form', 'iframe', 'object', 'embed', 'base', 'meta', 'link'] });
			for (const s of body.querySelectorAll('style')) s.textContent = (s.textContent ?? '').replace(/@import[^;]*(;|$)/gi, '');
			shadow.replaceChildren(style, body);
			const click = (event: Event) => {
				const link = (event.target as Element).closest?.('a');
				if (!link) return;
				event.preventDefault();
				const href = link.getAttribute('href') ?? '';
				if (/^https?:/i.test(href)) void openExternalUrl(href);
			};
			shadow.addEventListener('click', click);
			return () => shadow.removeEventListener('click', click);
		};
	const picture = (data: MimeData, mime: string) => `data:${mime};base64,${joined(data[mime]).replace(/\s/g, '')}`;
	const latex = (text: string) => (/^\s*(\$|\\\[|\\begin)/.test(text) ? text.replace(/^\s*\\\[/, '$$$$').replace(/\\\]\s*$/, '$$$$') : `$$${text}$$`);
</script>

{#snippet terminal(text: string, error = false)}
	<pre class:error>{#each ansiRuns(text) as run, i (i)}{#if run.style}<span style={run.style}>{run.text}</span>{:else}{run.text}{/if}{/each}</pre>
{/snippet}

{#each outputs as output, i (i)}
	{#if output.output_type === 'stream'}
		{@render terminal(joined(output.text), output.name === 'stderr')}
	{:else if output.output_type === 'error'}
		<div class="failure"><strong>{output.ename}</strong>{output.evalue ? `: ${output.evalue}` : ''}</div>
		{#if output.traceback?.length}{@render terminal(output.traceback.join('\n'))}{/if}
	{:else if output.data}
		{@const mime = bestOf(output.data)}
		{#if isInteractive(output.data)}<p class="note">Interactive parts of this output are not shown.</p>{/if}
		{#if mime === 'text/html' || mime === 'image/svg+xml'}<div {@attach html(joined(output.data[mime]))}></div>
		{:else if mime?.startsWith('image/')}<img src={picture(output.data, mime)} alt={joined(output.data['text/plain'])} />
		{:else if mime === 'text/markdown' || mime === 'text/latex'}
			<div class="cell-text"><MarkdownPreview text={mime === 'text/latex' ? latex(joined(output.data[mime])) : joined(output.data[mime])} {path} readOnly onwrite={() => undefined} breaks={false} showProperties={false} /></div>
		{:else if mime === 'application/json'}{@render terminal(JSON.stringify(output.data[mime], null, 2))}
		{:else if mime}{@render terminal(joined(output.data[mime]))}{/if}
	{/if}
{/each}

<style>
	pre {
		max-height: 480px;
		margin: 0;
		padding: 2px 0;
		overflow: auto;
		font-family: var(--cc-font-mono);
		font-size: var(--cc-font-size-sm);
		line-height: 1.45;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
	}
	pre.error {
		padding-left: 8px;
		border-left: 2px solid var(--cc-warning);
	}
	.failure {
		padding: 4px 0;
		color: var(--cc-danger);
		user-select: text;
	}
	img {
		display: block;
		max-width: 100%;
		border-radius: var(--cc-radius-sm);
		background: #fff;
	}
	.note {
		margin: 4px 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>
