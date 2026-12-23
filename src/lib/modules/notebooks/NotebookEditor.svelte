<script lang="ts">
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Copy from '@lucide/svelte/icons/copy';
	import Eraser from '@lucide/svelte/icons/eraser';
	import FileOutput from '@lucide/svelte/icons/file-output';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import NotebookText from '@lucide/svelte/icons/notebook-text';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Play from '@lucide/svelte/icons/play';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Square from '@lucide/svelte/icons/square';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { DropdownMenu } from 'bits-ui';
	import { onMount, tick, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { saveFile } from '#lib/modules/blockbench/files.ts';
	import { canPrint } from '#lib/modules/markdown/page.ts';
	import MarkdownPreview from '#lib/modules/markdown/MarkdownPreview.svelte';
	import { inField, undoKey } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import CellCode from './CellCode.svelte';
	import { canRun, type Python } from './kernel';
	import { toScript, type CellType, type RawCell } from './notebook';
	import { withAttachments } from './export';
	import Outputs from './Outputs.svelte';
	import { suggestions } from './suggest';
	import { scriptName, sessionOf, type Cell } from './session.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const session = untrack(() => sessionOf(app, editor.document));
	const path = $derived(editor.document.resource);

	$effect(() => {
		const { text, loaded } = model;
		if (loaded) untrack(() => session.read(text));
	});

	let selected = $state<number>();
	/** The cell whose text is being typed in. */
	let editing = $state<number>();
	let list = $state<HTMLDivElement>();
	const active = $derived(session.cells.find((c) => c.key === selected) ?? session.cells[0]);
	const at = $derived(active ? session.cells.indexOf(active) : -1);
	const busy = $derived(session.status === 'busy' || session.status === 'starting');

	async function select(cell: Cell | undefined, edit = false) {
		if (!cell) return;
		selected = cell.key;
		editing = edit && !session.locked ? cell.key : undefined;
		await tick();
		const el = list?.querySelector<HTMLElement>(`[data-key="${cell.key}"]`);
		el?.scrollIntoView({ block: 'nearest' });
		if (!editing) el?.focus({ preventScroll: true });
	}
	const add = (type: CellType, index = at + 1) => select(session.add(type, index), true);
	function remove(cell: Cell) {
		const index = session.cells.indexOf(cell);
		session.remove(cell);
		void select(session.cells[Math.min(index, session.cells.length - 1)]);
	}
	function duplicate(cell: Cell) {
		void select(session.add(cell.type, session.cells.indexOf(cell) + 1, cell.source));
	}

	function run(cell: Cell, then: 'stay' | 'next' | 'new') {
		if (cell.type === 'code') {
			if (canRun && session.runnable) void session.run([cell]);
			else explain();
		}
		const index = session.cells.indexOf(cell);
		if (then === 'new' || (then === 'next' && index === session.cells.length - 1)) void add('code', index + 1);
		else void select(then === 'next' ? session.cells[index + 1] : cell);
	}
	function explain() {
		if (!canRun) app.notifications.info('Code cannot be run here', 'Running cells needs CreaCore on a computer with Python.');
		else app.notifications.info('Code cannot be run', `This notebook is written in ${session.language}. CreaCore runs Python notebooks.`);
	}

	let lastD = 0;
	/** Keys while a cell is selected but not typed in, as in Jupyter. */
	function command(event: KeyboardEvent, cell: Cell) {
		if (inField(event) || (event.target as HTMLElement).closest('button')) return;
		if (undoKey(editor, event)) return;
		const mod = event.ctrlKey || event.metaKey;
		const index = session.cells.indexOf(cell);
		const key = event.key.toLowerCase();
		const act = (): boolean => {
			if (key === 'enter') {
				if (mod) run(cell, 'stay');
				else if (event.shiftKey) run(cell, 'next');
				else if (event.altKey) run(cell, 'new');
				else void select(cell, true);
				return true;
			}
			if (event.altKey && (key === 'arrowup' || key === 'arrowdown')) {
				if (!session.locked) session.move(cell, index + (key === 'arrowup' ? -1 : 1));
				void select(cell);
				return true;
			}
			if (mod || event.altKey) return false;
			if (key === 'arrowup' || key === 'k') void select(session.cells[index - 1]);
			else if (key === 'arrowdown' || key === 'j') void select(session.cells[index + 1]);
			else if (session.locked) return false;
			else if (key === 'a') void select(session.add('code', index));
			else if (key === 'b') void select(session.add('code', index + 1));
			else if (key === 'm') session.setType(cell, 'markdown');
			else if (key === 'y') session.setType(cell, 'code');
			else if (key === 'delete') remove(cell);
			else if (key === 'd') {
				if (event.timeStamp - lastD < 600) remove(cell);
				lastD = event.timeStamp;
			} else return false;
			return true;
		};
		if (!act()) return;
		event.preventDefault();
		event.stopPropagation();
	}
	/** Keys while typing in a cell. */
	function typing(event: KeyboardEvent, edge: { top: boolean; bottom: boolean }, cell: Cell): boolean {
		const index = session.cells.indexOf(cell);
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
			run(cell, event.shiftKey ? 'next' : event.altKey ? 'new' : 'stay');
			return true;
		}
		if (event.key === 'Escape' && !(event.target as HTMLElement).closest('.cm-editor')?.querySelector('.cm-tooltip-autocomplete')) {
			void select(cell);
			return true;
		}
		if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
		if ((event.target as HTMLElement).closest('.cm-editor')?.querySelector('.cm-tooltip-autocomplete')) return false;
		if (event.key === 'ArrowUp' && edge.top && index > 0) return void select(session.cells[index - 1], session.cells[index - 1]!.type === 'code'), true;
		if (event.key === 'ArrowDown' && edge.bottom && index < session.cells.length - 1) return void select(session.cells[index + 1], session.cells[index + 1]!.type === 'code'), true;
		return false;
	}

	// ---- Python ------------------------------------------------------------------------

	let pythons = $state.raw<Python[]>([]);
	onMount(() => {
		if (canRun) void session.pythons().then((found) => ((pythons = found), (session.python ??= found[0])), () => undefined);
	});
	const pythonName = (p: Python) => `Python ${p.version}${p.environment ? ` (${p.environment})` : ''}`.trim();
	const took = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

	let reply = $state('');
	async function exportScript() {
		const notebook = session.notebook();
		if (!notebook) return;
		const name = scriptName(editor.document, session.extension);
		const saved = await saveFile('Save as Script', name, { name: 'Script', extensions: [session.extension] }, toScript(notebook)).catch((e) => app.reportError(e, 'Could not save the script'));
		if (saved) app.notifications.success('Saved the script', saved);
	}
	let exporting = $state(false);
	async function exportPage(how: 'html' | 'print', withCode = true) {
		const notebook = session.notebook();
		if (!notebook || exporting) return;
		exporting = true;
		try {
			const [{ notebookPage }, { printPage, wholePage }] = await Promise.all([import('./export'), import('#lib/modules/markdown/page.ts')]);
			const title = scriptName(editor.document, 'x').slice(0, -2);
			const page = await notebookPage(notebook, title, path, withCode);
			if (how === 'print') return await printPage(page);
			const saved = await saveFile('Save as Web Page', `${title}.html`, { name: 'Web page', extensions: ['html'] }, new Blob([wholePage(page)], { type: 'text/html' }));
			if (saved) app.notifications.success('Saved the page', saved);
		} catch (e) {
			app.reportError(e, how === 'print' ? 'Could not print the notebook' : 'Could not save the page');
		} finally {
			exporting = false;
		}
	}
