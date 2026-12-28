<script lang="ts">
	import { locale, t } from '#lib/i18n/index.ts';
	import { ContextMenu } from 'bits-ui';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import { tick, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import type { Cell, Rows, Value } from './engine';
	import { keepScroll } from '#lib/shell/keep-scroll.ts';

	/** Rows read in pages while scrolling, with a range to copy and cells to edit. */
	interface Props {
		columns: { name: string; type?: string; primary?: boolean; locked?: boolean }[];
		total: number;
		/** Another object: everything is read again. */
		source: { load: (offset: number, limit: number) => Promise<Rows> };
		sort?: { column: string; descending: boolean };
		onsort?: (column: string) => void;
		/** Left out for rows that cannot be changed. */
		edit?: (cells: { key: Value[]; column: string; text: string | null; before: Cell['type'] }[]) => Promise<void>;
		/** The whole text of a cell that is shown cut off. */
		whole?: (key: Value[], column: string) => Promise<string>;
		remove?: (keys: Value[][]) => Promise<void>;
		undo?: () => void;
		redo?: () => void;
		empty: string;
		label: string;
	}
	let { columns, total, source, sort, onsort, edit, whole, remove, undo, redo, empty, label }: Props = $props();
	const app = getApp();

	const ROW = 26;
	const GUTTER = 64;
	const PAGE = 100;
	/** Browsers cannot scroll further than some 30 million pixels. */
	const MOST = 1_000_000;
	/** Rows that can be copied or deleted at once. */
	const MOST_SELECTED = 5000;

	let grid = $state<HTMLDivElement>();
	let scrollTop = $state(0);
	let scrollLeft = $state(0);
	let viewWidth = $state(800);
	let viewHeight = $state(500);
	let widths = $state<Record<string, number>>({});
	let anchor = $state.raw({ row: 0, column: 0 });
	let head = $state.raw({ row: 0, column: 0 });
	let editing = $state<{ row: number; column: number; text: string; before: string }>();
	let input = $state<HTMLTextAreaElement>();
	let pages = $state.raw(new Map<number, Rows>());
	let loading = new Set<number>();
	let current: Props['source'] | undefined;

	const shown = $derived(Math.min(total, MOST));
	const first = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 6));
	const last = $derived(Math.min(shown, first + Math.ceil(viewHeight / ROW) + 12));
	const range = $derived({ top: Math.min(anchor.row, head.row), bottom: Math.max(anchor.row, head.row), left: Math.min(anchor.column, head.column), right: Math.max(anchor.column, head.column) });

	async function need(page: number): Promise<void> {
		if (pages.has(page) || loading.has(page)) return;
		const from = source;
		loading.add(page);
		try {
			const rows = await from.load(page * PAGE, PAGE);
			if (from === current) pages = new Map([...pages].slice(-40)).set(page, rows);
		} catch (error) {
			if (from === current && !(error instanceof Error && error.name === 'Error' && !error.message)) app.reportError(error, 'Could not read these rows');
		} finally {
			if (from === current) loading.delete(page);
		}
	}
	$effect(() => {
		if (source !== current) {
			current = source;
			loading = new Set();
			// Old rows stay until the new ones are there, so nothing flickers.
			const old = untrack(() => pages);
			void (async () => {
				const page = Math.floor(untrack(() => first) / PAGE);
				const from = source;
				loading.add(page);
				try {
					const rows = await from.load(page * PAGE, PAGE);
					if (from === current) pages = new Map([[page, rows]]);
				} catch {
					if (from === current && pages === old) pages = new Map();
				} finally {
					if (from === current) loading.delete(page);
				}
			})();
			return;
		}
		void pages;
		if (last > first) for (let p = Math.floor(first / PAGE); p <= Math.floor((last - 1) / PAGE); p++) untrack(() => void need(p));
	});
	$effect(() => {
		// Fewer rows or columns than before.
		const row = Math.max(0, Math.min(head.row, shown - 1));
		const column = Math.max(0, Math.min(head.column, columns.length - 1));
		if (row !== head.row || column !== head.column) untrack(() => (anchor = head = { row, column }));
	});

	const rowAt = (row: number) => {
		const page = pages.get(Math.floor(row / PAGE));
		const cells = page?.cells[row % PAGE];
		return cells && { cells, key: page!.keys[row % PAGE] ?? [] };
	};

	const edges = $derived.by(() => {
		const sample = [...pages.values()][0]?.cells.slice(0, 60) ?? [];
		const out = [GUTTER];
		columns.forEach((c, i) => {
			let longest = c.name.length + 3;
			for (const r of sample) longest = Math.max(longest, Math.min(r[i]?.text.length ?? 0, 42));
			out.push(out[i]! + (widths[c.name] ?? Math.max(72, longest * 7.4 + 26)));
		});
		return out;
	});
	const totalWidth = $derived(edges.at(-1)!);
	const columnsShown = $derived(columns.map((_, i) => i).filter((c) => edges[c + 1]! > scrollLeft - 200 && edges[c]! < scrollLeft + viewWidth + 200));

	function reveal({ row, column } = head) {
		if (!grid) return;
		const top = row * ROW;
		if (top < grid.scrollTop) grid.scrollTop = top;
		else if (top + 2 * ROW > grid.scrollTop + grid.clientHeight) grid.scrollTop = top + 2 * ROW - grid.clientHeight;
		const left = edges[column]!;
		const right = edges[column + 1] ?? left;
		if (left - GUTTER < grid.scrollLeft) grid.scrollLeft = left - GUTTER;
		else if (right > grid.scrollLeft + grid.clientWidth) grid.scrollLeft = Math.min(right - grid.clientWidth, left - GUTTER);
	}
	function moveTo(row: number, column: number, extend = false) {
		if (!shown) return;
		head = { row: Math.min(Math.max(row, 0), shown - 1), column: Math.min(Math.max(column, 0), columns.length - 1) };
		if (!extend) anchor = head;
		reveal();
	}

	function at(event: PointerEvent) {
		const box = grid!.getBoundingClientRect();
		const x = event.clientX - box.left + grid!.scrollLeft;
		let column = 0;
		while (column < columns.length - 1 && edges[column + 1]! <= x) column++;
		return { row: Math.floor((event.clientY - box.top + grid!.scrollTop) / ROW) - 1, column };
	}
	function down(event: PointerEvent) {
		const target = event.target as HTMLElement;
		if (target.closest('textarea, .head')) return;
		void commit();
		const byRow = !!target.closest('.no');
		const p = at(event);
		if (p.row < 0 || p.row >= shown) return;
		const inside = p.row >= range.top && p.row <= range.bottom && (byRow || (p.column >= range.left && p.column <= range.right));
		grid!.focus({ preventScroll: true });
		if (event.button === 2 && inside) return;
		const pick = (row: number, column: number, extend: boolean) => {
			if (!byRow) return moveTo(row, column, extend);
			const to = Math.min(Math.max(row, 0), shown - 1);
			anchor = { row: extend ? anchor.row : to, column: 0 };
			head = { row: to, column: columns.length - 1 };
		};
		pick(p.row, p.column, event.shiftKey);
		if (event.pointerType === 'touch' || event.button !== 0) return;
		const move = (e: PointerEvent) => {
			const q = at(e);
			pick(q.row, q.column, true);
		};
		const up = () => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', up);
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', up);
	}
	function resize(event: PointerEvent, column: number) {
		event.stopPropagation();
		const start = event.clientX;
		const width = edges[column + 1]! - edges[column]!;
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const move = (e: PointerEvent) => (widths[columns[column]!.name] = Math.max(36, width + e.clientX - start));
		handle.addEventListener('pointermove', move);
		handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true });
	}

	const canEdit = (column: number) => !!edit && !!columns[column] && !columns[column].locked;
	async function begin(typed?: string) {
		const { row, column } = head;
		const line = rowAt(row);
		const cell = line?.cells[column];
		if (!cell || !canEdit(column)) return;
		if (cell.type === 'blob') return void app.notifications.info('Binary data cannot be edited here');
		const before = cell.type === 'null' ? '' : cell.cut && whole ? await whole(line.key, columns[column]!.name) : cell.text;
		editing = { row, column, text: typed ?? before, before };
		reveal();
		await tick();
		input?.focus();
		input?.setSelectionRange(input.value.length, input.value.length);
	}
	async function commit() {
		if (!editing) return;
		const { row, column, text, before } = editing;
		editing = undefined;
		const line = rowAt(row);
		if (line && text !== before) await write([{ line, column, text }]);
	}
	async function write(cells: { line: { cells: Cell[]; key: Value[] }; column: number; text: string | null }[]) {
		const wanted = cells.filter((c) => canEdit(c.column)).map((c) => ({ key: c.line.key, column: columns[c.column]!.name, text: c.text, before: c.line.cells[c.column]!.type }));
		if (!wanted.length) return;
		await edit!(wanted).catch((error) => app.reportError(error, 'Not changed'));
	}

	/** The selected rows, read where they were not shown yet. */
	async function selected() {
		if (range.bottom - range.top >= MOST_SELECTED) throw new Error(`Select at most ${MOST_SELECTED.toLocaleString(locale())} rows, or use an SQL statement.`);
		const rows = await source.load(range.top, range.bottom - range.top + 1);
		return rows.cells.map((cells, i) => ({ cells, key: rows.keys[i] ?? [] }));
	}
	async function copy() {
		const quote = (c: string) => (/["\t\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
		const { left, right } = range;
		const lines = [];
		for (const line of await selected()) {
			const out = [];
			for (let c = left; c <= right; c++) {
				const cell = line.cells[c]!;
				out.push(cell.type === 'null' ? '' : quote(cell.cut && whole ? await whole(line.key, columns[c]!.name) : cell.text));
			}
			lines.push(out.join('\t'));
		}
		await navigator.clipboard.writeText(lines.join('\n'));
	}
	async function clear() {
		const { left, right } = range;
		await write((await selected()).flatMap((line) => Array.from({ length: right - left + 1 }, (_, i) => ({ line, column: left + i, text: null }))));
	}
	const failed = (title: string) => (error: unknown) => app.reportError(error, title);
	const removeRows = () => void selected().then((rows) => remove?.(rows.map((r) => r.key))).catch(failed('Not deleted'));

	function key(event: KeyboardEvent) {
		if (event.target !== grid) return;
		const mod = event.ctrlKey || event.metaKey;
		const k = event.key.toLowerCase();
		const page = Math.max(1, Math.floor(viewHeight / ROW) - 2);
		const { row, column } = head;
		if (event.key === 'ArrowUp') moveTo(mod ? 0 : row - 1, column, event.shiftKey);
		else if (event.key === 'ArrowDown') moveTo(mod ? shown : row + 1, column, event.shiftKey);
		else if (event.key === 'ArrowLeft') moveTo(row, mod ? 0 : column - 1, event.shiftKey);
		else if (event.key === 'ArrowRight') moveTo(row, mod ? columns.length : column + 1, event.shiftKey);
		else if (event.key === 'PageUp') moveTo(row - page, column, event.shiftKey);
		else if (event.key === 'PageDown') moveTo(row + page, column, event.shiftKey);
		else if (event.key === 'Home') moveTo(mod ? 0 : row, 0, event.shiftKey);
		else if (event.key === 'End') moveTo(mod ? shown : row, columns.length, event.shiftKey);
		else if (event.key === 'Tab' && !mod) moveTo(row, column + (event.shiftKey ? -1 : 1));
		else if ((event.key === 'Enter' || event.key === 'F2') && !mod) void begin();
		else if (event.key === 'Delete' || event.key === 'Backspace') void clear().catch(failed('Not changed'));
		else if (mod && k === 'c') void copy().catch(failed('Not copied'));
		else if (mod && k === 'z') event.shiftKey ? redo?.() : undo?.();
		else if (mod && k === 'y') redo?.();
		else if (mod && k === 'a') {
			anchor = { row: 0, column: 0 };
			head = { row: Math.max(0, shown - 1), column: columns.length - 1 };
		} else if (event.key.length === 1 && !mod && !event.altKey && canEdit(column)) void begin(event.key);
		else return;
		event.preventDefault();
		event.stopPropagation();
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
			void commit();
			if (event.key === 'Enter') moveTo(head.row + (event.shiftKey ? -1 : 1), head.column);
			else moveTo(head.row, head.column + (event.shiftKey ? -1 : 1));
		} else return;
		event.preventDefault();
		grid?.focus({ preventScroll: true });
	}
	const rowsWord = $derived(range.bottom > range.top ? t(`${(range.bottom - range.top + 1).toLocaleString(locale())} Rows`) : 'Row');
</script>

{#snippet item(text: string, run: () => void, disabled = false)}
	<ContextMenu.Item class="cc-menu-item" {disabled} onSelect={run}><span class="cc-menu-check"></span><span class="cc-menu-label">{text}</span></ContextMenu.Item>
{/snippet}

<ContextMenu.Root>
	<ContextMenu.Trigger class="cc-table-trigger">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="grid"
			role="grid"
			tabindex="0"
			aria-label={label}
			aria-rowcount={total}
			aria-colcount={columns.length}
			bind:this={grid}
			bind:clientWidth={viewWidth}
			bind:clientHeight={viewHeight}
			{@attach keepScroll}
			onscroll={() => ((scrollTop = grid!.scrollTop), (scrollLeft = grid!.scrollLeft))}
			onpointerdown={down}
			ondblclick={(e) => !(e.target as HTMLElement).closest('.head, .no, textarea') && void begin()}
			onkeydown={key}
		>
			<div class="head" role="row" style:width="{totalWidth}px">
				<div class="corner" role="columnheader"></div>
				{#each columnsShown as c (c)}
					{@const column = columns[c]!}
					<div class="title" role="columnheader" aria-colindex={c + 1} style:left="{edges[c]}px" style:width="{edges[c + 1]! - edges[c]!}px" title={column.type ? `${column.name} (${column.type})` : column.name}>
						<button type="button" tabindex="-1" disabled={!onsort} onclick={() => onsort?.(column.name)}>
							{#if column.primary}<KeyRound size={11} />{/if}<span>{column.name}</span>
							{#if sort?.column === column.name}{#if sort.descending}<ArrowDown size={12} />{:else}<ArrowUp size={12} />{/if}{/if}
						</button>
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div class="resize" onpointerdown={(e) => resize(e, c)} ondblclick={() => delete widths[column.name]}></div>
					</div>
				{/each}
			</div>
			<div class="body" style:width="{totalWidth}px" style:height="{shown * ROW}px">
				{#each Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i) as r (r)}
					{@const line = rowAt(r)}
					<div class="row" role="row" aria-rowindex={r + 1} style:top="{r * ROW}px">
						<div class="no" class:on={r >= range.top && r <= range.bottom} role="rowheader">{r + 1}</div>
						{#each columnsShown as c (c)}
							{@const cell = line?.cells[c]}
							{@const selected = r >= range.top && r <= range.bottom && c >= range.left && c <= range.right}
							<div class={['cell', cell?.type, { selected, active: r === head.row && c === head.column }]} role="gridcell" aria-colindex={c + 1} aria-selected={selected} style:left="{edges[c]}px" style:width="{edges[c + 1]! - edges[c]!}px">
								{#if editing?.row === r && editing.column === c}
									<textarea rows={Math.min(8, editing.text.split('\n').length)} aria-label="Cell" bind:this={input} bind:value={editing.text} onkeydown={editorKey} onblur={() => void commit()}></textarea>
								{:else if cell}{cell.text.length > 300 ? `${cell.text.slice(0, 300)}…` : cell.text}{/if}
							</div>
						{/each}
					</div>
				{/each}
			</div>
			{#if !total}<p>{empty}</p>{/if}
		</div>
	</ContextMenu.Trigger>
	<ContextMenu.Portal>
		<ContextMenu.Content class="cc-menu-content" onCloseAutoFocus={(e) => (e.preventDefault(), editing || grid?.focus({ preventScroll: true }))}>
			{@render item('Copy', () => void copy().catch(failed('Not copied')), !total)}
			{#if edit}
				{@render item('Edit Cell', () => void begin(), !total || !canEdit(head.column))}
				{@render item('Set to NULL', () => void clear().catch(failed('Not changed')), !total)}
			{/if}
			{#if remove}
				<ContextMenu.Separator class="cc-menu-separator" />
				{@render item(`Delete ${rowsWord}`, removeRows, !total)}
			{/if}
		</ContextMenu.Content>
	</ContextMenu.Portal>
</ContextMenu.Root>

<style>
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
		width: 64px;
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
	.title button {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 4px;
		min-width: 0;
		height: 100%;
		padding: 0;
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
	}
	.title button:enabled {
		cursor: pointer;
	}
	.title span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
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
	.cell.integer,
	.cell.real {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.cell.null,
	.cell.blob {
		color: var(--cc-fg-subtle);
		font-style: italic;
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
</style>
