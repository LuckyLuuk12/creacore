<script lang="ts">
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import FileText from '@lucide/svelte/icons/file-text';
	import History from '@lucide/svelte/icons/history';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import Plug from '@lucide/svelte/icons/plug';
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import Square from '@lucide/svelte/icons/square';
	import SquarePen from '@lucide/svelte/icons/square-pen';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { locale } from '#lib/i18n/index.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import Answer from './Answer.svelte';
	import Approval from './Approval.svelte';
	import type { Assistant } from './assistant.svelte';
	import Programs from './Programs.svelte';
	import { reachOf } from './providers';
	import { aboutCall } from './run-tool';
	import Setup from './Setup.svelte';
	import { assistant, assistantState } from './state.svelte';
	import { inFront } from './tools/app';
	import type { Call, Message, Result } from './wire';

	let {}: PanelProps = $props();
	const app = getApp();
	const a = $derived(assistantState.current);
	let failed = $state('');

	$effect(() => {
		if (!a) assistant(app).catch((error: unknown) => (failed = String(error)));
	});

	/** What each tool does, in words. */
	const DOING: Record<string, { now: string; done: string }> = {
		list_files: { now: 'Looks at the files', done: 'Looked at the files' },
		read_file: { now: 'Reads', done: 'Read' },
		search_text: { now: 'Searches for', done: 'Searched for' },
		edit_file: { now: 'Works on', done: 'Changed' },
		write_file: { now: 'Writes', done: 'Wrote' },
		move_file: { now: 'Moves', done: 'Moved' },
		delete_file: { now: 'Deletes', done: 'Deleted' },
		editor_state: { now: 'Looks at the editor', done: 'Looked at the editor' },
		open_file: { now: 'Opens', done: 'Opened' },
		about_creacore: { now: 'Looks up', done: 'Looked up' },
		run_command: { now: 'Runs', done: 'Ran' },
		read_board: { now: 'Reads', done: 'Read' },
		edit_board: { now: 'Works on', done: 'Changed' },
		read_table: { now: 'Reads', done: 'Read' },
		query_database: { now: 'Asks the database', done: 'Asked the database' },
		edit_table: { now: 'Works on', done: 'Changed' },
		view_image: { now: 'Looks at', done: 'Looked at' },
		convert_files: { now: 'Converts', done: 'Converted' },
		read_video_edit: { now: 'Reads', done: 'Read' },
		edit_video: { now: 'Works on', done: 'Changed' }
	};

	let list = $state<HTMLElement>();
	let box = $state<HTMLTextAreaElement>();
	let choosing = $state(false);
	/** Stays at the end while text comes in, unless the person scrolled up. */
	let follow = true;

	const chat = $derived(a?.chat);
	const mine = $derived(a?.approvals.waiting.filter((w) => w.from || w.source === a.chat.id) ?? []);
	const elsewhere = $derived((a?.approvals.waiting.length ?? 0) - mine.length);
	const front = $derived.by(() => {
		void app.editorArea.activeViewId;
		return inFront(app)?.path;
	});
	const withFile = $derived(a?.withFile ?? app.settings.get('assistant.context'));

	$effect(() => {
		void chat?.messages;
		void chat?.live;
		void mine.length;
		if (list && follow) list.scrollTop = list.scrollHeight;
	});
	$effect(() => {
		if (a?.draft) box?.focus();
	});

	const resultOf = (messages: readonly Message[], at: number, call: Call): Result | undefined => {
		const next = messages[at + 1];
		return next?.role === 'results' ? next.results.find((r) => r.id === call.id) : undefined;
	};
	const when = (at: number) => new Date(at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
	const count = (n: number) => (n < 1000 ? String(n) : `${Math.round(n / 1000)}k`);

	function send(a: Assistant) {
		const text = a.draft;
		if (!text.trim() || a.chat.busy) return;
		if (!a.connection) return void (a.page = 'setup');
		a.draft = '';
		follow = true;
		void a.chat.say(text, withFile);
		a.withFile = undefined;
	}

	function keydown(e: KeyboardEvent, a: Assistant) {
		// Enter while an input method composes a character is not for us.
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			send(a);
		} else if (e.key === 'Escape' && a.chat.busy) a.chat.stop();
	}

	async function clear(a: Assistant) {
		const choice = await app.dialogs.confirm({
			title: 'Delete all chats of this folder?',
			message: 'They cannot be brought back. Your files stay as they are.',
			buttons: [
				{ id: 'delete', label: 'Delete', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (choice === 'delete') await a.remove(a.own.map((c) => c.id));
		choosing = false;
	}
</script>

{#snippet step(call: Call, result: Result | undefined, running: boolean)}
	{@const words = DOING[call.name]}
	{@const about = aboutCall(app, call)}
	<details class="step" class:failed={result?.failed}>
		<summary>
			{#if result?.failed}<CircleAlert size={13} aria-hidden="true" />{:else if running}<LoaderCircle size={13} class="cc-spin" aria-hidden="true" />{:else}<Check size={13} aria-hidden="true" />{/if}
			<span class="cut"><span>{words ? (running || result?.failed ? words.now : words.done) : call.name}</span> {about}</span>
		</summary>
		{#if result?.picture}<img src="data:{result.picture.type};base64,{result.picture.data}" alt="" />{/if}
		<pre>{result ? result.text.slice(0, 5000) : JSON.stringify(call.input, null, 2)?.slice(0, 5000)}</pre>
	</details>
{/snippet}

<div class="panel">
	{#if failed}<p class="problem">{failed}</p>
	{:else if !a || !chat}<p class="muted center">Loading…</p>
	{:else if a.page === 'setup'}<Setup assistant={a} />
	{:else if a.page === 'server'}<Programs assistant={a} />
	{:else}
		<div class="bar">
			{#if a.connections.length}
				<Select small grow label="AI" value={a.connection?.id ?? ''} options={a.connections.map((c) => ({ value: c.id, label: c.model ? `${c.name}: ${c.model}` : c.name }))} onchange={(id) => a.select(id)} disabled={chat.busy} />
			{:else}<span class="grow"></span>{/if}
			<IconButton icon={SquarePen} label="New chat" onclick={() => (a.newChat(), (choosing = false), box?.focus())} />
			<IconButton icon={History} label="Earlier chats" active={choosing} onclick={() => (choosing = !choosing)} />
			<IconButton icon={Plug} label="Let other AI programs in" active={!!a.server} onclick={() => (a.page = 'server')} />
			<IconButton icon={Settings2} label="Set up an AI" onclick={() => (a.page = 'setup')} />
		</div>

		{#if choosing}
			<div class="list">
				{#each a.own as c (c.id)}
					<button type="button" class="chat" class:active={c.id === chat.id} onclick={() => (void a.open(c), (choosing = false))}><span class="cut">{c.title}</span><span class="muted small">{when(c.at)}</span></button>
				{:else}<p class="muted center">There are no chats about this folder yet.</p>{/each}
				{#if a.own.length}<div class="center"><Button variant="danger" onclick={() => clear(a)}>Delete all of them</Button></div>{/if}
			</div>
		{:else}
			<div class="list" bind:this={list} onscroll={() => (follow = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 40)}>
				{#if !chat.messages.length}
					<div class="empty">
						{#if !a.connection}
							<h2>Work with an AI</h2>
							<p class="muted">It can read, search and change what is in the open folder, and explain how CreaCore works. You choose which AI: one with an API key, a model on your own computer, or a program such as Claude Code. Nothing is sent anywhere before that.</p>
							<Button variant="primary" onclick={() => (a.page = 'setup')}>Set up an AI</Button>
						{:else}
							<h2>What do you want to do?</h2>
							{#if !app.project.root}<p class="muted">Open a folder to let it work with your files.</p>{/if}
							<p class="muted small">
								{#if reachOf(a.connection) === 'computer'}What it reads stays on this computer.
								{:else if reachOf(a.connection) === 'network'}What it reads goes to a device in your network.
								{:else}What you write, and the files it reads for you, are sent to the service behind it.{/if}
								{app.settings.get('assistant.acceptEdits') ? 'Changes to files are made without asking, as you chose in the settings.' : 'You see each change to a file before it is made.'}
							</p>
						{/if}
					</div>
				{/if}

				{#each chat.messages as m, i (i)}
					{#if m.role === 'user'}
						<div class="user"><div class="said">{m.text}</div>{#if m.added}<div class="muted small cut">{m.added.join(', ')}</div>{/if}</div>
					{:else if m.role === 'assistant'}
						{#if m.text}<Answer text={m.text} />{/if}
						{#each m.calls as call (call.id)}
							{@const live = chat.live?.calls.find((c) => c.call.id === call.id)}
							{@const result = resultOf(chat.messages, i, call) ?? live?.result}
							{@render step(call, result, !result && !!live)}
						{/each}
						{#if m.note}<p class="muted small">{m.note}</p>{/if}
					{/if}
				{/each}

				{#if chat.live}
					{#each chat.live.calls.filter((c) => !chat.messages.some((m) => m.role === 'assistant' && m.calls.some((x) => x.id === c.call.id))) as c (c.call.id)}{@render step(c.call, c.result, !c.result)}{/each}
					{#if chat.live.text}<Answer text={chat.live.text} />{/if}
					{#if !mine.length && !chat.live.calls.some((c) => !c.result)}
						<p class="muted small doing"><LoaderCircle size={13} class="cc-spin" aria-hidden="true" />{chat.live.doing === 'thinking' ? 'Thinks…' : chat.live.doing ? 'Prepares a step…' : 'Works…'}</p>
					{/if}
				{/if}
				{#each mine as waiting (waiting.id)}<Approval {waiting} approvals={a.approvals} />{/each}
				{#if elsewhere > 0}<p class="muted small">Another chat waits for you: open it with the clock button.</p>{/if}
				{#if chat.error}
					<div class="problem" role="alert"><p>{chat.error}</p><Button onclick={() => chat.go()}>Try again</Button></div>
				{:else if chat.paused}
					<div class="paused"><p>It did as many steps as you allow for one question.</p><Button onclick={() => chat.go()}>Go on</Button></div>
				{/if}
			</div>

			<form
				class="composer"
				onsubmit={(e) => {
					e.preventDefault();
					send(a);
				}}
			>
				{#if a.approvals.trusted.has(chat.id)}<p class="small muted">Changes are accepted without asking in this chat. <button type="button" class="text" onclick={() => a.approvals.distrust(chat.id)}>Ask again</button></p>{/if}
				<textarea bind:this={box} bind:value={a.draft} rows="3" placeholder="Ask something, or say what to change…" aria-label="Message" onkeydown={(e) => keydown(e, a)}></textarea>
				<div class="under">
					{#if front}
						<button type="button" class="file" class:off={!withFile} aria-pressed={withFile} title={withFile ? 'Goes along with your question, with what is selected. Click to leave it out.' : 'Does not go along. Click to send it with your question.'} onclick={() => (a.withFile = !withFile)}><FileText size={12} aria-hidden="true" /><span class="cut">{front}</span></button>
					{:else}<span class="grow"></span>{/if}
					{#if chat.tokens.in}<span class="muted small" title="Tokens sent and received in this chat. Services count what they pay for in these.">{count(chat.tokens.in)} / {count(chat.tokens.out)}</span>{/if}
					{#if chat.busy}<IconButton icon={Square} label="Stop" onclick={() => chat.stop()} />
					{:else}<button type="submit" class="send" disabled={!a.draft.trim()} aria-label="Send" title="Send (Enter)"><ArrowUp size={16} aria-hidden="true" /></button>{/if}
				</div>
			</form>
		{/if}
	{/if}
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		font-size: var(--cc-font-size-md);
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.grow {
		flex: 1;
	}
	.list {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: var(--cc-space-3);
		min-height: 0;
		overflow-y: auto;
		padding: var(--cc-space-3);
	}
	.list > :global(*) {
		flex: none;
		max-width: 100%;
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--cc-space-3);
	}
	h2,
	p {
		margin: 0;
	}
	h2 {
		font-size: var(--cc-font-size-lg, 15px);
	}
	.chat {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.chat:hover,
	.chat.active {
		background: var(--cc-bg-hover);
	}
	.user {
		display: flex;
		flex-direction: column;
		align-self: flex-end;
		align-items: flex-end;
		gap: 2px;
		max-width: 92% !important;
	}
	.said {
		max-width: 100%;
		padding: var(--cc-space-2) var(--cc-space-3);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-active);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
	}
	.step {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.step summary {
		display: flex;
		align-items: center;
		gap: 6px;
		cursor: pointer;
		list-style: none;
	}
	.step summary > :global(svg) {
		flex: none;
	}
	.panel :global(.cc-spin) {
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(1turn);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.panel :global(.cc-spin) {
			animation: none;
		}
	}
	.step.failed summary > :global(svg) {
		color: var(--cc-warning, #d9821f);
	}
	.step img {
		display: block;
		max-width: 100%;
		max-height: 220px;
		margin-top: var(--cc-space-1);
	}
	.step pre {
		overflow: auto;
		max-height: 220px;
		margin: var(--cc-space-1) 0 0;
		padding: var(--cc-space-2);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg);
		font: var(--cc-font-size-xs) / 1.45 var(--cc-font-mono, monospace);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
	}
	.doing {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.problem,
	.paused {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--cc-space-2);
		overflow-wrap: anywhere;
	}
	.problem {
		color: var(--cc-danger);
		user-select: text;
	}
	.composer {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-1);
		margin: var(--cc-space-2);
		padding: var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg);
	}
	.composer:focus-within {
		border-color: var(--cc-accent);
	}
	textarea {
		width: 100%;
		max-height: 240px;
		border: none;
		outline: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		resize: none;
		field-sizing: content;
	}
	.under {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	.file {
		display: flex;
		flex: 0 1 auto;
		align-items: center;
		gap: 4px;
		min-width: 0;
		margin-right: auto;
		padding: 1px 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}
	.file > :global(svg) {
		flex: none;
	}
	.file.off {
		opacity: 0.5;
		text-decoration: line-through;
	}
	.send {
		display: grid;
		place-items: center;
		width: var(--cc-size-control);
		height: var(--cc-size-control);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}
	.send:disabled {
		opacity: 0.4;
	}
	.text {
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		cursor: pointer;
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.small {
		font-size: var(--cc-font-size-sm);
	}
	.center {
		align-self: center;
		padding: var(--cc-space-3);
		text-align: center;
	}
	.cut {
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
