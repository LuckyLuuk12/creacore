<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import MarkdownPreview from '#lib/modules/markdown/MarkdownPreview.svelte';
	import Bold from '@lucide/svelte/icons/bold';
	import Code from '@lucide/svelte/icons/code';
	import FilePlus from '@lucide/svelte/icons/file-plus-2';
	import FileText from '@lucide/svelte/icons/file-text';
	import Italic from '@lucide/svelte/icons/italic';
	import List from '@lucide/svelte/icons/list';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import Trash from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import { onDestroy, tick, untrack } from 'svelte';
	import { columnOf, tagHue } from './columns';
	import { linkNumbers, type Priority } from './task-line';
	import type { Task, TaskList } from './tasks.svelte.ts';

	/** One task with all there is to it. What is typed is saved on leaving the field. */
	interface Props {
		task: Task;
		list: TaskList;
		onclose: () => void;
		onlink: (href: string) => void;
		onfile: (file: string) => void;
		onnote: () => void;
		onaddlink: () => void;
	}
	let { task: t, list, onclose, onlink, onfile, onnote, onaddlink }: Props = $props();
	const app = getApp();

	const statuses = $derived.by(() => {
		const all = list.columns.some((c) => c.status === t.status.replace('X', 'x')) ? list.columns : [...list.columns, columnOf(t.status, list.columns)];
		return all.map((c) => ({ value: c.status, label: c.name, color: c.color }));
	});
	const PRIORITIES = [
		{ value: 0, label: 'No priority' },
		{ value: 1, label: 'High', color: '#e5534b' },
		{ value: 2, label: 'Medium', color: '#d9a33f' },
		{ value: 3, label: 'Low', color: '#4c8dff' },
		{ value: 4, label: 'Lowest', color: '#8b949e' }
	];

	let title = $state<string>();
	let draft = $state<string>();
	let area = $state<HTMLTextAreaElement>();
	let tag = $state('');
	let tagging = $state(false);
	let step = $state('');
	const free = $derived(list.tags.filter((x) => !t.tags.includes(x) && x.includes(tag.trim().replace(/^#/, '').toLowerCase())).slice(0, 12));

	/** The task being typed in: when another one is chosen, the text still goes to this one. */
	let mine: Task | undefined;
	const own = () => (mine && mine.key !== t.key ? mine : t);

	function rename() {
		const next = title?.trim();
		title = undefined;
		const task = own();
		if (next && next !== task.text) void list.rename(task, next);
	}
	async function edit() {
		mine = t;
		draft = t.body;
		await tick();
		area?.focus();
		area?.setSelectionRange(draft.length, draft.length);
	}
	function save() {
		const next = draft;
		draft = undefined;
		const task = own();
		if (next !== undefined && next.trimEnd() !== task.body.trimEnd()) void list.describe(task, next);
	}
	// Closing the panel or the editor does not lose what was typed.
	onDestroy(() => untrack(() => (rename(), save())));

	function addTag(name: string) {
		const clean = name.trim().replace(/^#/, '').replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_/-]/gu, '');
		tag = '';
		if (/[\p{L}_]/u.test(clean)) void list.tag(t, clean, true);
	}
	function addStep() {
		const words = step.trim();
		step = '';
		if (words) void list.append(t, `- [ ] ${words}`);
	}

	/** Puts marks around the selection, or before its lines. */
	async function mark(before: string, after = '', lines = false) {
		if (!area || draft === undefined) return;
		let { selectionStart: a, selectionEnd: b } = area;
		if (lines) {
			a = draft.lastIndexOf('\n', a - 1) + 1;
			const part = draft.slice(a, b).split('\n').map((l) => before + l).join('\n');
			draft = draft.slice(0, a) + part + draft.slice(b);
			b = a + part.length;
			a = b;
		} else {
			draft = draft.slice(0, a) + before + draft.slice(a, b) + after + draft.slice(b);
			a += before.length;
			b += before.length;
		}
		await tick();
		area?.focus();
		area?.setSelectionRange(a, b);
	}
	function keys(e: KeyboardEvent) {
		const mod = e.ctrlKey || e.metaKey;
		const key = e.key.toLowerCase();
		if (mod && (key === 'enter' || key === 's')) {
			e.preventDefault();
			save();
		} else if (mod && (key === 'b' || key === 'i')) {
			e.preventDefault();
			e.stopPropagation();
			void mark(key === 'b' ? '**' : '*', key === 'b' ? '**' : '*');
		} else if (e.key === 'Escape') {
			e.stopPropagation();
			draft = undefined;
		} else if (e.key === 'Enter' && !mod && !e.shiftKey && area && draft !== undefined && area.selectionStart === area.selectionEnd) {
			// A list goes on, and ends on an empty item.
			const at = area.selectionStart;
			const from = draft.lastIndexOf('\n', at - 1) + 1;
			const item = /^(\s*)([-*+]|(\d+)([.)]))( \[.\])? (.*)$/.exec(draft.slice(from, at));
			if (!item) return;
			e.preventDefault();
			const next = item[6] ? `\n${item[1]}${item[3] ? `${Number(item[3]) + 1}${item[4]}` : item[2]}${item[5] ? ' [ ]' : ''} ` : '';
			const start = item[6] ? at : from;
			draft = draft.slice(0, start) + next + draft.slice(at);
			void tick().then(() => area?.setSelectionRange(start + next.length, start + next.length));
		}
	}

	async function remove() {
		const extra = t.body ? ' and its description' : '';
		const choice = await app.dialogs.confirm({
			title: 'Delete this task?',
			message: `"${t.text}"${extra} will be taken out of ${t.file}.`,
			buttons: [
				{ id: 'delete', label: 'Delete', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'delete') return;
		title = draft = undefined;
		void list.remove(t);
		onclose();
	}
	const inside = (href: string) => {
		if (!/^#task-\d+$/.test(href)) return false;
		onlink(href);
		return true;
	};
</script>

<aside aria-label="Task">
	<header>
		{#if t.number}<b>#{t.number}</b>{:else}<button type="button" class="quiet" title="Give this task a number to refer to it with" onclick={() => list.number(t)}>Give it a number</button>{/if}
		<button type="button" class="quiet where" title="Open {t.file} at line {t.line + 1}" onclick={onnote}><FileText size={13} /><span>{basename(t.file)}</span></button>
		<IconButton icon={Trash} size={14} label="Delete task" onclick={remove} />
		<IconButton icon={X} size={15} label="Close" onclick={onclose} />
	</header>
	<div class="body">
		<textarea
			class="title"
			class:done={list.done(t)}
			rows="1"
			aria-label="Task"
			value={title ?? t.text}
			oninput={(e) => ((mine = t), (title = e.currentTarget.value.replace(/\n/g, ' ')))}
			onblur={rename}
			onkeydown={(e) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					e.currentTarget.blur();
				} else if (e.key === 'Escape') {
					e.stopPropagation();
					title = undefined;
				}
			}}
		></textarea>

		<div class="fields">
			<span>Status</span><Select value={t.status.replace('X', 'x')} options={statuses} label="Status" onchange={(s) => list.move(t, s)} />
			<span>Priority</span><Select value={t.priority ?? 0} options={PRIORITIES} label="Priority" onchange={(p) => list.rank(t, (p || undefined) as Priority | undefined)} />
			<span>Due</span><DatePicker value={t.due} label="Due" onchange={(d) => list.plan(t, d)} />
			<span>Tags</span>
			<div class="tags">
				{#each t.tags as name (name)}<span class="tag" style:--hue={tagHue(name)}>{name}<button type="button" aria-label="Remove {name}" onclick={() => list.tag(t, name, false)}><X size={10} /></button></span>{/each}
				<input
					placeholder="Add tag"
					aria-label="Add a tag"
					bind:value={tag}
					onfocus={() => (tagging = true)}
					onblur={() => (tagging = false)}
					onkeydown={(e) => {
						if (e.key === 'Enter' || e.key === ',') {
							e.preventDefault();
							addTag(tag);
						}
					}}
				/>
				{#if tagging && free.length}
					<div class="suggest">
						<!-- The field keeps the focus, so the list stays open for more. -->
						{#each free as name (name)}<button type="button" class="tag" style:--hue={tagHue(name)} onpointerdown={(e) => e.preventDefault()} onclick={() => addTag(name)}>{name}</button>{/each}
					</div>
				{/if}
			</div>
		</div>

		<section>
			<h4>
				Description
				{#if draft !== undefined}
					<span class="marks">
						{#each [{ icon: Bold, label: 'Bold (Ctrl+B)', run: () => mark('**', '**') }, { icon: Italic, label: 'Italic (Ctrl+I)', run: () => mark('*', '*') }, { icon: Code, label: 'Code', run: () => mark('`', '`') }, { icon: List, label: 'List', run: () => mark('- ', '', true) }, { icon: ListChecks, label: 'Steps', run: () => mark('- [ ] ', '', true) }] as b (b.label)}
							<button type="button" title={b.label} aria-label={b.label} onpointerdown={(e) => e.preventDefault()} onclick={b.run}><b.icon size={13} /></button>
						{/each}
					</span>
				{:else if t.body}<button type="button" class="quiet" onclick={edit}>Edit</button>{/if}
			</h4>
			{#if draft !== undefined}
				<textarea class="text" bind:this={area} bind:value={draft} rows={Math.min(24, Math.max(6, draft.split('\n').length + 1))} placeholder="Markdown: **bold**, lists, - [ ] steps, [[links]], #12" aria-label="Description" onblur={save} onkeydown={keys}></textarea>
				<small>Saved when you leave it. Escape leaves it as it was.</small>
			{:else if t.body}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="shown" title="Double-click to edit" ondblclick={edit}>
					<MarkdownPreview text={linkNumbers(t.body, (n) => list.numbers.has(n))} path={list.index.path(t.file)} readOnly={false} breaks showProperties={false} onwrite={(text) => list.describe(t, text.replace(/\[(#\d+)\]\(#task-\d+\)/g, '$1'))} onlink={inside} />
				</div>
			{:else}
				<button type="button" class="empty" onclick={edit}>Add a description…</button>
			{/if}
			<form
				onsubmit={(e) => {
					e.preventDefault();
					addStep();
				}}
			>
				<input placeholder="Add a step" aria-label="Add a step" bind:value={step} />
			</form>
		</section>

		<section>
			<h4>Links <button type="button" class="quiet" onclick={onaddlink}><FilePlus size={13} /> Add a file or note</button></h4>
			{#each t.links as link, i (i)}
				<button type="button" class="link" class:missing={!link.exists} title={link.exists ? link.to : `${link.to} does not exist`} onclick={() => onfile(link.to)}><FileIcon name={link.exists ? link.to : 'x.md'} size={14} /><span>{link.to}</span></button>
			{:else}<small>None yet. You can also drop a file from the explorer on the task.</small>{/each}
		</section>
	</div>
</aside>

<style>
	aside {
		display: flex;
		flex: none;
		flex-direction: column;
		box-sizing: border-box;
		width: min(400px, 100%);
		min-height: 0;
		border-left: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	header b {
		color: var(--cc-fg-muted);
	}
	.where {
		flex: 1;
		min-width: 0;
	}
	.where span,
	.link span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.body {
		flex: 1;
		padding: var(--cc-space-3) var(--cc-space-4) var(--cc-space-5);
		overflow: auto;
	}
	button {
		border: none;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.quiet {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 6px;
		border-radius: var(--cc-radius-sm);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: normal;
	}
	.quiet:hover,
	.marks button:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	textarea,
	input {
		box-sizing: border-box;
		width: 100%;
		padding: 5px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
		resize: vertical;
	}
	.title {
		field-sizing: content;
		margin: 0 -8px;
		width: calc(100% + 16px);
		border-color: transparent;
		background: transparent;
		font-size: var(--cc-font-size-lg);
		font-weight: var(--cc-font-weight-semibold);
		resize: none;
	}
	.title:hover {
		border-color: var(--cc-border);
	}
	.title:focus {
		background: var(--cc-bg-input);
	}
	.title.done {
		color: var(--cc-fg-muted);
		text-decoration: line-through;
	}
	.fields {
		display: grid;
		grid-template-columns: 64px minmax(0, 1fr);
		gap: 6px var(--cc-space-3);
		align-items: center;
		justify-items: start;
		margin: var(--cc-space-3) 0;
	}
	.fields > span {
		color: var(--cc-fg-muted);
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
	}
	.tags input {
		width: 90px;
		height: 24px;
	}
	.suggest {
		display: flex;
		flex-basis: 100%;
		flex-wrap: wrap;
		gap: 4px;
	}
	.tag {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		padding: 1px 8px;
		border-radius: 10px;
		background: hsl(var(--hue) 65% 50% / 0.2);
		color: color-mix(in srgb, hsl(var(--hue) 75% 55%) 62%, var(--cc-fg));
		font-size: var(--cc-font-size-xs);
	}
	.tag button {
		display: grid;
		padding: 2px;
		opacity: 0.7;
	}
	.tag button:hover {
		opacity: 1;
	}
	section {
		margin-top: var(--cc-space-4);
	}
	h4 {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 24px;
		margin: 0 0 4px;
		font-size: var(--cc-font-size-sm);
	}
	.marks {
		display: flex;
	}
	.marks button {
		display: grid;
		place-items: center;
		width: 24px;
		height: 22px;
		border-radius: var(--cc-radius-sm);
		color: var(--cc-fg-muted);
	}
	.text {
		font-family: var(--cc-font-mono);
		line-height: 1.5;
	}
	.empty {
		width: 100%;
		padding: 12px;
		border: var(--cc-border-width) dashed var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		color: var(--cc-fg-subtle);
		text-align: left;
	}
	.empty:hover {
		color: var(--cc-fg);
	}
	.shown {
		padding: 8px 10px;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-editor);
	}
	.shown :global(.markdown-preview) {
		height: auto;
		background: none;
	}
	.shown :global(.markdown-body) {
		padding: 0;
		font-size: var(--cc-font-size-md);
		line-height: 1.55;
	}
	.shown :global(.markdown-body > div > :last-child) {
		margin-bottom: 0;
	}
	form {
		margin-top: 6px;
	}
	small {
		color: var(--cc-fg-subtle);
	}
	.link {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 4px 6px;
		border-radius: var(--cc-radius-sm);
		text-align: left;
	}
	.link:hover {
		background: var(--cc-bg-hover);
	}
	.link.missing {
		opacity: 0.6;
		text-decoration: line-through;
	}
</style>