</script>

{#snippet between(index: number)}
	{#if !session.locked}
		<div class="between">
			<button type="button" onclick={() => add('code', index)}><Plus size={12} aria-hidden="true" />Code</button>
			<button type="button" onclick={() => add('markdown', index)}><Plus size={12} aria-hidden="true" />Text</button>
		</div>
	{/if}
{/snippet}

<SplitEditor {editor} id="notebook" label="Notebook Toolbar" viewIcon={NotebookText} viewLabel="Notebook" edits>
	{#snippet tools()}
		{#if !session.locked}
			<Hideable id="notebook.run" label="Run">
				<span class="tools">
					<IconButton icon={Play} size={15} label="Run All Cells" text="Run All" onclick={() => (canRun && session.runnable ? session.run(session.cells) : explain())} />
					{#if busy}<IconButton icon={Square} size={15} label="Stop" onclick={() => session.interrupt()} />{/if}
					{#if session.status !== 'off'}<IconButton icon={RotateCcw} size={15} label="Restart Python (forgets all variables)" onclick={() => session.start()} />{/if}
				</span>
			</Hideable>
			<Hideable id="notebook.clear" label="Clear Outputs">
				<IconButton icon={Eraser} size={15} label="Clear All Outputs" onclick={() => session.clear()} />
			</Hideable>
		{/if}
		<Hideable id="notebook.script" label="Export">
			<DropdownMenu.Root>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<IconButton {...props} icon={FileOutput} size={15} label="Export" disabled={exporting} />
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Content class="cc-menu-content" sideOffset={4} align="start" collisionPadding={8}>
						<DropdownMenu.Item class="cc-menu-item" onSelect={() => exportPage('html')}><span class="cc-menu-label">Web Page (HTML)…</span></DropdownMenu.Item>
						<DropdownMenu.Item class="cc-menu-item" onSelect={() => exportPage('html', false)}><span class="cc-menu-label">Web Page Without Code…</span></DropdownMenu.Item>
						{#if canPrint}
							<DropdownMenu.Item class="cc-menu-item" onSelect={() => exportPage('print')}><span class="cc-menu-label">Print or Save as PDF…</span></DropdownMenu.Item>
							<DropdownMenu.Item class="cc-menu-item" onSelect={() => exportPage('print', false)}><span class="cc-menu-label">Print or PDF Without Code…</span></DropdownMenu.Item>
						{/if}
						<DropdownMenu.Separator class="cc-menu-separator" />
						<DropdownMenu.Item class="cc-menu-item" onSelect={exportScript}><span class="cc-menu-label">Script…</span></DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Portal>
			</DropdownMenu.Root>
		</Hideable>
		{#if canRun && session.runnable && pythons.length}
			<Hideable id="notebook.python" label="Python">
				<Select small label="Python for this notebook" title={session.python?.path} value={session.python?.path ?? ''} options={pythons.map((p) => ({ value: p.path, label: pythonName(p) }))} onchange={(p) => ((session.python = pythons.find((f) => f.path === p)), session.status !== 'off' && void session.start())} />
			</Hideable>
		{/if}
		{#if session.status === 'starting'}<span>Starting Python…</span>{/if}
	{/snippet}
	{#snippet view()}
		{#if session.error}
			<EmptyState title="The notebook cannot be shown">{session.error}</EmptyState>
		{:else}
			<div class="cells" bind:this={list}>
				{#each session.cells as cell, i (cell.key)}
					{@const isActive = active === cell && selected !== undefined}
					{@const isEditing = editing === cell.key}
					{@render between(i)}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
					<section class="cell" class:active={isActive} class:editing={isEditing} data-key={cell.key} tabindex="0" aria-label={`Cell ${i + 1}, ${cell.type === 'code' ? 'code' : 'text'}`} onkeydown={(e) => command(e, cell)} onfocusin={() => (selected = cell.key)} onpointerdown={() => editing !== undefined && editing !== cell.key && (editing = undefined)}>
						<div class="side">
							{#if cell.type === 'code'}
								{#if cell.state === 'running'}
									<button type="button" class="play" aria-label="Stop" title="Stop" onclick={() => session.interrupt()}><LoaderCircle size={15} class="cc-spin" /></button>
								{:else}
									<button type="button" class="play" disabled={session.locked} aria-label="Run Cell" title="Run Cell (Ctrl+Enter)" onclick={() => run(cell, 'stay')}><Play size={14} /></button>
								{/if}
								<span class="count" title={cell.took === undefined ? undefined : `Took ${took(cell.took)}`}>{cell.state === 'waiting' ? '…' : cell.count === null ? '' : cell.count}</span>
							{/if}
						</div>
						<div class="content">
							{#if cell.type === 'code' || isEditing || cell.type === 'raw'}
								<div class="source" class:code={cell.type === 'code'}>
									<CellCode text={cell.source} extension={cell.type === 'code' ? session.extension : cell.type === 'markdown' ? 'md' : 'txt'} readOnly={session.locked} focused={isEditing} label={`Cell ${i + 1}`} suggest={cell.type === 'code' ? suggestions(session, () => cell) : undefined} onchange={(t) => session.setSource(cell, t)} onfocus={() => ((selected = cell.key), (editing = cell.key))} onkey={(e, edge) => typing(e, edge, cell)} />
								</div>
							{:else}
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class="text" ondblclick={() => select(cell, true)}>
									{#if cell.source.trim()}<MarkdownPreview text={withAttachments(cell.source, (cell.raw as RawCell).attachments)} {path} readOnly={session.locked} onwrite={(t) => !cell.raw.attachments && session.setSource(cell, t)} breaks={false} showProperties={false} />{:else}<p class="empty">Empty text. Double-click to write.</p>{/if}
								</div>
							{/if}
							{#if session.asking?.cell === cell}
								<form class="ask" onsubmit={(e) => (e.preventDefault(), session.answer(reply), (reply = ''))}>
									<label>{session.asking.prompt || 'Input'}
										<!-- svelte-ignore a11y_autofocus -->
										<input {@attach (el) => el.focus()} type={session.asking.secret ? 'password' : 'text'} bind:value={reply} />
									</label>
									<Button size="sm" type="submit" variant="primary">OK</Button>
								</form>
							{/if}
							{#if cell.outputs.length}
								<div class="outputs">
									{#if cell.folded}<button type="button" class="unfold" onclick={() => (cell.folded = false)}>Show output</button>
									{:else}<Outputs outputs={cell.outputs} {path} />{/if}
								</div>
							{/if}
						</div>
						{#if isActive && !session.locked}
							<div class="actions">
								{#if cell.type !== 'code' && !isEditing}<IconButton icon={Pencil} size={13} label="Edit" shortcut="Enter" onclick={() => select(cell, true)} />{/if}
								<Select small label="Kind of cell" value={cell.type} options={[{ value: 'code', label: 'Code' }, { value: 'markdown', label: 'Text' }, { value: 'raw', label: 'Plain' }]} onchange={(t) => session.setType(cell, t as CellType)} />
								<IconButton icon={ArrowUp} size={13} label="Move Up" shortcut="Alt+Up" disabled={i === 0} onclick={() => session.move(cell, i - 1)} />
								<IconButton icon={ArrowDown} size={13} label="Move Down" shortcut="Alt+Down" disabled={i === session.cells.length - 1} onclick={() => session.move(cell, i + 1)} />
								<IconButton icon={Copy} size={13} label="Duplicate" onclick={() => duplicate(cell)} />
								{#if cell.outputs.length}<IconButton icon={Eraser} size={13} label="Clear Output" onclick={() => session.clear([cell])} />{/if}
								<IconButton icon={Trash} size={13} label="Delete Cell" shortcut="Delete" onclick={() => remove(cell)} />
							</div>
						{/if}
					</section>
				{/each}
				<div class="last">{@render between(session.cells.length)}</div>
			</div>
		{/if}
	{/snippet}
</SplitEditor>

<style>
	.tools {
		display: inline-flex;
		gap: 2px;
	}
	.cells {
		height: 100%;
		padding: 8px 12px 40vh;
		overflow: auto;
		box-sizing: border-box;
	}
	.cells > * {
		max-width: 1000px;
		margin-inline: auto;
	}
	.between {
		display: flex;
		justify-content: center;
		gap: 6px;
		height: 14px;
		opacity: 0;
		transition: opacity 0.1s;
	}
	.between:hover,
	.between:focus-within,
	.last .between {
		opacity: 1;
	}
	.last {
		padding-top: 10px;
	}
	.between button {
		display: inline-flex;
		position: relative;
		z-index: 1;
		align-items: center;
		gap: 3px;
		height: 20px;
		margin-top: -3px;
		padding: 0 8px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: 10px;
		background: var(--cc-bg-elevated);
		color: var(--cc-fg-muted);
		font: inherit;
		font-size: var(--cc-font-size-xs);
	}
	.between button:hover {
		color: var(--cc-fg);
	}
	.cell {
		display: flex;
		position: relative;
		gap: 6px;
		padding: 4px 6px 4px 2px;
		border: var(--cc-border-width) solid transparent;
		border-left: 3px solid transparent;
		border-radius: var(--cc-radius-sm);
		outline: none;
	}
	.cell.active {
		border-color: var(--cc-border);
		border-left-color: var(--cc-accent);
	}
	.cell.editing {
		border-left-color: var(--cc-success, #4caf6a);
	}
	.side {
		display: flex;
		flex: none;
		flex-direction: column;
		align-items: center;
		width: 30px;
		padding-top: 3px;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.play {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: none;
		border-radius: 50%;
		background: none;
		color: var(--cc-fg-muted);
	}
	.play:hover:not(:disabled) {
		background: var(--cc-bg-hover);
		color: var(--cc-accent);
	}
	.play :global(.cc-spin) {
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.content {
		flex: 1;
		min-width: 0;
	}
	.source {
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
	}
	.source.code {
		background: color-mix(in srgb, var(--cc-fg) 4%, transparent);
	}
	.content :global(.markdown-preview) {
		height: auto;
		background: none;
	}
	.content :global(.markdown-body) {
		max-width: none;
		padding: 2px 6px;
		font-size: 14px;
	}
	.outputs {
		padding: 6px 4px 2px;
	}
	.unfold {
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		font-size: var(--cc-font-size-xs);
	}
	.empty {
		margin: 4px 6px;
		color: var(--cc-fg-subtle);
	}
	.actions {
		display: flex;
		position: absolute;
		top: -14px;
		right: 8px;
		z-index: 2;
		align-items: center;
		gap: 2px;
		padding: 2px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		font-size: var(--cc-font-size-xs);
	}
	.ask {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 4px;
	}
	.ask label {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 8px;
	}
	.ask input {
		flex: 1;
		min-width: 0;
		height: 26px;
		padding: 0 6px;
		border: var(--cc-border-width) solid var(--cc-accent);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-editor);
		color: var(--cc-fg);
		font: inherit;
	}
</style>
