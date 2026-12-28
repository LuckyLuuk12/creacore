<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import { ContextMenu } from 'bits-ui';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import Code from '@lucide/svelte/icons/code';
	import PanelTop from '@lucide/svelte/icons/panel-top';
	import Redo from '@lucide/svelte/icons/redo-2';
	import Grid from '@lucide/svelte/icons/table-2';
	import Undo from '@lucide/svelte/icons/undo-2';
	import { onMount, tick, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import TextFileEditor from '#lib/modules/text-files/TextFileEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { columnName, deleteColumns, deleteRows, DELIMITERS, insertColumns, insertRows, numberOf, parseTable, setCells, sortRows } from './csv';
	import TableChart from './TableChart.svelte';
	import { TableModel } from './table-model.svelte';
	import { keepScroll } from '#lib/shell/keep-scroll.ts';
	import Select from '#lib/components/ui/Select.svelte';

	/** A CSV or TSV file as a grid, or as the text it is. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const file = $derived(editor.document.model as TextFileModel);
	const table = untrack(
		() =>
			new TableModel(
				editor.document.model as TextFileModel,
				() => editor.document.resource,
				() => {
					editor.document.dirty = true;
					app.documents.notifyContentChanged(editor.document);
				}
			)
	);

	const ROW = 26;
	const GUTTER = 56;
	const NAMES: Record<string, string> = { ',': 'Comma', ';': 'Semicolon', '\t': 'Tab', '|': 'Pipe' };

	let mode = $state<'table' | 'text'>('table');
	let chart = $state(false);
	let grid = $state<HTMLDivElement>();
	let filterInput = $state<HTMLInputElement>();
	let scrollTop = $state(0);
	let scrollLeft = $state(0);
	let viewWidth = $state(800);
	let viewHeight = $state(600);
	/** Widths set by dragging, by column. */
	let widths = $state<Record<number, number>>({});
	/** The cell being edited. */
	let editing = $state<{ row: number; column: number; text: string }>();
	let input = $state<HTMLTextAreaElement>();

	$effect(() => {
		if (file.loaded && mode === 'table') {
			void file.text;
			untrack(() => table.sync());
		}
	});
	$effect(() => {
		if (file.showSource) mode = 'text';
	});

	// ---- layout -------------------------------------------------------------------

	/** Left edge of every column, and the end of the last. */
	const edges = $derived.by(() => {
		const { rows } = table.table;
		const sample = rows.slice(0, 200);
		const out = [GUTTER];
		for (let c = 0; c < table.columns; c++) {
			let longest = 4;
			for (const r of sample) longest = Math.max(longest, Math.min(r.cells[c]?.length ?? 0, 42));
			out.push(out[c]! + (widths[c] ?? Math.max(72, longest * 7.4 + 26)));
		}
		return out;
	});
	const totalWidth = $derived(edges.at(-1)!);
	const firstRow = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 6));
	const rowsShown = $derived(table.visible.slice(firstRow, firstRow + Math.ceil(viewHeight / ROW) + 12));
	const columnsShown = $derived.by(() => {
		const out: number[] = [];
		for (let c = 0; c < table.columns; c++) if (edges[c + 1]! > scrollLeft - 200 && edges[c]! < scrollLeft + viewWidth + 200) out.push(c);
		return out;
	});
	/** Columns whose sampled cells are mostly numbers line up on the right. */
	const numeric = $derived.by(() => {
		const sample = table.table.rows.slice(table.headerRows, 100);
		return Array.from({ length: table.columns }, (_, c) => {
			const cells = sample.map((r) => r.cells[c] ?? '').filter((v) => v.trim());
			return cells.length > 0 && cells.filter((v) => numberOf(v) !== undefined).length > cells.length / 2;
		});
	});

	function reveal(row = table.head.row, column = table.head.column) {
		if (!grid) return;
		const top = table.position(row) * ROW;
		// The head row covers the top, the numbers cover the left.
		if (top < grid.scrollTop) grid.scrollTop = top;
		else if (top + 2 * ROW > grid.scrollTop + grid.clientHeight) grid.scrollTop = top + 2 * ROW - grid.clientHeight;
		const left = edges[column]!;
		const right = edges[column + 1] ?? left;
		if (left - GUTTER < grid.scrollLeft) grid.scrollLeft = left - GUTTER;
		else if (right > grid.scrollLeft + grid.clientWidth) grid.scrollLeft = Math.min(right - grid.clientWidth, left - GUTTER);
	}

	// ---- selection ----------------------------------------------------------------

	function select(row: number, column: number, extend = false) {
		table.head = { row, column };
		if (!extend) table.anchor = table.head;
	}

	function moveTo(position: number, column: number, extend: boolean) {
		const row = table.visible[Math.min(Math.max(position, 0), table.visible.length - 1)];
		if (row === undefined) return;
		select(row, Math.min(Math.max(column, 0), table.columns - 1), extend);
		reveal();
	}

	function at(event: PointerEvent | MouseEvent): { position: number; column: number } {
		const box = grid!.getBoundingClientRect();
		const px = event.clientX - box.left + grid!.scrollLeft;
		let column = 0;
		while (column < table.columns - 1 && edges[column + 1]! <= px) column++;
		return { position: Math.floor((event.clientY - box.top + grid!.scrollTop) / ROW) - 1, column };
	}

	function selectRows(position: number, extend: boolean) {
		const row = table.visible[position];
		if (row === undefined) return;
		table.anchor = { row: extend ? table.anchor.row : row, column: 0 };
		table.head = { row, column: table.columns - 1 };
	}
	function selectColumns(column: number, extend: boolean) {
		const first = table.visible[0];
		if (first === undefined) return;
		table.anchor = { row: first, column: extend ? table.anchor.column : column };
		table.head = { row: table.visible.at(-1)!, column };
	}

	type Area = 'cell' | 'row' | 'column';
	let menuArea = $state<Area>('cell');
	const areaOf = (event: Event): Area => ((event.target as HTMLElement).closest<HTMLElement>('[data-area]')?.dataset.area as Area) ?? 'cell';

	function down(event: PointerEvent) {
		if ((event.target as HTMLElement).closest('textarea, button, .resize')) return;
		const area = areaOf(event);
		const { position, column } = at(event);
		const { top, bottom, left, right } = table.range;
		if (event.button === 2) {
			menuArea = area;
			// A right click inside the selection acts on all of it.
			const inRows = position >= top && position <= bottom;
			const inColumns = column >= left && column <= right;
			if (area === 'cell' && inRows && inColumns) return;
			if (area === 'row' && inRows && left === 0 && right === table.columns - 1) return;
			if (area === 'column' && inColumns && top === 0 && bottom === table.visible.length - 1) return;
		} else if (event.button !== 0) return;
		commit();
		const pick = (e: PointerEvent | MouseEvent, extend: boolean) => {
			const p = at(e);
			if (area === 'row') selectRows(Math.min(Math.max(p.position, 0), table.visible.length - 1), extend);
			else if (area === 'column') selectColumns(p.column, extend);
			else moveTo(p.position, p.column, extend);
		};
		pick(event, event.shiftKey && event.button === 0);
		grid!.focus({ preventScroll: true });
		// A finger scrolls; a mouse or pen selects a range.
		if (event.pointerType === 'touch' || event.button !== 0) return;
		const move = (e: PointerEvent) => pick(e, true);
		const up = () => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', up);
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', up);
	}

	function resizeColumn(event: PointerEvent, column: number) {
		event.stopPropagation();
		const start = event.clientX;
		const width = edges[column + 1]! - edges[column]!;
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const move = (e: PointerEvent) => (widths[column] = Math.max(36, width + e.clientX - start));
		handle.addEventListener('pointermove', move);
		handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true });
	}

	// ---- editing ------------------------------------------------------------------

	async function edit(row: number, column: number, text = table.cell(row, column)) {
		if (file.readOnly) return;
		editing = { row, column, text };
		if (row >= table.headerRows) reveal(row, column);
		await tick();
		input?.focus();
		input?.setSelectionRange(text.length, text.length);
	}

	function commit() {
		if (!editing) return;
		const { row, column, text } = editing;
		editing = undefined;
		if (text !== table.cell(row, column)) table.change((rows) => setCells(rows, row, column, [[text]]));
	}

	function editorKey(event: KeyboardEvent) {
		event.stopPropagation();
		if (event.isComposing) return;
		if (event.key === 'Escape') editing = undefined;
		else if (event.key === 'Enter' && event.altKey) {
			const area = event.currentTarget as HTMLTextAreaElement;
			area.setRangeText('\n', area.selectionStart, area.selectionEnd, 'end');
			editing!.text = area.value;
		} else if (event.key === 'Enter' || event.key === 'Tab') {
			const inHeader = editing!.row < table.headerRows;
			commit();
			if (!inHeader) step(event.key === 'Tab' ? 0 : event.shiftKey ? -1 : 1, event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0);
		} else return;
		event.preventDefault();
		grid?.focus({ preventScroll: true });
	}

	function step(dy: number, dx: number, extend = false) {
		moveTo(table.position(table.head.row) + dy, table.head.column + dx, extend);
	}

	function clear() {
		const { left, right } = table.range;
		const blank = [Array<string>(right - left + 1).fill('')];
		const rows = table.selectedRows();
		if (!rows.length) return;
		table.change((all) => {
			const out = [...all];
			for (const r of rows) out[r] = setCells([all[r]!], 0, left, blank)[0]!;
			return out;
		});
	}

	function key(event: KeyboardEvent) {
		if (event.target !== grid) return;
		const mod = event.ctrlKey || event.metaKey;
		const { head } = table;
		const at = table.position(head.row);
		const last = table.visible.length - 1;
		const page = Math.max(1, Math.floor(viewHeight / ROW) - 2);
		const k = event.key.toLowerCase();
		if (event.key === 'ArrowUp') moveTo(mod ? 0 : at - 1, head.column, event.shiftKey);
		else if (event.key === 'ArrowDown') moveTo(mod ? last : at + 1, head.column, event.shiftKey);
		else if (event.key === 'ArrowLeft') moveTo(at, mod ? 0 : head.column - 1, event.shiftKey);
		else if (event.key === 'ArrowRight') moveTo(at, mod ? table.columns - 1 : head.column + 1, event.shiftKey);
		else if (event.key === 'PageUp') moveTo(at - page, head.column, event.shiftKey);
		else if (event.key === 'PageDown') moveTo(at + page, head.column, event.shiftKey);
		else if (event.key === 'Home') moveTo(mod ? 0 : at, 0, event.shiftKey);
		else if (event.key === 'End') moveTo(mod ? last : at, table.columns - 1, event.shiftKey);
		else if (event.key === 'Tab' && !mod) step(0, event.shiftKey ? -1 : 1);
		else if ((event.key === 'Enter' || event.key === 'F2') && !mod) void (table.visible.length && edit(head.row, head.column));
		else if (event.key === 'Delete' || event.key === 'Backspace') clear();
		else if (mod && !event.altKey && k === 'z') event.shiftKey ? table.redo() : table.undo();
		else if (mod && !event.altKey && k === 'y') table.redo();
		else if (mod && !event.altKey && !event.shiftKey && k === 'a') {
			moveTo(0, 0, false);
			table.head = { row: table.visible.at(-1) ?? 0, column: table.columns - 1 };
		} else if (mod && !event.altKey && !event.shiftKey && k === 'f') filterInput?.select();
		else if (event.key.length === 1 && !mod && !event.altKey && table.visible.length) void edit(head.row, head.column, event.key);
		else return;
		event.preventDefault();
		event.stopPropagation();
	}

	// ---- clipboard ----------------------------------------------------------------

	function pasteText(text: string) {
		const block = parseTable(text.replace(/\r?\n$/, ''), { delimiter: '\t' }).rows.map((r) => [...r.cells]);
		if (!block.length) block.push(['']);
		const { top, left, right } = table.range;
		const targets = table.selectedRows();
		const single = block.length === 1 && block[0]!.length === 1;
		// One value fills the whole selection.
		const values = single && targets.length ? targets.map(() => Array<string>(right - left + 1).fill(block[0]![0]!)) : block;
		const shown = table.visible;
		table.change((rows) => {
			let out = [...rows];
			if (!table.filter.trim()) return setCells(out, top + table.headerRows, left, values);
			// Filtered: only rows that are shown change, the rest goes to the end.
			const append: string[][] = [];
			values.forEach((line, i) => {
				const row = shown[top + i];
				if (row === undefined) append.push(line);
				else out[row] = setCells([out[row]!], 0, left, [line])[0]!;
			});
			if (append.length) out = setCells(out, out.length, left, append);
			return out;
		});
	}

	async function writeClipboard(cut: boolean) {
		await navigator.clipboard.writeText(table.copyText());
		if (cut) clear();
	}
	const clipboardFailed = (e: unknown) => app.reportError(e, 'The clipboard is not available');

	onMount(() => {
		// On the window: with nothing editable focused, browsers send these to the page.
		const run = (event: ClipboardEvent) => {
			if (mode !== 'table' || !grid || document.activeElement !== grid) return;
			event.preventDefault();
			if (event.type === 'paste') return void (file.readOnly || pasteText(event.clipboardData?.getData('text/plain') ?? ''));
			event.clipboardData?.setData('text/plain', table.copyText());
			if (event.type === 'cut') clear();
		};
		const types = ['copy', 'cut', 'paste'] as const;
		for (const type of types) window.addEventListener(type, run);
		return () => {
			for (const type of types) window.removeEventListener(type, run);
		};
	});

	// ---- rows and columns -----------------------------------------------------------

	function sort(column: number, descending: boolean) {
		table.change((rows) => sortRows(rows, column, descending, table.headerRows));
	}
	const addRow = (below: boolean) => {
		const rows = table.selectedRows();
		const row = rows.length ? (below ? rows.at(-1)! + 1 : rows[0]!) : table.table.rows.length;
		table.change((all) => insertRows(all, row, Math.max(rows.length, 1)));
		select(row, table.head.column);
	};
	const removeRows = () => {
		const rows = table.selectedRows();
		const place = table.range.top;
		table.change((all) => deleteRows(all, new Set(rows)));
		moveTo(place, table.head.column, false);
	};
	const addColumn = (after: boolean) => {
		const { left, right } = table.range;
		const column = after ? right + 1 : left;
		widths = {};
		table.change((all) => insertColumns(all, column, right - left + 1));
		select(table.head.row, column);
	};
	const removeColumns = () => {
		const { left, right } = table.range;
		widths = {};
		table.change((all) => deleteColumns(all, left, right - left + 1));
		select(table.head.row, Math.max(0, Math.min(left, table.columns - 1)));
	};

	const plural = (n: number, one: string) => `${n.toLocaleString(locale())} ${one}${n === 1 ? '' : 's'}`;
	const number = new Intl.NumberFormat(locale(), { maximumFractionDigits: 4 });
	const selectedRowCount = $derived(table.range.bottom - table.range.top + 1);
	const selectedColumnCount = $derived(table.range.right - table.range.left + 1);
