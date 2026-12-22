<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { today } from '#lib/core/dates/dates.ts';
	import { resolveLink } from '#lib/modules/markdown/vault.ts';
	import { openLocation } from '#lib/modules/text-files/code/commands.ts';
	import { keepScroll } from '#lib/shell/keep-scroll.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import Check from '@lucide/svelte/icons/check';
	import Plus from '@lucide/svelte/icons/plus';
	import Settings from '@lucide/svelte/icons/settings-2';
	import X from '@lucide/svelte/icons/x';
	import { DropdownMenu } from 'bits-ui';
	import { tick, untrack } from 'svelte';
	import { columnOf, defaultColumns, freeStatus, KNOWN, sameStatus, type Column } from './columns';
	import ColumnMenu from './ColumnMenu.svelte';
	import { CardDrag } from './drag.svelte.ts';
	import { dueGroup, setTag } from './task-line';
	import TaskChips from './TaskChips.svelte';
	import TaskDetails from './TaskDetails.svelte';
	import TaskText from './TaskText.svelte';
	import { taskList, wanted, type Task } from './tasks.svelte.ts';

	let {}: EditorProps = $props();
	const app = getApp();
	const list = taskList(app);
	const index = list.index;
	$effect(() => index.use());

	type Grouping = 'status' | 'due' | 'priority' | 'file' | 'tag';
	type Sorting = 'due' | 'priority' | 'new' | 'note';
	interface View {
		board: boolean;
		group: Grouping;
		sort: Sorting;
		done: boolean;
	}
	const saved = JSON.parse(localStorage.getItem('creacore.tasks.view') ?? '{}') as Partial<View>;
	const view = $state<View>({ board: true, group: 'status', sort: 'due', done: false, ...saved });
	$effect(() => localStorage.setItem('creacore.tasks.view', JSON.stringify(view)));
	let search = $state('');

	// The day goes on while the board stays open.
	let now = $state(today());
	$effect(() => {
		const timer = setInterval(() => (now = today()), 60_000);
		return () => clearInterval(timer);
	});

	// ---- what is shown -------------------------------------------------------------

	const cards = $derived(app.settings.get('tasks.subtasks') ? list.all : list.all.filter((t) => t.parent === undefined || t.due || t.number));
	const shown = $derived.by(() => {
		const words = search.toLowerCase().split(/\s+/).filter(Boolean);
		if (!words.length) return cards;
		return cards.filter((t) => words.every((w) => (/^#\d+$/.test(w) ? String(t.number ?? '').startsWith(w.slice(1)) : w.startsWith('#') ? t.tags.some((tag) => tag.startsWith(w.slice(1))) : `${t.text} ${t.body} ${t.file}`.toLowerCase().includes(w))));
	});
	const byDue = (a: Task, b: Task) => (a.due ?? '9').localeCompare(b.due ?? '9') || (a.priority ?? 2.5) - (b.priority ?? 2.5);
	const ORDERS: Record<Sorting, ((a: Task, b: Task) => number) | undefined> = {
		due: byDue,
		priority: (a, b) => (a.priority ?? 2.5) - (b.priority ?? 2.5) || byDue(a, b),
		new: (a, b) => (b.number ?? 0) - (a.number ?? 0),
		note: undefined
	};
	const sorted = $derived(ORDERS[view.sort] ? [...shown].sort(ORDERS[view.sort]) : shown);

	/** Cards by column; a status without one goes to the first column, or to the last finished one. */
	const lanes = $derived.by(() => {
		const out = new Map(list.columns.map((c) => [c.status, [] as Task[]]));
		const start = (list.columns.find((c) => !c.done) ?? list.columns[0]!).status;
		const end = (list.columns.findLast((c) => c.done) ?? list.columns.at(-1)!).status;
		for (const t of sorted) (out.get(t.status.replace('X', 'x')) ?? out.get(list.done(t) ? end : start)!).push(t);
		return out;
	});
	const groups = $derived.by((): (readonly [name: string, tasks: Task[], color?: string])[] => {
		const open = view.done ? sorted : sorted.filter((t) => !list.done(t));
		if (view.group === 'status') {
			const by = Map.groupBy(open, (t) => columnOf(t.status, list.columns).name);
			const names = [...list.columns, ...KNOWN].map((c) => c.name);
			const at = (name: string) => names.indexOf(name) + 1 || 99;
			return [...by].sort(([a], [b]) => at(a) - at(b)).map(([name, tasks]) => [name, tasks, columnOf(tasks[0]!.status, list.columns).color] as const);
		}
		if (view.group === 'file') return [...Map.groupBy(open, (t) => t.file)].sort(([a], [b]) => a.localeCompare(b));
		if (view.group === 'priority') {
			const by = Map.groupBy(open, (t) => t.priority ?? 0);
			return ([1, 2, 0, 3, 4] as const).flatMap((p) => (by.has(p) ? [[['No priority', 'High', 'Medium', 'Low', 'Lowest'][p]!, by.get(p)!] as const] : []));
		}
		if (view.group === 'tag') {
			const by = new Map<string, Task[]>();
			for (const t of open) for (const tag of t.tags.length ? t.tags : ['']) by.set(tag, [...(by.get(tag) ?? []), t]);
			return [...by].sort(([a], [b]) => (a ? (b ? a.localeCompare(b) : -1) : 1)).map(([tag, tasks]) => [tag ? `#${tag}` : 'No tag', tasks] as const);
		}
		const by = Map.groupBy(open, (t) => dueGroup(t.due, now));
		return (['Late', 'Today', 'This week', 'Later', 'No date'] as const).flatMap((name) => (by.has(name) ? [[name, by.get(name)!] as const] : []));
	});
	/** Without its tags: those have their own place. */
	const words = (t: Task) => t.tags.reduce((text, tag) => setTag(text, tag, false), t.text) || t.text;
	/** The words of a description; steps and links show as signs below. */
	const excerpt = (body: string) =>
		body
			.split('\n')
			.filter((l) => l.trim() && !/^\s*(?:[-*+]|\d+[.)])\s+\[.\]\s|^\s*(?:[-*+]\s+)?\[\[[^\]]*\]\]\s*$/.test(l))
			.slice(0, 4)
			.join('\n')
			.replace(/^\s*(?:#{1,6}|>|[-*+])\s+|\*\*|[*`]|\[\[|\]\]/gm, '')
			.trim();
	const STEP = 60;
	const more = $state<Record<string, number>>({});
	const limit = (key: string) => more[key] ?? STEP;

	// ---- the open task -------------------------------------------------------------

	/** Lines move when a note changes, so a task is known by its number or its text as well. */
	let chosen = $state.raw<{ file: string; line: number; number?: number; text?: string }>();
	const selected = $derived.by(() => {
		if (!chosen) return undefined;
		const { file, line, number, text } = chosen;
		const inFile = list.all.filter((t) => t.file === file);
		return (number ? inFile.find((t) => t.number === number) : undefined) ?? inFile.find((t) => t.line === line && (!text || t.text === text)) ?? inFile.find((t) => t.text === text) ?? inFile.find((t) => t.line === line);
	});
	$effect(() => {
		if (selected && (chosen?.line !== selected.line || chosen.number !== selected.number || chosen.text !== selected.text)) follow(selected);
	});
	const follow = (t: Task) => (chosen = { file: t.file, line: t.line, number: t.number, text: t.text });
	/** Goes up when a person opens another task, not when the open one moves or gets a number. */
	let opened = $state(0);
	function choose(t: Task) {
		if (selected?.key !== t.key) opened++;
		follow(t);
	}
	$effect(() => {
		if (!index.ready) return;
		if (wanted.at) ((chosen = wanted.at), untrack(() => opened++));
		const numbered = wanted.number && list.numbers.get(wanted.number);
		if (numbered) untrack(() => choose(numbered));
		wanted.at = wanted.number = undefined;
	});

	async function openLink(t: Task, href: string) {
		const number = /^#task-(\d+)$/.exec(href);
		if (number) {
			const other = list.numbers.get(Number(number[1]));
			if (other) choose(other);
		} else if (/^(https?|mailto):/i.test(href)) await openExternalUrl(href);
		else if (href && !href.startsWith('#')) {
			const path = await resolveLink(app, index.path(t.file), href);
			if (path) await app.run('file.openPath', path);
			else app.notifications.warn(`"${href}" was not found`, 'The note or file does not exist in this folder.');
		}
	}
	const openNote = (t: Task) => void openLocation(app, { path: index.path(t.file), range: [t.line, 0, t.line, 0] });

	async function pickLinks(t: Task) {
		const open = app.documents.all().flatMap((d) => (d.resource ? [app.project.relative(d.resource).replace(/\\/g, '/')] : []));
		const files = index.files.filter((f) => f !== t.file);
		const first = files.filter((f) => open.includes(f));
		const picked = await app.quickInput.show({
			placeholder: 'Link this task to a file or note',
			matchOnDescription: true,
			items: [...first, ...files.filter((f) => !open.includes(f))].map((f) => ({ id: f, label: f.split('/').pop()!, description: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : undefined, fileIcon: f }))
		});
		if (picked) await list.link(t, [picked.id]);
	}

	/** Files dragged from the explorer onto a task. */
	const PATHS = 'application/x-creacore-paths';
	let dropOn = $state<string>();
	function dragover(e: DragEvent, t: Task) {
		if (!e.dataTransfer?.types.includes(PATHS)) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = 'link';
		dropOn = t.key;
	}
	function drop(e: DragEvent, t: Task) {
		dropOn = undefined;
		const raw = e.dataTransfer?.getData(PATHS);
		if (!raw) return;
		e.preventDefault();
		const files = (JSON.parse(raw) as string[]).map((p) => app.project.relative(p).replace(/\\/g, '/')).filter((f) => index.files.includes(f));
		if (files.length) void list.link(t, files);
	}

	// ---- new tasks -----------------------------------------------------------------

	let text = $state('');
	/** The column with an open field for a new task. */
	let adding = $state<string>();
	let addText = $state('');
	async function add(input: string, status?: string, open = false) {
		const at = await list.add(input, status ?? list.columns.find((c) => !c.done)?.status);
		if (at && open) ((chosen = at), opened++);
	}
	const focus = (node: HTMLElement) => node.focus();

	// ---- the board -----------------------------------------------------------------

	let board = $state<HTMLDivElement>();
	const drag = new CardDrag<Task>(
		() => board,
		(t, status) => {
			if (!lanes.get(status)?.includes(t) || !sameStatus(t.status, status)) void list.move(t, status);
		}
	);
	function cardKeys(e: KeyboardEvent, t: Task, column: Column) {
		if (e.target !== e.currentTarget) return;
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			choose(t);
		} else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
			e.preventDefault();
			e.stopPropagation();
			const next = list.columns[list.columns.indexOf(column) + (e.key === 'ArrowLeft' ? -1 : 1)];
			if (next) void list.move(t, next.status).then(tick).then(() => board?.querySelector<HTMLElement>(`[data-key="${CSS.escape(t.key)}"]`)?.focus());
		}
	}

	const setColumns = (columns: Column[]) => app.settings.set('tasks.columns', columns);
	const changeColumn = (column: Column, changes: Partial<Column>) => setColumns(list.columns.map((c) => (c === column ? { ...c, ...changes } : c)));
	function moveColumn(column: Column, by: -1 | 1) {
		const next = list.columns.filter((c) => c !== column);
		next.splice(list.columns.indexOf(column) + by, 0, column);
		setColumns(next);
	}
	let renaming = $state<string>();
	const spare = $derived(KNOWN.filter((k) => !list.columns.some((c) => sameStatus(c.status, k.status))));
	async function ownColumn() {
		const name = (await app.dialogs.prompt({ title: 'New column', placeholder: 'Name, such as Testing', okLabel: 'Add' }))?.trim();
		if (name) putColumn({ status: freeStatus(name, list.columns), name, color: '#2bb3a3' });
	}
	/** A new column stands before the finished ones. */
	function putColumn({ status, name, color, done }: Column) {
		const columns = [...list.columns];
		const at = columns.findIndex((c) => c.done);
		columns.splice(done || at < 0 ? columns.length : at, 0, { status, name, color, ...(done ? { done } : {}) });
		setColumns(columns);
	}

	async function numberAll() {
		const count = await list.numberAll();
		app.notifications.info(count ? `${count} ${count === 1 ? 'task has' : 'tasks have'} a number now` : 'All open tasks have a number');
	}
	const GROUPS = [
		{ value: 'status', label: 'By status' },
		{ value: 'due', label: 'By date' },
		{ value: 'priority', label: 'By priority' },
		{ value: 'tag', label: 'By tag' },
		{ value: 'file', label: 'By note' }
	] as const;
	const SORTS = [
		{ value: 'due', label: 'Date first' },
		{ value: 'priority', label: 'Priority first' },
		{ value: 'new', label: 'Newest first' },
		{ value: 'note', label: 'As in the notes' }
	] as const;
	const statuses = $derived(list.columns.map((c) => ({ value: c.status, label: c.name, color: c.color })));
</script>

{#snippet chips(t: Task, note: boolean)}
	<TaskChips task={t} {now} done={list.done(t)} {note} onplan={(d) => list.plan(t, d)} ontag={(tag) => (search = search === `#${tag}` ? '' : `#${tag}`)} onfile={(f) => openLink(t, f)} />
{/snippet}
{#snippet signs(t: Task)}
	{#if t.number}<span class="number">#{t.number}</span>{/if}
	{#if t.priority}<span class="priority p{t.priority}" title="{['', 'High', 'Medium', 'Low', 'Lowest'][t.priority]} priority">{['', '!!', '!', '↓', '⇊'][t.priority]}</span>{/if}
{/snippet}
{#snippet box(t: Task)}
	<input type="checkbox" data-no-drag checked={list.done(t)} aria-label="Done: {t.text}" onclick={(e) => e.stopPropagation()} onchange={(e) => list.tick(t, e.currentTarget.checked)} />
{/snippet}

{#if !app.project.root}
	<EmptyState title="No folder open">Open a folder with notes to see their tasks.</EmptyState>
{:else}
	<div class="tasks">
		<div class="bar">
			<form
				onsubmit={(e) => {
					e.preventDefault();
					const words = text;
					text = '';
					void add(words, undefined, true);
				}}
			>
				<input placeholder="New task" aria-label="New task" title="Added to {app.settings.get('tasks.inbox')}. #tags are welcome." bind:value={text} />
			</form>
			<input type="search" placeholder="Search, #tag or #12" aria-label="Search tasks" bind:value={search} />
			<div class="kinds" role="radiogroup" aria-label="View">
				<button type="button" role="radio" aria-checked={view.board} onclick={() => (view.board = true)}>Board</button>
				<button type="button" role="radio" aria-checked={!view.board} onclick={() => (view.board = false)}>List</button>
			</div>
			{#if !view.board}<Select label="Group by" bind:value={view.group} options={GROUPS} />{/if}
			<Select label="Order" bind:value={view.sort} options={SORTS} />
			{#if !view.board}<label><input type="checkbox" bind:checked={view.done} /> Finished too</label>{/if}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger class="cc-column-menu" title="Options" aria-label="Options"><Settings size={14} /></DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Content class="cc-menu-content" align="end" sideOffset={3}>
						{#each [['tasks.subtasks', 'Steps as Cards of Their Own'], ['tasks.cardText', 'Descriptions on Cards'], ['tasks.numbers', 'Number New and Changed Tasks'], ['tasks.doneDate', 'Write the Day a Task Is Done']] as const as [key, name] (key)}
							<DropdownMenu.CheckboxItem class="cc-menu-item" closeOnSelect={false} checked={app.settings.get(key)} onCheckedChange={(on) => app.settings.set(key, on)}>
								{#snippet children({ checked })}<span class="cc-menu-check">{#if checked}<Check size={13} />{/if}</span><span class="cc-menu-label">{name}</span>{/snippet}
							</DropdownMenu.CheckboxItem>
						{/each}
						<DropdownMenu.Separator class="cc-menu-separator" />
						<DropdownMenu.Item class="cc-menu-item" onSelect={numberAll}><span class="cc-menu-check"></span><span class="cc-menu-label">Number All Open Tasks</span></DropdownMenu.Item>
						<DropdownMenu.Item class="cc-menu-item" onSelect={() => setColumns(defaultColumns())}><span class="cc-menu-check"></span><span class="cc-menu-label">Reset the Columns</span></DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Portal>
			</DropdownMenu.Root>
		</div>
		<div class="main">
			{#if view.board}
				<div class="board" class:dragging={!!drag.item} bind:this={board} {@attach keepScroll}>
					{#each list.columns as column, i (column.status)}
						{@const tasks = lanes.get(column.status) ?? []}
						{#if column.folded}
							<button type="button" class="column folded" class:target={drag.over === column.status} data-column={column.status} style:--color={column.color} title="Unfold {column.name}" onclick={() => changeColumn(column, { folded: false })}>
								<span class="dot"></span><small>{tasks.length}</small><b>{column.name}</b>
							</button>
						{:else}
							<section class="column" class:target={drag.over === column.status} data-column={column.status} style:--color={column.color} aria-label={column.name}>
								<header>
									<span class="dot"></span>
									{#if renaming === column.status}
										<input
											class="rename"
											value={column.name}
											aria-label="Name of the column"
											{@attach focus}
											onblur={(e) => {
												const name = e.currentTarget.value.trim();
												renaming = undefined;
												if (name && name !== column.name) changeColumn(column, { name });
											}}
											onkeydown={(e) => {
												if (e.key === 'Escape') e.currentTarget.value = column.name;
												if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
											}}
										/>
									{:else}
										<!-- svelte-ignore a11y_no_static_element_interactions -->
										<b ondblclick={() => (renaming = column.status)}>{column.name}</b>
									{/if}
									<small>{tasks.length}</small>
									<IconButton icon={Plus} size={14} label="New task in {column.name}" onclick={() => ((adding = column.status), (addText = ''))} />
									<ColumnMenu
										{column}
										first={i === 0}
										last={i === list.columns.length - 1}
										only={list.columns.length === 1}
										onchange={(c) => changeColumn(column, c)}
										onmove={(by) => moveColumn(column, by)}
										onrename={() => setTimeout(() => (renaming = column.status))}
										onremove={() => setColumns(list.columns.filter((c) => c !== column))}
									/>
								</header>
								<div class="cards" role="list" {@attach keepScroll}>
									{#if adding === column.status}
										<form
											class="new"
											onsubmit={(e) => {
												e.preventDefault();
												const words = addText;
												addText = '';
												void add(words, column.status);
											}}
										>
											<textarea
												rows="2"
												placeholder="New task. Shift+Enter for a description."
												aria-label="New task in {column.name}"
												bind:value={addText}
												{@attach focus}
												onkeydown={(e) => {
													if (e.key === 'Enter' && !e.shiftKey) {
														e.preventDefault();
														e.currentTarget.form?.requestSubmit();
													} else if (e.key === 'Escape') adding = undefined;
												}}
											></textarea>
											<div><button type="submit" class="ok" disabled={!addText.trim()}>Add</button><IconButton icon={X} size={14} label="Close" onclick={() => (adding = undefined)} /></div>
										</form>
									{/if}
									{#each tasks.slice(0, limit(column.status)) as t (t.key)}
										<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
										<div
											class="card"
											class:finished={list.done(t)}
											class:lifted={drag.item?.key === t.key}
											class:chosen={selected?.key === t.key}
											class:drop={dropOn === t.key}
											role="listitem"
											tabindex="0"
											data-key={t.key}
											onpointerdown={(e) => drag.start(e, t)}
											onclick={() => !drag.moved && choose(t)}
											onkeydown={(e) => cardKeys(e, t, column)}
											ondragover={(e) => dragover(e, t)}
											ondragleave={() => (dropOn = undefined)}
											ondrop={(e) => drop(e, t)}
										>
											<div class="top">{@render box(t)}<p><TaskText text={words(t)} numbers={list.numbers} onlink={(h) => openLink(t, h)} /></p>{@render signs(t)}</div>
											{#if app.settings.get('tasks.cardText')}{@const about = excerpt(t.body)}{#if about}<div class="excerpt">{about}</div>{/if}{/if}
											<div class="chips">
												{#if !sameStatus(t.status, column.status)}<span class="other">{columnOf(t.status, list.columns).name}</span>{/if}
												{@render chips(t, t.file !== app.settings.get('tasks.inbox'))}
											</div>
										</div>
									{/each}
									{#if tasks.length > limit(column.status)}<button type="button" class="more" onclick={() => (more[column.status] = limit(column.status) + STEP * 2)}>Show more of {tasks.length - limit(column.status)}</button>{/if}
									{#if !tasks.length && adding !== column.status}<p class="nothing">{index.ready ? (search ? 'Nothing found' : 'Nothing here') : 'Reading the notes…'}</p>{/if}
								</div>
							</section>
						{/if}
					{/each}
					<DropdownMenu.Root>
						<DropdownMenu.Trigger class="cc-column-menu cc-column-add" title="Add a column" aria-label="Add a column"><Plus size={15} /></DropdownMenu.Trigger>
						<DropdownMenu.Portal>
							<DropdownMenu.Content class="cc-menu-content" align="start" sideOffset={2}>
								{#each spare as c (c.status)}<DropdownMenu.Item class="cc-menu-item" onSelect={() => putColumn(c)}><span class="cc-menu-check"><span class="cc-select-dot" style:background={c.color}></span></span><span class="cc-menu-label">{c.name}</span></DropdownMenu.Item>{/each}
								{#if spare.length}<DropdownMenu.Separator class="cc-menu-separator" />{/if}
								<DropdownMenu.Item class="cc-menu-item" onSelect={ownColumn}><span class="cc-menu-check"></span><span class="cc-menu-label">Your Own…</span></DropdownMenu.Item>
							</DropdownMenu.Content>
						</DropdownMenu.Portal>
					</DropdownMenu.Root>
				</div>
			{:else}
				<div class="list" {@attach keepScroll}>
					{#each groups as [name, tasks, color] (name)}
						<h3>{#if color}<span class="dot" style:--color={color}></span>{/if}{name} <small>{tasks.length}</small></h3>
						{#each tasks.slice(0, limit(name)) as t (t.key)}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div class="row" class:finished={list.done(t)} class:chosen={selected?.key === t.key} class:drop={dropOn === t.key} ondragover={(e) => dragover(e, t)} ondragleave={() => (dropOn = undefined)} ondrop={(e) => drop(e, t)}>
								{@render box(t)}
								<div class="cell">
									<!-- svelte-ignore a11y_click_events_have_key_events -->
									<span class="text" role="button" tabindex="0" onclick={() => choose(t)} onkeydown={(e) => e.key === 'Enter' && choose(t)}><TaskText text={words(t)} numbers={list.numbers} onlink={(h) => openLink(t, h)} /></span>
									{@render signs(t)}
									<div class="chips">{@render chips(t, view.group !== 'file')}</div>
								</div>
								{#if view.group !== 'status'}<Select label="Status of {t.text}" class="cc-task-status" value={t.status.replace('X', 'x')} options={statuses.some((s) => sameStatus(s.value, t.status)) ? statuses : [...statuses, { value: t.status, label: columnOf(t.status, list.columns).name, color: columnOf(t.status, list.columns).color }]} onchange={(s) => list.move(t, s)} />{/if}
							</div>
						{/each}
						{#if tasks.length > limit(name)}<button type="button" class="more" onclick={() => (more[name] = limit(name) + STEP * 4)}>Show more of {tasks.length - limit(name)}</button>{/if}
					{:else}
						<p class="nothing">{!index.ready ? 'Reading the notes…' : cards.length ? 'Nothing to do.' : 'No tasks yet. Add one above, or write "- [ ] something" in a note.'}</p>
					{/each}
				</div>
			{/if}
			{#if selected}
				{#key opened}
					{@const t = selected}
					<TaskDetails task={t} {list} onclose={() => (chosen = undefined)} onlink={(h) => openLink(t, h)} onfile={(f) => openLink(t, f)} onnote={() => openNote(t)} onaddlink={() => pickLinks(t)} />
				{/key}
			{/if}
		</div>
	</div>
{/if}

<style>
	.tasks {
		display: flex;
		flex-direction: column;
		height: 100%;
		container-type: inline-size;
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
	.bar form {
		flex: 2;
		min-width: 180px;
	}
	.bar form input {
		width: 100%;
	}
	input:not([type='checkbox']),
	textarea {
		box-sizing: border-box;
		height: 26px;
		padding: 0 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	input[type='checkbox'] {
		flex: none;
		margin: 2px 0 0;
		accent-color: var(--cc-accent);
	}
	label {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.kinds {
		display: flex;
		gap: 2px;
	}
	.kinds button {
		height: 26px;
		padding: 0 10px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		cursor: pointer;
	}
	.kinds button[aria-checked='true'] {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.main {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
	}
	small {
		color: var(--cc-fg-subtle);
		font-weight: normal;
	}
	.dot {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--color);
	}
	.board {
		display: flex;
		flex: 1;
		gap: var(--cc-space-3);
		min-width: 0;
		padding: var(--cc-space-3);
		overflow-x: auto;
	}
	.board.dragging {
		user-select: none;
	}
	.column {
		display: flex;
		flex: 1 0 230px;
		flex-direction: column;
		max-width: 420px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-top: 3px solid var(--color);
		border-radius: var(--cc-radius-md);
		background: color-mix(in srgb, var(--color) 5%, var(--cc-bg-panel));
	}
	.column.target {
		border-color: var(--color);
		background: color-mix(in srgb, var(--color) 16%, var(--cc-bg-panel));
	}
	.column.folded {
		flex: 0 0 36px;
		align-items: center;
		gap: 8px;
		padding: 10px 0;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.folded b {
		writing-mode: vertical-rl;
	}
	.column > header {
		display: flex;
		flex: none;
		align-items: center;
		gap: 6px;
		padding: 6px 6px 6px 10px;
	}
	header b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	header small {
		flex: 1;
	}
	header .rename {
		width: 100%;
		min-width: 0;
		height: 22px;
	}
	.cards {
		flex: 1;
		min-height: 60px;
		padding: 2px 8px 8px;
		overflow-y: auto;
	}
	.card {
		margin-bottom: 7px;
		padding: 8px 9px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		cursor: grab;
		content-visibility: auto;
		contain-intrinsic-size: auto 58px;
		-webkit-touch-callout: none;
	}
	.card:hover {
		border-color: var(--cc-border-strong);
	}
	.card.chosen,
	.row.chosen {
		border-color: var(--cc-accent);
		box-shadow: inset 0 0 0 1px var(--cc-accent);
	}
	.card.drop,
	.row.drop {
		outline: 2px dashed var(--cc-accent);
	}
	.card.lifted {
		opacity: 0.35;
	}
	.top {
		display: flex;
		align-items: flex-start;
		gap: 7px;
	}
	.top p {
		flex: 1;
		min-width: 0;
		margin: 0;
		overflow-wrap: anywhere;
	}
	.finished .top p,
	.finished .text {
		color: var(--cc-fg-subtle);
		text-decoration: line-through;
	}
	.number {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	.priority {
		color: var(--cc-warning);
		font-weight: bold;
	}
	.priority.p1 {
		color: var(--cc-danger);
	}
	.priority.p3,
	.priority.p4 {
		color: var(--cc-fg-subtle);
	}
	.excerpt {
		display: -webkit-box;
		margin: 5px 0 0 20px;
		overflow: hidden;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		white-space: pre-line;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 6px;
		min-width: 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.card .chips {
		margin: 6px 0 0 20px;
	}
	.other {
		padding: 1px 6px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: 9px;
	}
	/* A date can be set from the card, but an empty one keeps quiet. */
	.chips :global(.due.none) {
		order: 1;
	}
	.card :global(.due.none),
	.row :global(.due.none) {
		opacity: 0;
	}
	.card:hover :global(.due.none),
	.card:focus-within :global(.due.none),
	.row:hover :global(.due.none),
	.row:focus-within :global(.due.none) {
		opacity: 1;
	}
	.new {
		margin-bottom: 7px;
	}
	.new textarea {
		width: 100%;
		height: auto;
		padding: 6px 8px;
		field-sizing: content;
		resize: none;
	}
	.new div {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-top: 3px;
	}
	.ok {
		height: 24px;
		padding: 0 12px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}
	.ok:disabled {
		opacity: 0.5;
	}
	.more {
		width: 100%;
		padding: 6px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.more:hover {
		background: var(--cc-bg-hover);
	}
	.nothing {
		margin: 10px 4px;
		color: var(--cc-fg-subtle);
	}
	.board :global(.cc-column-add) {
		width: 32px;
		height: 32px;
	}
	.list {
		flex: 1;
		min-width: 0;
		padding: 0 var(--cc-space-3) var(--cc-space-3);
		overflow: auto;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: var(--cc-space-4) 0 var(--cc-space-1);
		font-size: var(--cc-font-size-sm);
	}
	.row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 5px 6px;
		border-bottom: var(--cc-border-width) solid color-mix(in srgb, var(--cc-border) 55%, transparent);
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.cell {
		display: flex;
		flex: 1;
		flex-wrap: wrap;
		align-items: center;
		gap: 3px 8px;
		min-width: 0;
	}
	.text {
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.row :global(.cc-task-status) {
		height: 22px;
		border-color: transparent;
		background: transparent;
		font-size: var(--cc-font-size-xs);
	}
	/* Narrow: the task lies over the board. */
	@container (max-width: 760px) {
		.main > :global(aside) {
			position: absolute;
			inset: 0;
			z-index: 5;
			width: 100%;
			border-left: none;
		}
		.column {
			flex-basis: min(82cqw, 300px);
		}
	}
</style>
