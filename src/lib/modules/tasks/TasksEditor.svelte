<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { readText, statPath, writeText } from '#lib/app/native-project.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { basename, dirname, join, samePath } from '#lib/core/paths/paths.ts';
	import { noteIndex } from '#lib/modules/notes/note-index.svelte.ts';
	import type { NoteTask } from '#lib/modules/notes/parse.ts';
	import { applyCodeEdits, openLocation } from '#lib/modules/text-files/code/commands.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { dueGroup, setDue, setStatus } from './task-line';

	let {}: EditorProps = $props();
	const app = getApp();
	const index = noteIndex(app);
	$effect(() => index.use());

	interface Task extends NoteTask {
		file: string;
		raw: string;
		key: string;
	}
	type Grouping = 'due' | 'file' | 'tag';
	const saved = JSON.parse(localStorage.getItem('creacore.tasks.view') ?? '{}') as { board?: boolean; group?: Grouping; done?: boolean };
	let board = $state(saved.board ?? false);
	let group = $state<Grouping>(saved.group ?? 'due');
	let done = $state(saved.done ?? false);
	let search = $state('');
	$effect(() => localStorage.setItem('creacore.tasks.view', JSON.stringify({ board, group, done })));

	const two = (n: number) => String(n).padStart(2, '0');
	const now = new Date();
	const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
	const finished = (t: NoteTask) => /[xX-]/.test(t.status);

	const all = $derived([...index.notes].flatMap(([file, note]) => note.tasks.map((t): Task => ({ ...t, file, raw: note.lines[t.line]!, key: `${file}:${t.line}` }))));
	const shown = $derived.by(() => {
		const words = search.toLowerCase().split(/\s+/).filter(Boolean);
		return all.filter((t) => words.every((w) => (w.startsWith('#') ? t.tags.some((tag) => tag.startsWith(w.slice(1))) : `${t.text} ${t.file}`.toLowerCase().includes(w))));
	});
	const order = (a: Task, b: Task) => (a.due ?? '9').localeCompare(b.due ?? '9') || (a.priority ?? 2.5) - (b.priority ?? 2.5);
	const groups = $derived.by(() => {
		const list = shown.filter((t) => done || !finished(t));
		if (group === 'file') return [...Map.groupBy(list, (t) => t.file)];
		if (group === 'tag') {
			const out = new Map<string, Task[]>();
			for (const t of list) for (const tag of t.tags.length ? t.tags : ['']) out.set(tag, [...(out.get(tag) ?? []), t]);
			return [...out].sort(([a], [b]) => (a ? (b ? a.localeCompare(b) : -1) : 1)).map(([tag, tasks]) => [tag ? `#${tag}` : 'No tag', tasks.sort(order)] as const);
		}
		const by = Map.groupBy(list.sort(order), (t) => dueGroup(t.due, today));
		return (['Late', 'Today', 'This week', 'Later', 'No date'] as const).flatMap((name) => (by.has(name) ? [[name, by.get(name)!] as const] : []));
	});
	const COLUMNS = [
		{ title: 'To do', status: ' ', has: (t: Task) => !/[xX/-]/.test(t.status) },
		{ title: 'Doing', status: '/', has: (t: Task) => t.status === '/' },
		{ title: 'Done', status: 'x', has: (t: Task) => /[xX]/.test(t.status) }
	];
	const LIMIT = 400;

	/** Changes the task's line, in its editor when the note is open, else in the file. */
	async function change(task: Task, edit: (line: string) => string) {
		const path = index.path(task.file);
		try {
			const open = app.documents.all().find((d) => d.resource && samePath(d.resource, path) && typeof (d.model as { text?: unknown }).text === 'string');
			const text = open ? (open.model as { text: string }).text : await readText(path);
			const line = text.split(/\r?\n/)[task.line];
			if (line !== task.raw) {
				await index.update();
				return void app.notifications.warn('The note changed', open?.dirty ? 'It has unsaved changes. Save it, then try again.' : 'Its tasks were read again. Try once more.');
			}
			const next = edit(line);
			if (next === line) return;
			const dirty = open?.dirty;
			if (!open) await app.files.beforeWrite(path, 'save');
			await applyCodeEdits(app, [{ path, range: [task.line, 0, task.line, line.length], newText: next }]);
			// A note that was saved stays saved, as when a box is ticked in its preview.
			if (open && !dirty) await app.documents.save(open.id);
			app.project.notifyChanged([dirname(path)]);
		} catch (error) {
			app.reportError(error, 'Could not change the task');
		}
	}

	const mark = (t: Task, status: string) => void change(t, (l) => setStatus(l, status));
	const plan = (t: Task, due: string) => void change(t, (l) => setDue(l, due || undefined));

	let text = $state('');
	async function add() {
		const root = app.project.root;
		const words = text.trim().replace(/\s*\n\s*/g, ' ');
		if (!root || !words) return;
		const path = join(root, ...(app.settings.get('tasks.inbox') || 'Tasks.md').split(/[\\/]/).filter((p) => p && p !== '..'));
		try {
			const open = app.documents.all().find((d) => d.resource && samePath(d.resource, path));
			if (open?.dirty) return void app.notifications.warn(`"${basename(path)}" has unsaved changes`, 'Save it first.');
			const exists = await statPath(path).catch(() => null);
			const before = exists ? await readText(path) : '# Tasks\n\n';
			if (!exists) await app.files.create(path, false);
			else await app.files.beforeWrite(path, 'save');
			const eol = before.includes('\r\n') ? '\r\n' : '\n';
			await writeText(path, `${before}${before && !before.endsWith('\n') ? eol : ''}- [ ] ${words}${eol}`);
			text = '';
			app.project.notifyChanged([dirname(path)]);
		} catch (error) {
			app.reportError(error, 'Could not add the task');
		}
	}

	let dragged: Task | undefined;
	let target = $state<string>();