</script>

{#snippet item(label: string, run: () => void, disabled = file.readOnly)}
	<ContextMenu.Item class="cc-menu-item" {disabled} onSelect={run}><span class="cc-menu-check"></span><span class="cc-menu-label">{label}</span></ContextMenu.Item>
{/snippet}

<div class="table-editor">
	<div class="toolbar">
		<IconButton icon={Grid} size={15} label="Table" active={mode === 'table'} onclick={() => ((file.showSource = false), (mode = 'table'))} />
		<IconButton icon={Code} size={15} label="Text" active={mode === 'text'} onclick={() => (commit(), (mode = 'text'))} />
		{#if mode === 'table'}
			<span class="separator"></span>
			<IconButton icon={Undo} size={15} label="Undo" disabled={!table.canUndo} onclick={() => table.undo()} />
			<IconButton icon={Redo} size={15} label="Redo" disabled={!table.canRedo} onclick={() => table.redo()} />
			<span class="separator"></span>
			<IconButton icon={PanelTop} size={15} label="First Row Is a Header" active={table.header} onclick={() => (commit(), (table.header = !table.header))} />
			<IconButton icon={ChartColumn} size={15} label="Chart of the Selection" active={chart} onclick={() => (chart = !chart)} />
			<Select small label="Separator between cells" title="Separator between cells" disabled={file.readOnly} value={table.table.format.delimiter} options={DELIMITERS.map((d) => ({ value: d as string, label: NAMES[d]! }))} onchange={(d) => table.setDelimiter(d)} />
			<input
				class="filter"
				type="search"
				placeholder="Filter rows"
				aria-label="Filter rows"
				bind:this={filterInput}
				bind:value={table.filter}
				onkeydown={(e) => {
					if (e.key === 'Escape') table.filter = '';
					if (e.key === 'Escape' || e.key === 'Enter') grid?.focus();
				}}
			/>
		{/if}
	</div>

	{#if mode === 'text'}
		<div class="text"><TextFileEditor {editor} /></div>
	{:else}
		<ContextMenu.Root>
			<ContextMenu.Trigger class="cc-table-trigger">
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="grid"
					role="grid"
					tabindex="0"
					aria-label="Table"
					aria-rowcount={table.table.rows.length}
					aria-colcount={table.columns}
					bind:this={grid}
					bind:clientWidth={viewWidth}
					bind:clientHeight={viewHeight}
					{@attach keepScroll}
					onscroll={() => {
						scrollTop = grid!.scrollTop;
						scrollLeft = grid!.scrollLeft;
					}}
					onpointerdown={down}
					ondblclick={(e) => {
						if ((e.target as HTMLElement).closest('textarea, button, .resize')) return;
						const area = areaOf(e);
						const p = at(e);
						if (area === 'column' && table.header) void edit(0, p.column);
						else if (area === 'cell' && table.visible[p.position] !== undefined) void edit(table.visible[p.position]!, p.column);
					}}
					onkeydown={key}
				>
					<div class="head" role="row" style:width="{totalWidth}px">
						<div class="corner" role="columnheader"></div>
						{#each columnsShown as c (c)}
							<div
								class="title"
								class:on={c >= table.range.left && c <= table.range.right}
								role="columnheader"
								tabindex="-1"
								data-area="column"
								aria-colindex={c + 1}
								style:left="{edges[c]}px"
								style:width="{edges[c + 1]! - edges[c]!}px"
								title={table.titles[c]}
							>
								{#if editing && table.header && editing.row === 0 && editing.column === c}
									<textarea rows="1" aria-label="Column title" bind:this={input} bind:value={editing.text} onkeydown={editorKey} onblur={commit}></textarea>
								{:else}
									<span>{table.titles[c] || columnName(c)}</span>
									<button type="button" tabindex="-1" aria-label="Sort by this column, smallest first" disabled={file.readOnly} onclick={() => sort(c, false)}><ArrowUp size={12} /></button>
									<button type="button" tabindex="-1" aria-label="Sort by this column, largest first" disabled={file.readOnly} onclick={() => sort(c, true)}><ArrowDown size={12} /></button>
								{/if}
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class="resize" onpointerdown={(e) => resizeColumn(e, c)} ondblclick={() => delete widths[c]}></div>
							</div>
						{/each}
					</div>
					<div class="body" style:width="{totalWidth}px" style:height="{table.visible.length * ROW}px">
						{#each rowsShown as r, i (r)}
							{@const position = firstRow + i}
							<div class="row" role="row" aria-rowindex={r + 1} style:top="{position * ROW}px">
								<div class="no" class:on={position >= table.range.top && position <= table.range.bottom} role="rowheader" data-area="row">{r + 1}</div>
								{#each columnsShown as c (c)}
									{@const selected = position >= table.range.top && position <= table.range.bottom && c >= table.range.left && c <= table.range.right}
									{@const text = table.cell(r, c)}
									<div
										class="cell"
										class:selected
										class:active={r === table.head.row && c === table.head.column}
										class:number={numeric[c]}
										role="gridcell"
										aria-colindex={c + 1}
										aria-selected={selected}
										style:left="{edges[c]}px"
										style:width="{edges[c + 1]! - edges[c]!}px"
									>
										{#if editing?.row === r && editing.column === c}
											<textarea rows={Math.min(8, editing.text.split('\n').length)} aria-label="Cell" bind:this={input} bind:value={editing.text} onkeydown={editorKey} onblur={commit}></textarea>
										{:else}{text.length > 300 ? `${text.slice(0, 300)}…` : text}{/if}
									</div>
								{/each}
							</div>
						{/each}
					</div>
					{#if !table.visible.length}
						<p>{table.filter.trim() ? 'No row holds this text.' : 'This table has no rows yet.'}</p>
					{/if}
				</div>
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Content class="cc-menu-content" onCloseAutoFocus={(e) => (e.preventDefault(), editing || grid?.focus({ preventScroll: true }))}>
					{@render item('Cut', () => void writeClipboard(true).catch(clipboardFailed))}
					{@render item('Copy', () => void writeClipboard(false).catch(clipboardFailed), false)}
					{@render item('Paste', () => void navigator.clipboard.readText().then(pasteText).catch(clipboardFailed))}
					{@render item('Clear Cells', clear)}
					<ContextMenu.Separator class="cc-menu-separator" />
					{#if menuArea !== 'column'}
						{@render item(selectedRowCount > 1 ? `Insert ${selectedRowCount} Rows Above` : 'Insert Row Above', () => addRow(false))}
						{@render item(selectedRowCount > 1 ? `Insert ${selectedRowCount} Rows Below` : 'Insert Row Below', () => addRow(true))}
						{@render item(selectedRowCount > 1 ? `Delete ${selectedRowCount} Rows` : 'Delete Row', removeRows)}
					{/if}
					{#if menuArea === 'cell'}<ContextMenu.Separator class="cc-menu-separator" />{/if}
					{#if menuArea !== 'row'}
						{@render item('Insert Column Left', () => addColumn(false))}
						{@render item('Insert Column Right', () => addColumn(true))}
						{@render item(selectedColumnCount > 1 ? `Delete ${selectedColumnCount} Columns` : 'Delete Column', removeColumns)}
						<ContextMenu.Separator class="cc-menu-separator" />
						{@render item('Sort Smallest First', () => sort(table.range.left, false))}
						{@render item('Sort Largest First', () => sort(table.range.left, true))}
						{#if table.header}{@render item('Rename Column', () => void setTimeout(() => edit(0, table.range.left), 0))}{/if}
					{/if}
				</ContextMenu.Content>
			</ContextMenu.Portal>
		</ContextMenu.Root>
		{#if chart}<TableChart model={table} onclose={() => (chart = false)} />{/if}
		<footer>
			<span>{plural(table.visible.length, 'row')}{table.filter.trim() ? ` of ${(table.table.rows.length - table.headerRows).toLocaleString(locale())}` : ''}, {plural(table.columns, 'column')}</span>
			<span class="grow"></span>
			{#if table.stats}
				<span>Filled {table.stats.filled.toLocaleString(locale())}</span>
				{#if table.stats.numbers}
					<span>Sum {number.format(table.stats.sum)}</span>
					<span>Average {number.format(table.stats.average)}</span>
					<span>Min {number.format(table.stats.min)}</span>
					<span>Max {number.format(table.stats.max)}</span>
				{/if}
			{/if}
		</footer>
	{/if}
</div>

<style>
	.table-editor {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.toolbar {
		display: flex;
		flex: none;
		align-items: center;
		gap: 4px;
		min-height: 32px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		overflow-x: auto;
	}
	.separator {
		flex: none;
		width: 1px;
		height: 16px;
		margin: 0 var(--cc-space-1);
		background: var(--cc-border);
	}
	.filter {
		height: 24px;
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-xs);
	}
	.filter {
		width: 180px;
		min-width: 90px;
		margin-left: auto;
	}
	.text {
		flex: 1;
		min-height: 0;
	}
	:global(.cc-table-trigger) {
		display: flex;
		flex: 1;
		min-height: 0;
		min-width: 0;
	}
	.grid {
		flex: 1;
		min-width: 0;
		overflow: auto;
		outline: none;
		user-select: none;
		cursor: cell;
	}
	.head {
		position: sticky;
		top: 0;
		z-index: 3;
		min-width: 100%;
		height: 26px;
		background: var(--cc-bg-elevated);
		box-shadow: inset 0 -1px var(--cc-border);
	}
	.corner,
	.no {
		position: sticky;
		left: 0;
		z-index: 2;
		box-sizing: border-box;
		width: 56px;
		height: 26px;
		padding: 0 var(--cc-space-2);
		border-right: var(--cc-border-width) solid var(--cc-border);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		line-height: 25px;
		text-align: right;
		cursor: default;
	}
	.title {
		position: absolute;
		top: 0;
		display: flex;
		align-items: center;
		box-sizing: border-box;
		height: 26px;
		padding: 0 6px 0 8px;
		border-right: var(--cc-border-width) solid var(--cc-border);
		font-weight: var(--cc-font-weight-medium);
		cursor: default;
	}
	.title span {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title button {
		display: none;
		padding: 2px;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.title:hover button:enabled {
		display: flex;
	}
	.title button:hover {
		color: var(--cc-fg);
	}
	.on {
		color: var(--cc-fg);
		background: var(--cc-bg-active);
	}
	.resize {
		position: absolute;
		top: 0;
		right: -4px;
		z-index: 1;
		width: 8px;
		height: 100%;
		cursor: col-resize;
		touch-action: none;
	}
	.body {
		position: relative;
	}
	.row {
		position: absolute;
		left: 0;
		width: 100%;
		height: 26px;
	}
	.cell {
		position: absolute;
		top: 0;
		box-sizing: border-box;
		height: 26px;
		padding: 0 8px;
		border-right: var(--cc-border-width) solid var(--cc-border);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		line-height: 25px;
	}
	.cell.number {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.cell.selected {
		background: color-mix(in srgb, var(--cc-accent) 16%, transparent);
	}
	.cell.active {
		box-shadow: inset 0 0 0 1px var(--cc-border-strong);
	}
	.grid:focus-within .cell.active {
		box-shadow: inset 0 0 0 2px var(--cc-accent);
	}
	.cell:has(textarea) {
		z-index: 1;
		overflow: visible;
	}
	textarea {
		position: absolute;
		inset: 0 auto auto 0;
		box-sizing: border-box;
		width: 100%;
		min-height: 26px;
		padding: 3px 7px;
		border: 2px solid var(--cc-accent);
		outline: none;
		background: var(--cc-bg-editor);
		color: var(--cc-fg);
		font: inherit;
		line-height: 17px;
		resize: none;
		user-select: text;
	}
	p {
		position: sticky;
		left: 0;
		padding: var(--cc-space-4);
		color: var(--cc-fg-muted);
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
		white-space: nowrap;
		overflow-x: auto;
	}
	.grow {
		flex: 1;
	}
</style>
