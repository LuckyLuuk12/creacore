<script lang="ts">
	import Play from '@lucide/svelte/icons/play';
	import { onMount, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage, writeBytes } from '#lib/app/native-project.ts';
	import { pickSavePath } from '#lib/app/native.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import { formatSize } from '#lib/modules/files/folder-path.ts';
	import { highlightLines, type Token } from '#lib/modules/text-files/code/highlight.ts';
	import { codeView } from '#lib/modules/text-files/code/views.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import TextFileEditor from '#lib/modules/text-files/TextFileEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { HttpClient } from './client.svelte';
	import { parseHttpFile, requestAt, toCurl, type HttpRequest } from './http-file';
	import { httpEditors } from './state';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	/** An `.http` file with a button for each request, and the answer next to it. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const file = $derived(parseHttpFile(model.text));
	const client = untrack(() => new HttpClient(app, () => editor.document.resource));
	const answer = $derived(client.answer);
	let tab = $state<'body' | 'headers'>('body');
	let raw = $state(false);
	let lines = $state.raw<Token[][]>();

	onMount(() => {
		void client.loadEnvironments();
		const { viewId } = editor;
		httpEditors.set(viewId, () => {
			const view = codeView(viewId);
			const line = view ? view.state.doc.lineAt(view.state.selection.main.head).number - 1 : 0;
			const request = requestAt(file, line);
			if (request) void client.send(model.text, request);
		});
		const sub = app.project.onDidChangeFiles(() => void client.loadEnvironments());
		return () => {
			httpEditors.delete(viewId);
			sub.dispose();
		};
	});

	const type = $derived(answer?.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1].split(';')[0]!.trim().toLowerCase() ?? '');
	const kind = $derived(/json/.test(type) ? 'json' : /xml/.test(type) ? 'xml' : /html/.test(type) ? 'html' : /javascript/.test(type) ? 'js' : /css/.test(type) ? 'css' : 'txt');
	const text = $derived.by(() => {
		if (answer?.text === undefined || raw || kind !== 'json') return answer?.text;
		try {
			return JSON.stringify(JSON.parse(answer.text), null, 2);
		} catch {
			return answer.text;
		}
	});
	const LONGEST = 400_000;
	$effect(() => {
		const [code, name] = [text, `answer.${kind}`];
		lines = undefined;
		if (!code || code.length > LONGEST) return;
		let stale = false;
		void highlightLines(code, name).then((l) => !stale && (lines = l));
		return () => void (stale = true);
	});
	const picture = $derived(answer && /^image\/(png|jpeg|gif|webp|avif)$/.test(type) ? URL.createObjectURL(new Blob([answer.bytes], { type })) : undefined);
	$effect(() => {
		const url = picture;
		return () => url && URL.revokeObjectURL(url);
	});

	function show(request: HttpRequest) {
		const view = codeView(editor.viewId);
		if (!view) return;
		const { from } = view.state.doc.line(Math.min(request.line + 1, view.state.doc.lines));
		view.dispatch({ selection: { anchor: from }, scrollIntoView: true });
	}
	async function curl(request: HttpRequest) {
		try {
			await navigator.clipboard.writeText(toCurl(await client.prepare(model.text, request)));
			app.notifications.info('Copied as a curl command', 'It holds the filled-in values, also of secrets.');
		} catch (error) {
			app.notifications.error('Could not copy', nativeErrorMessage(error));
		}
	}
	async function save() {
		if (!answer) return;
		const path = await pickSavePath({ title: 'Save Answer', defaultPath: `answer.${kind === 'txt' ? (type.startsWith('image/') ? type.slice(6).replace('jpeg', 'jpg') : 'txt') : kind}` });
		if (path) await writeBytes(path, answer.bytes).catch((error) => app.reportError(error, 'Could not save the answer'));
	}
</script>

<div class="http"><div class="panes">
	<div class="source"><TextFileEditor {editor} /></div>
	<div class="side">
		{#if Object.keys(client.environments).length}
			<label class="env">Environment <Select small label="Environment" bind:value={client.environment} options={[{ value: '', label: 'None' }, ...choices(Object.keys(client.environments))]} /></label>
		{/if}
		<ul>
			{#each file.requests as r (r.line)}
				<li>
					<button type="button" class="send" aria-label="Send {r.name}" title="Send (Ctrl+Enter sends the request at the cursor)" onclick={() => client.send(model.text, r)}><Play size={13} /></button>
					<button type="button" class="name" title={r.url} onclick={() => show(r)}><b>{r.method}</b> {r.name.replace(new RegExp(`^${r.method} `), '')}</button>
					<button type="button" class="copy" onclick={() => curl(r)}>curl</button>
				</li>
			{:else}
				<li class="hint">Write a request, for example:<br /><code>GET https://example.com</code><br />Separate requests with <code>###</code>.</li>
			{/each}
		</ul>
		{#if client.busy}<p class="state">Waiting for {client.busy}… <Button size="sm" onclick={() => client.stop()}>Stop Waiting</Button></p>{/if}
		{#if client.error}<p class="state bad" role="alert">{client.error}</p>{/if}
		{#if answer}
			<div class="status">
				<strong class:bad={answer.status >= 400}>{answer.status} {answer.statusText}</strong>
				<span>{Math.round(answer.time)} ms, {formatSize(answer.bytes.length)}{answer.cut ? ' (the rest was left out)' : ''}</span>
				<Button size="sm" variant={tab === 'body' ? 'primary' : 'secondary'} aria-pressed={tab === 'body'} onclick={() => (tab = 'body')}>Body</Button>
				<Button size="sm" variant={tab === 'headers' ? 'primary' : 'secondary'} aria-pressed={tab === 'headers'} onclick={() => (tab = 'headers')}>Headers</Button>
				{#if kind === 'json'}<label><input type="checkbox" bind:checked={raw} /> As sent</label>{/if}
				<Button size="sm" onclick={save}>Save…</Button>
			</div>
			<div class="answer">
				{#if tab === 'headers'}
					<table><tbody>{#each answer.headers as [k, v], i (i)}<tr><th>{k}</th><td>{v}</td></tr>{/each}</tbody></table>
				{:else if picture}<img src={picture} alt="The answer" />
				{:else if text === undefined}<p class="hint">This is not text. Save it to look at it.</p>
				{:else if lines}<pre class="code">{#each lines as line, i (i)}{#each line as t, j (j)}<span class={t.cls}>{t.text}</span>{/each}{'\n'}{/each}</pre>
				{:else}<pre>{text.slice(0, LONGEST)}{text.length > LONGEST ? '\n… Save the answer to see all of it.' : ''}</pre>{/if}
			</div>
		{/if}
	</div>
</div></div>

<style>
	.http {
		height: 100%;
		container-type: inline-size;
	}
	.panes {
		display: flex;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.source {
		flex: 1 1 50%;
		min-width: 0;
		min-height: 0;
	}
	.side {
		display: flex;
		flex: 1 1 50%;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		border-left: var(--cc-border-width) solid var(--cc-border);
	}
	ul {
		flex: 0 1 auto;
		max-height: 40%;
		margin: 0;
		padding: var(--cc-space-1) 0;
		overflow: auto;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		padding: 0 var(--cc-space-2);
	}
	li button {
		padding: 5px;
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	li button:hover {
		background: var(--cc-bg-hover);
	}
	.send {
		color: var(--cc-success, #3fb950);
	}
	.name {
		flex: 1;
		overflow: hidden;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.copy {
		color: var(--cc-fg-subtle);
	}
	.hint {
		display: block;
		padding: var(--cc-space-3);
		color: var(--cc-fg-muted);
		line-height: 1.7;
	}
	.env,
	.state,
	.status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		margin: 0;
		padding: var(--cc-space-2) var(--cc-space-3);
	}
	.status span {
		flex: 1;
		color: var(--cc-fg-muted);
	}
	.bad {
		color: var(--cc-danger);
		overflow-wrap: anywhere;
	}
	.answer {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}
	pre {
		margin: 0;
		padding: var(--cc-space-2) var(--cc-space-3);
		font-family: var(--cc-font-mono);
		font-size: 12px;
		line-height: 1.5;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	table {
		border-collapse: collapse;
	}
	th,
	td {
		padding: 3px var(--cc-space-3);
		text-align: left;
		vertical-align: top;
		overflow-wrap: anywhere;
	}
	th {
		color: var(--cc-fg-muted);
		font-weight: normal;
	}
	img {
		max-width: 100%;
	}
	@container (max-width: 640px) {
		.panes {
			flex-direction: column;
		}
		.side {
			border-top: var(--cc-border-width) solid var(--cc-border);
			border-left: none;
		}
	}
</style>