</script>

{#snippet row(t: Task)}
	<div class="task" class:finished={finished(t)}>
		<input type="checkbox" checked={/[xX]/.test(t.status)} aria-label="Done: {t.text}" onchange={(e) => mark(t, e.currentTarget.checked ? 'x' : ' ')} />
		{#if t.priority}<span class="priority p{t.priority}" title="Priority {['', 'high', 'medium', 'low', 'lowest'][t.priority]}">{t.priority < 3 ? '!'.repeat(3 - t.priority) : '↓'}</span>{/if}
		<button type="button" class="text" title="Open {t.file}" onclick={() => openLocation(app, { path: index.path(t.file), range: [t.line, 0, t.line, 0] })}>
			{t.text}{#if group !== 'file' || board}<small>{basename(t.file).replace(/\.\w+$/, '')}</small>{/if}
		</button>
		<input type="date" class:late={!!t.due && t.due < today && !finished(t)} class:none={!t.due} aria-label="Due date of {t.text}" value={t.due ?? ''} onchange={(e) => plan(t, e.currentTarget.value)} />
	</div>
{/snippet}

{#if !app.project.root}
	<EmptyState title="No folder open">Open a folder with notes to see their tasks.</EmptyState>
{:else}
	<div class="tasks">
		<div class="bar">
			<form
				onsubmit={(e) => {
					e.preventDefault();
					void add();
				}}
			>
				<input placeholder="New task" aria-label="New task" title="Added to {app.settings.get('tasks.inbox')}" bind:value={text} />
			</form>
			<input type="search" placeholder="Search, or #tag" aria-label="Search tasks" bind:value={search} />
			<div class="kinds" role="radiogroup" aria-label="View">
				<button type="button" role="radio" aria-checked={!board} onclick={() => (board = false)}>List</button>
				<button type="button" role="radio" aria-checked={board} onclick={() => (board = true)}>Board</button>
			</div>
			{#if !board}
				<select aria-label="Group by" bind:value={group}><option value="due">By date</option><option value="file">By note</option><option value="tag">By tag</option></select>
				<label><input type="checkbox" bind:checked={done} /> Finished too</label>
			{/if}
		</div>
		{#if index.ready && !all.length}
			<EmptyState title="No tasks yet">Write "- [ ] something" in a note, or add one above.</EmptyState>
		{:else if board}
			<div class="board">
				{#each COLUMNS as column (column.status)}
					{@const list = shown.filter(column.has).sort(order)}
					<section
						class:target={target === column.status}
						aria-label={column.title}
						ondragover={(e) => {
							if (!dragged) return;
							e.preventDefault();
							target = column.status;
						}}
						ondragleave={() => (target = undefined)}
						ondrop={(e) => {
							e.preventDefault();
							target = undefined;
							const t = dragged;
							if (t && !column.has(t)) void change(t, (l) => setStatus(l, column.status));
						}}
					>
						<h3>{column.title} <small>{list.length}</small></h3>
						{#each list.slice(0, LIMIT) as t (t.key)}
							<div class="card" role="listitem" draggable="true" ondragstart={() => (dragged = t)} ondragend={() => (dragged = undefined)}>
								{@render row(t)}
								<select class="move" aria-label="Move {t.text}" value={column.status} onchange={(e) => mark(t, e.currentTarget.value)}>{#each COLUMNS as c (c.status)}<option value={c.status}>{c.title}</option>{/each}</select>
							</div>
						{/each}
					</section>
				{/each}
			</div>
		{:else}
			<div class="list">
				{#each groups as [name, tasks] (name)}
					<h3>{name} <small>{tasks.length}</small></h3>
					{#each tasks.slice(0, LIMIT) as t (t.key)}{@render row(t)}{/each}
					{#if tasks.length > LIMIT}<p>And {tasks.length - LIMIT} more. Search to find them.</p>{/if}
				{:else}
					<p>{index.ready ? 'Nothing to do.' : 'Reading the notes…'}</p>
				{/each}
			</div>
		{/if}
	</div>
{/if}

<style>
	.tasks {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.bar {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	form {
		flex: 2;
		min-width: 180px;
	}
	form input {
		width: 100%;
	}
	input:not([type='checkbox']),
	select {
		box-sizing: border-box;
		height: 28px;
		padding: 0 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	input[type='checkbox'] {
		accent-color: var(--cc-accent);
	}
	label,
	.kinds {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.kinds button {
		height: 28px;
		padding: 0 10px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		cursor: pointer;
	}
	.kinds button[aria-checked='true'] {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.list {
		flex: 1;
		padding: 0 var(--cc-space-3) var(--cc-space-3);
		overflow: auto;
	}
	h3 {
		margin: var(--cc-space-3) 0 var(--cc-space-1);
		font-size: var(--cc-font-size-sm);
	}
	small {
		margin-left: 6px;
		color: var(--cc-fg-subtle);
		font-weight: normal;
	}
	.task {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-height: 30px;
		border-radius: var(--cc-radius-sm);
	}
	.list .task:hover {
		background: var(--cc-bg-hover);
	}
	.text {
		flex: 1;
		min-width: 0;
		padding: 4px 0;
		border: none;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.finished .text {
		color: var(--cc-fg-subtle);
		text-decoration: line-through;
	}
	.priority {
		color: #e5a13a;
		font-weight: bold;
	}
	.priority.p1 {
		color: #e5484d;
	}
	.priority.p3,
	.priority.p4 {
		color: var(--cc-fg-subtle);
	}
	.task input[type='date'] {
		border-color: transparent;
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.task input.none:not(:focus) {
		opacity: 0;
	}
	.task:hover input.none,
	.task input.none:focus {
		opacity: 1;
	}
	.task input.late {
		color: #e5484d;
	}
	.board {
		display: grid;
		flex: 1;
		grid-template-columns: repeat(3, minmax(220px, 1fr));
		gap: var(--cc-space-3);
		min-height: 0;
		padding: var(--cc-space-3);
		overflow-x: auto;
	}
	section {
		padding: 0 var(--cc-space-2) var(--cc-space-2);
		overflow: auto;
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-panel);
	}
	section.target {
		box-shadow: inset 0 0 0 2px var(--cc-accent);
	}
	.card {
		margin-bottom: var(--cc-space-2);
		padding: var(--cc-space-1) var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		cursor: grab;
	}
	.card .task {
		flex-wrap: wrap;
	}
	.card .text {
		flex: 1 1 130px;
	}
	.move {
		height: 22px;
		border-color: transparent;
		background: transparent;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	p {
		color: var(--cc-fg-subtle);
	}
</style>
