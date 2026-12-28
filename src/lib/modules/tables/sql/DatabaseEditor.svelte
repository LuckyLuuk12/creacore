<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import Database from '@lucide/svelte/icons/database';
	import Download from '@lucide/svelte/icons/download';
	import Eye from '@lucide/svelte/icons/eye';
	import FileInput from '@lucide/svelte/icons/file-input';
	import Play from '@lucide/svelte/icons/play';
	import Plus from '@lucide/svelte/icons/plus';
	import Redo from '@lucide/svelte/icons/redo-2';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Square from '@lucide/svelte/icons/square';
	import Table from '@lucide/svelte/icons/table-2';
	import Undo from '@lucide/svelte/icons/undo-2';

	import { getApp } from '#lib/app/app-context.ts';
	import { pickOpenPath, readTextFileAt } from '#lib/app/native.ts';
	import { freePath, writeText } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import { basename, dirname } from '#lib/core/paths/paths.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { parseTable, writeTable } from '../csv';
	import { Stopped, type DatabaseModel } from './database-model.svelte';
	import DataGrid from './DataGrid.svelte';
	import { affinity, QUERY_ROWS, quote, valueOf, type QueryResult, type Value, type View } from './engine';
	import SqlBox from './SqlBox.svelte';

	/** An SQLite database: its tables as grids to edit, and a box for SQL. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as DatabaseModel);
	$effect(() => void model.load());

	let chosen = $state<string>();
	let mode = $state<'rows' | 'columns' | 'sql'>('rows');
	let filter = $state('');
	let applied = $state('');
	let sort = $state.raw<View['sort']>();
	let total = $state(0);
	let sql = $state('');
	let result = $state.raw<QueryResult>();
	let problem = $state<string>();
	let running = $state(false);
	/** The row being added: text by column; a column without one gets its default. */
	let adding = $state<Record<string, string>>();
	let slow = $state(false);

	const table = $derived(model.tables.find((t) => t.name === chosen) ?? model.tables[0]);
	const locked = $derived(!!model.readOnly);
	const editable = $derived(!locked && !!table?.key.length);
	const view = $derived<View | undefined>(table && { table: table.name, filter: applied, sort: table.columns.some((c) => c.name === sort?.column) ? sort : undefined });

	$effect(() => {
		const next = filter;
		const timer = setTimeout(() => (applied = next), 250);
		return () => clearTimeout(timer);
	});
	$effect(() => {
		slow = false;
		if (!model.working) return;
		const timer = setTimeout(() => (slow = true), 700);
		return () => clearTimeout(timer);
	});

	const source = $derived.by(() => {
		void model.revision;
		const v = view;
		return { load: (offset: number, limit: number) => (v ? model.call('rows', v, offset, limit) : Promise.resolve({ cells: [], keys: [] })) };
	});
	$effect(() => {
		void model.revision;
		const v = view;
		if (!v) return void (total = 0);
		let current = true;
		model.call('count', v).then(
			(n) => current && (total = n),
			(error) => current && ((total = 0), failed('Could not read this table')(error))
		);
		return () => (current = false);
	});

	const failed = (title: string) => (error: unknown) => void (error instanceof Stopped || app.reportError(error, title));

	function choose(name: string) {
		if (name !== table?.name) {
			filter = applied = '';
			sort = undefined;
			adding = undefined;
		}
		chosen = name;
		if (mode === 'sql') mode = 'rows';
	}

	async function edit(cells: { key: Value[]; column: string; text: string | null; before: 'null' | 'integer' | 'real' | 'text' | 'blob' }[]) {
		const columns = new Map(table!.columns.map((c) => [c.name, c]));
		await model.change(
			'setCells',
			cells.length > 1 ? 'Edit Cells' : 'Edit Cell',
			table!.name,
			cells.map(({ key, column, text, before }) => {
				const c = columns.get(column)!;
				// An emptied number is no number; an emptied text that has to be there is an empty one.
				const kind = affinity(c.type);
				const value = text === null || (text === '' && kind !== 'text' && kind !== 'blob') ? (c.notNull && kind === 'text' ? '' : null) : valueOf(text, c, before);
				return { key: [...key], column, value };
			})
		);
	}

	async function add() {
		const values: Record<string, Value> = {};
		for (const [name, text] of Object.entries(adding!)) if (text !== '') values[name] = text;
		try {
			await model.change('insertRow', table!.name, values);
			adding = {};
		} catch (error) {
			failed('Not added')(error);
		}
	}

	async function run(text = sql) {
		if (running) return;
		running = true;
		problem = undefined;
		try {
			result = locked ? await reading(text) : await model.change('query', text);
		} catch (error) {
			result = undefined;
			problem = error instanceof Error ? error.message : String(error);
		} finally {
			running = false;
		}
	}
	/** Only shown, so nothing may stay changed. */
	async function reading(text: string) {
		const answer = await model.call('query', text);
		if (answer.wrote) await model.change('undo');
		if (answer.wrote) throw new Error('This database is only shown, so it was not changed.');
		return answer;
	}
	const resultSource = $derived.by(() => {
		const r = result;
		return { load: async (offset: number, limit: number) => ({ cells: r?.cells.slice(offset, offset + limit) ?? [], keys: [] }) };
	});

	const undo = () => void (locked || model.change('undo').catch(failed('Could not undo')));
	const redo = () => void (locked || model.change('redo').catch(failed('Could not redo')));

	async function exportCsv() {
		const rows = mode === 'sql' ? [result!.columns, ...result!.cells.map((r) => r.map((c) => (c.type === 'null' ? '' : c.text)))] : await model.call('texts', view!);
		const text = writeTable({ rows: rows.map((cells) => ({ cells })), format: { delimiter: ',', eol: '\n', finalBreak: true, bom: false } });
		const folder = dirname(model.path());
		const name = (mode === 'sql' ? 'query' : table!.name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
		const path = await freePath(folder, `${name}.csv`);
		await writeText(path, text);
		app.project.notifyChanged([folder]);
		await app.run('file.openPath', path);
	}
	async function importCsv() {
		const path = await pickOpenPath({ title: 'Import a Table', filters: [{ name: 'Tables', extensions: ['csv', 'tsv', 'tab'] }] });
		if (!path) return;
		const { rows } = parseTable(await readTextFileAt(path), { path });
		const base = basename(path).replace(/\.[^.]+$/, '');
		let name = base;
		for (let n = 2; model.tables.some((t) => t.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} ${n}`;
		await model.change(
			'importRows',
			name,
			rows.map((r) => [...r.cells])
		);
		mode = 'rows';
		choose(name);
	}
	const count = (n: number, one: string) => `${n.toLocaleString(locale())} ${one}${n === 1 ? '' : 's'}`;
	const newTable = 'CREATE TABLE "New Table" (\n\tid INTEGER PRIMARY KEY,\n\tname TEXT NOT NULL\n);';
</script>

{#if model.error}
	<EmptyState title="Cannot open this database">{model.error}</EmptyState>
{:else if !model.loaded}
	<EmptyState title="Opening…"></EmptyState>
{:else}
	<div class="database">
		<nav aria-label="Tables">
			{#each model.tables as t (t.name)}
				<button type="button" class:on={mode !== 'sql' && t === table} aria-current={mode !== 'sql' && t === table} title={t.name} onclick={() => choose(t.name)}>
					{#if t.kind === 'view'}<Eye size={14} />{:else}<Table size={14} />{/if}<span>{t.name}</span>
				</button>
			{:else}
				<p>No tables yet.</p>
			{/each}
			{#if !locked}
				<div class="more">
					<button type="button" onclick={() => ((mode = 'sql'), (sql ||= newTable))}><Plus size={14} /><span>New Table</span></button>
					<button type="button" onclick={() => void importCsv().catch(failed('Not imported'))}><FileInput size={14} /><span>Import CSV…</span></button>
				</div>
			{/if}
		</nav>
		<div class="main">
			<div class="toolbar">
				<div class="modes" role="tablist" aria-label="View">
					<button type="button" role="tab" aria-selected={mode === 'rows'} disabled={!table} onclick={() => (mode = 'rows')}>Rows</button>
					<button type="button" role="tab" aria-selected={mode === 'columns'} disabled={!table} onclick={() => (mode = 'columns')}>Columns</button>
					<button type="button" role="tab" aria-selected={mode === 'sql'} onclick={() => (mode = 'sql')}>SQL</button>
				</div>
				<IconButton icon={Undo} size={15} label={model.undoLabel ? `Undo ${model.undoLabel}` : 'Undo'} disabled={!model.undoLabel || locked} onclick={undo} />
				<IconButton icon={Redo} size={15} label={model.redoLabel ? `Redo ${model.redoLabel}` : 'Redo'} disabled={!model.redoLabel || locked} onclick={redo} />
				{#if mode === 'rows' && table}
					{#if editable}<IconButton icon={Plus} size={15} label="Add Row" active={!!adding} onclick={() => (adding = adding ? undefined : {})} />{/if}
				{/if}
				{#if (mode === 'rows' && table) || (mode === 'sql' && result?.columns.length)}
					<IconButton icon={Download} size={15} label="Export as CSV" onclick={() => void exportCsv().catch(failed('Not exported'))} />
				{/if}
				{#if mode === 'rows' && table}<div class="filter"><SearchInput bind:value={filter} placeholder="Filter rows" label="Filter rows" /></div>{/if}
			</div>
			{#if model.readOnly}
				<div class="notice" role="status">{model.readOnly} <Button size="sm" onclick={() => void model.reload()}><RefreshCw size={12} /> Reload</Button></div>
			{/if}
			{#if slow}
				<div class="notice" role="status">Working… <Button size="sm" onclick={() => void model.stop().catch(failed('Could not stop'))}><Square size={12} /> Stop</Button></div>
			{/if}

			{#if mode === 'sql'}
				<div class="sql">
					<SqlBox bind:value={sql} tables={model.tables} onrun={(text) => void run(text)} />
					<div class="row">
						<Button variant="primary" size="sm" disabled={running || !sql.trim()} onclick={() => void run()}><Play size={12} /> Run</Button>
						<span class="hint">Ctrl+Enter runs it, or only what is selected. Undo takes back what it changed.</span>
					</div>
				</div>
				{#if problem}<div class="problem" role="alert">{problem}</div>{/if}
				{#if result}
					{#if result.columns.length}
						<DataGrid columns={result.columns.map((name, i) => ({ name: result!.columns.indexOf(name) === i ? name : `${name} (${i + 1})` }))} total={result.cells.length} source={resultSource} empty="No rows." label="Result" {undo} {redo} />
					{/if}
					<footer>
						{#if result.columns.length}<span>{result.more ? `The first ${count(QUERY_ROWS, 'row')}` : count(result.cells.length, 'row')}</span>{/if}
						{#if result.wrote}<span>{count(result.changed, 'row')} changed</span>{/if}
						<span>{Math.max(1, Math.round(result.milliseconds)).toLocaleString(locale())} ms</span>
					</footer>
				{/if}
			{:else if !table}
				<EmptyState title="An empty database"><Database size={16} /> Make a table with SQL, or import a CSV file.</EmptyState>
			{:else if mode === 'columns'}
				<div class="columns">
					<table>
						<thead><tr><th>Column</th><th>Type</th><th>Notes</th></tr></thead>
						<tbody>
							{#each table.columns as c (c.name)}
								<tr><td>{c.name}</td><td><code>{c.type || 'any'}</code></td><td>{[c.primary && 'primary key', c.notNull && 'must have a value', c.hasDefault && 'has a default', c.generated && 'calculated'].filter(Boolean).join(', ')}</td></tr>
							{/each}
						</tbody>
					</table>
					<pre>{table.sql}</pre>
					{#if !locked}<Button size="sm" onclick={() => ((sql = table.kind === 'view' ? `DROP VIEW ${quote(table.name)};\n${table.sql};` : `ALTER TABLE ${quote(table.name)} ADD COLUMN "New Column" TEXT;`), (mode = 'sql'))}>Change with SQL</Button>{/if}
				</div>
			{:else}
				{#if adding && editable}
					<form
						onsubmit={(e) => {
							e.preventDefault();
							void add();
						}}
					>
						{#each table.columns.filter((c) => !c.generated) as c (c.name)}
							<label><span>{c.name}</span><input value={adding[c.name] ?? ''} oninput={(e) => (adding![c.name] = e.currentTarget.value)} placeholder={c.primary && affinity(c.type) === 'integer' ? 'automatic' : c.hasDefault ? 'default' : c.notNull ? 'needed' : 'NULL'} /></label>
						{/each}
						<div class="row"><Button variant="primary" size="sm" type="submit">Add Row</Button><Button size="sm" onclick={() => (adding = undefined)}>Close</Button></div>
					</form>
				{/if}
				{#key table.name}
					<DataGrid
						columns={table.columns.map((c) => ({ name: c.name, type: c.type, primary: c.primary > 0, locked: c.generated }))}
						{total}
						{source}
						sort={view?.sort}
						onsort={(column) => (sort = sort?.column !== column ? { column, descending: false } : sort.descending ? undefined : { column, descending: true })}
						edit={editable ? edit : undefined}
						whole={table.key.length ? async (key, column) => String(await model.call('value', table.name, [...key], column)) : undefined}
						remove={editable ? async (keys) => void (await model.change('deleteRows', table.name, keys.map((k) => [...k]))) : undefined}
						{undo}
						{redo}
						empty={applied.trim() ? 'No row holds this text.' : 'This table has no rows yet.'}
						label={table.name}
					/>
				{/key}
				<footer>
					<span>{count(total, 'row')}</span>
					{#if total > 1_000_000}<span>Only the first million is shown; filter to see others.</span>{/if}
					{#if table.kind === 'view'}<span>A view: it shows other tables and cannot be changed itself.</span>{/if}
				</footer>
			{/if}
		</div>
	</div>
{/if}

<style>
	.database {
		display: flex;
		height: 100%;
		min-height: 0;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	nav {
		display: flex;
		flex: none;
		flex-direction: column;
		width: 180px;
		padding: var(--cc-space-2);
		border-right: var(--cc-border-width) solid var(--cc-border);
		overflow: auto;
	}
	nav button {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 4px var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	nav button span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	nav button:hover {
		background: var(--cc-bg-hover);
	}
	nav button.on {
		background: var(--cc-bg-active);
		color: var(--cc-fg);
	}
	nav p {
		margin: 0;
		padding: var(--cc-space-2);
		color: var(--cc-fg-subtle);
	}
	.more {
		display: flex;
		flex-direction: column;
		margin-top: var(--cc-space-2);
		padding-top: var(--cc-space-2);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.main {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
	}
	.toolbar {
		display: flex;
		flex: none;
		align-items: center;
		gap: 4px;
		min-height: 34px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.modes {
		display: flex;
		margin-right: var(--cc-space-2);
	}
	.modes button {
		height: 34px;
		padding: 0 var(--cc-space-3);
		border: none;
		border-bottom: 2px solid transparent;
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		cursor: pointer;
	}
	.modes button[aria-selected='true'] {
		border-color: var(--cc-accent);
		color: var(--cc-fg);
	}
	.modes button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.filter {
		width: 200px;
		min-width: 90px;
		margin-left: auto;
	}
	.notice,
	.problem {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--cc-space-3);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-elevated);
	}
	.problem {
		color: var(--cc-danger);
		white-space: pre-wrap;
		user-select: text;
	}
	.sql {
		display: flex;
		flex: none;
		flex-direction: column;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	.hint {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.columns {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--cc-space-4);
		padding: var(--cc-space-4);
		overflow: auto;
		user-select: text;
	}
	th,
	td {
		padding: 4px var(--cc-space-4) 4px 0;
		text-align: left;
	}
	th {
		color: var(--cc-fg-subtle);
		font-weight: var(--cc-font-weight-medium);
	}
	pre {
		max-width: 100%;
		margin: 0;
		padding: var(--cc-space-3);
		overflow: auto;
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		font-family: var(--cc-font-mono);
		white-space: pre-wrap;
	}
	form {
		display: grid;
		flex: none;
		grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
		gap: var(--cc-space-2) var(--cc-space-3);
		align-items: end;
		max-height: 40%;
		padding: var(--cc-space-3);
		overflow: auto;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-elevated);
	}
	form label {
		display: flex;
		flex-direction: column;
		gap: 2px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	form input {
		min-width: 0;
		height: 26px;
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
	}
	footer {
		display: flex;
		flex: none;
		gap: var(--cc-space-4);
		padding: 3px var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	@media (max-width: 640px) {
		.database {
			flex-direction: column;
		}
		nav {
			flex-direction: row;
			width: auto;
			border-right: none;
			border-bottom: var(--cc-border-width) solid var(--cc-border);
		}
		.more {
			flex-direction: row;
			margin: 0;
			padding: 0;
			border: none;
		}
	}
</style>
