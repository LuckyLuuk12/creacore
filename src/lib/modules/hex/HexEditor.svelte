<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Binary from '@lucide/svelte/icons/binary';
	import FileText from '@lucide/svelte/icons/file-text';
	import Redo from '@lucide/svelte/icons/redo-2';
	import Undo from '@lucide/svelte/icons/undo-2';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFile } from '#lib/app/editor-resolver.ts';
	import BigList from '#lib/components/ui/BigList.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { inField } from '#lib/modules/text-files/edits.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { READINGS, readOffset, readPattern, type HexModel, type Reading } from './hex-model.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as HexModel);
	const side = $derived(app.settings.get('hex.inspector'));
	const order = $derived(app.settings.get('hex.byteOrder'));

	let width = $state(800);
	/** As many as fit, in steps of eight. */
	const columns = $derived(Number(app.settings.get('hex.columns')) || (width < 370 ? 4 : width < 660 ? 8 : width < 1220 ? 16 : 32));
	const rows = $derived(Math.max(1, Math.ceil(model.size / columns)));
	const digits = $derived(Math.max(6, model.size.toString(16).length));

	let cursor = $state(0);
	let anchor = $state(0);
	/** Which half of the byte is typed next. */
	let half = $state(false);
	let inText = $state(false);
	const from = $derived(Math.min(cursor, anchor));
	const to = $derived(Math.max(cursor, anchor));
	let list = $state<BigList>();
	let visible = $state(20);

	const hex = (n: number, length = 2) => n.toString(16).toUpperCase().padStart(length, '0');
	const char = (b: number | undefined) => (b === undefined ? ' ' : b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : b > 0xa0 ? String.fromCharCode(b) : '·');
	const kind = (b: number | undefined) => (b === undefined ? '' : b === 0 ? 'zero' : b >= 0x20 && b < 0x7f ? 'print' : b > 0x7f ? 'high' : 'control');

	function go(at: number, extend = false, middle = false) {
		cursor = Math.max(0, Math.min(model.size - 1, at));
		if (!extend) anchor = cursor;
		half = false;
		list?.show(Math.floor(cursor / columns), middle);
	}
	function changed() {
		editor.document.dirty = model.dirty;
		app.documents.notifyContentChanged(editor.document);
	}
	function write(at: number, bytes: ArrayLike<number>, join = false) {
		if (model.readOnly) return void app.notifications.info('This file cannot be changed');
		model.write(at, bytes, join);
		changed();
	}
	function step(back: boolean) {
		const at = back ? model.undo() : model.redo();
		if (at === undefined) return;
		go(at);
		changed();
	}

	async function copy() {
		const length = Math.min(to - from + 1, 4 * 1024 * 1024);
		const bytes = await model.read(from, length);
		await navigator.clipboard.writeText(inText ? new TextDecoder().decode(bytes) : Array.from(bytes, (b) => hex(b)).join(' '));
		if (length < to - from + 1) app.notifications.info('Copied the first 4 MB');
	}
	async function paste() {
		const text = await navigator.clipboard.readText().catch(() => '');
		const bytes = readPattern(text, inText ? 'text' : 'hex');
		if (!bytes) return void (text && app.notifications.info('Only hexadecimal bytes such as 4D 5A can be pasted here', 'Click in the text column to paste text.'));
		write(from, bytes);
		anchor = from;
		cursor = Math.min(model.size - 1, from + bytes.length - 1);
	}

	function key(event: KeyboardEvent) {
		if (inField(event)) return;
		const lower = event.key.toLowerCase();
		if ((event.ctrlKey || event.metaKey) && !event.altKey) {
			if (lower === 'z') step(!event.shiftKey);
			else if (lower === 'y') step(false);
			else if (lower === 'c') void copy();
			else if (lower === 'v') void paste();
			else if (lower === 'a') ((anchor = 0), (cursor = model.size - 1));
			else if (lower === 'f') document.querySelector<HTMLInputElement>(`#hex-find-${CSS.escape(editor.viewId)} input`)?.focus();
			else if (lower === 'g') document.querySelector<HTMLInputElement>(`#hex-go-${CSS.escape(editor.viewId)}`)?.focus();
			else if (event.key === 'Home') go(0, event.shiftKey);
			else if (event.key === 'End') go(model.size - 1, event.shiftKey);
			else return;
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (event.altKey) return;
		const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns, PageUp: -columns * visible, PageDown: columns * visible, Home: -(cursor % columns), End: columns - 1 - (cursor % columns), Backspace: -1 };
		if (event.key in moves) {
			const next = cursor + moves[event.key]!;
			if (Math.abs(moves[event.key]!) !== columns || (next >= 0 && next < model.size)) go(next, event.shiftKey && event.key !== 'Backspace');
		} else if (event.key === 'Tab' && !event.shiftKey && !inText) inText = true;
		else if (event.key === 'Tab' && event.shiftKey && inText) inText = false;
		else if (event.key === 'Escape') anchor = cursor;
		else if (event.key === 'Delete') write(from, new Uint8Array(Math.min(to - from + 1, 1 << 20)));
		else if (event.key.length !== 1) return;
		else if (inText) {
			const bytes = new TextEncoder().encode(event.key);
			write(cursor, bytes);
			go(cursor + bytes.length);
		} else if (/^[\da-f]$/i.test(event.key)) {
			const digit = parseInt(event.key, 16);
			const now = model.byte(cursor);
			if (now === undefined) return;
			if (half) {
				write(cursor, [(now & 0xf0) | digit], true);
				go(cursor + 1);
			} else {
				write(cursor, [(digit << 4) | (now & 0x0f)]);
				anchor = cursor;
				half = !model.readOnly;
			}
		} else return;
		event.preventDefault();
		event.stopPropagation();
	}

	let dragging = false;
	const placeOf = (event: PointerEvent) => {
		const el = (document.elementFromPoint(event.clientX, event.clientY) ?? (event.target as Element)).closest<HTMLElement>('[data-at]');
		return el ? { at: Number(el.dataset.at), text: 'text' in el.dataset } : undefined;
	};
	function down(event: PointerEvent) {
		const place = placeOf(event);
		if (event.button !== 0 || !place) return;
		inText = place.text;
		cursor = place.at;
		if (!event.shiftKey) anchor = place.at;
		half = false;
		dragging = event.pointerType !== 'touch';
		list?.focus();
	}
	function move(event: PointerEvent) {
		if (!dragging) return;
		if (!(event.buttons & 1)) return void (dragging = false);
		const place = placeOf(event);
		if (place) cursor = place.at;
	}

	// ---- search ----
	let query = $state('');
	let as = $state<'auto' | 'hex' | 'text'>('auto');
	let searching = $state<number>();
	let stop: AbortController | undefined;
	async function find(back = false) {
		const pattern = readPattern(query, as);
		if (!pattern) return void (query && app.notifications.info('These are not hexadecimal bytes', 'Write them as 4D 5A or 0x4D5A.'));
		stop?.abort();
		const mine = (stop = new AbortController());
		const selected = to - from + 1 === pattern.length;
		searching = 0;
		try {
			const at = await model.find(pattern, back ? from : selected ? from + 1 : cursor, back, mine.signal, (part) => stop === mine && (searching = part));
			if (mine.signal.aborted) return;
			if (at === undefined) app.notifications.info('Not found');
			else {
				go(at, false, true);
				cursor = at + pattern.length - 1;
			}
		} catch (error) {
			app.reportError(error, 'Searching failed');
		} finally {
			if (stop === mine) searching = undefined;
		}
	}
	$effect(() => () => stop?.abort());
	let offset = $state('');
	function jump() {
		const at = readOffset(offset, cursor);
		if (at === undefined || at < 0 || at >= model.size) return void app.notifications.info(`There is no place "${offset}" in this file`, 'Write it as 1F0 (hexadecimal), #496 (decimal) or +10.');
		go(at, false, true);
		list?.focus();
	}

	// ---- inspector ----
	const little = $derived(order === 'little');
	const here = $derived.by(() => {
		void model.version;
		const bytes: number[] = [];
		for (let i = 0; i < 8 && from + i < model.size; i++) {
			const b = model.byte(from + i);
			if (b === undefined) break;
			bytes.push(b);
		}
		return new DataView(Uint8Array.from(bytes).buffer);
	});
	const value = (r: Reading) => (here.byteLength >= r.size ? r.read(here, little) : '');
	function set(r: Reading, field: HTMLInputElement) {
		if (field.value === value(r)) return;
		const view = new DataView(new ArrayBuffer(r.size));
		try {
			r.write!(view, field.value, little);
			write(from, new Uint8Array(view.buffer));
		} catch (error) {
			app.notifications.info(error instanceof SyntaxError ? 'This is not a whole number' : (error as Error).message);
			field.value = value(r);
		}
	}
	const sizeText = $derived(model.size < 1024 ? t(`${model.size} bytes`) : `${(model.size / 1024 ** Math.min(3, Math.floor(Math.log2(model.size) / 10))).toFixed(1)} ${['', 'KB', 'MB', 'GB'][Math.min(3, Math.floor(Math.log2(model.size) / 10))]}`);
</script>

<div class="hex">
	<HideableGroup group="hex.toolbar" label="Hex Toolbar">
		<div class="bar">
			<Hideable id="hex.history" label="Undo and Redo">
				<span class="group"><IconButton icon={Undo} size={15} label="Undo" shortcut="Ctrl+Z" onclick={() => step(true)} /><IconButton icon={Redo} size={15} label="Redo" shortcut="Ctrl+Y" onclick={() => step(false)} /></span>
			</Hideable>
			<Hideable id="hex.find" label="Find">
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<span class="group" id="hex-find-{editor.viewId}" onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), find(e.shiftKey))}>
					<SearchInput bind:value={query} placeholder="Find text or 4D 5A" label="Find" />
					<Select small label="Find as" bind:value={as} options={[{ value: 'auto', label: 'Text or bytes' }, { value: 'text', label: 'Text' }, { value: 'hex', label: 'Bytes' }]} />
					<IconButton icon={ArrowUp} size={14} label="Previous" shortcut="Shift+Enter" onclick={() => find(true)} />
					<IconButton icon={ArrowDown} size={14} label="Next" shortcut="Enter" onclick={() => find()} />
					{#if searching !== undefined}<button type="button" class="link" onclick={() => ((searching = undefined), stop?.abort())}>{Math.round(searching * 100)}% · Stop</button>{/if}
				</span>
			</Hideable>
			<Hideable id="hex.goto" label="Go to Offset">
				<input class="offset" id="hex-go-{editor.viewId}" placeholder="Go to offset" aria-label="Go to offset" title="1F0 (hexadecimal), #496 (decimal) or +10 (Ctrl+G)" bind:value={offset} onkeydown={(e) => e.key === 'Enter' && jump()} />
			</Hideable>
			<span class="space"></span>
			<Hideable id="hex.text" label="Open as Text">
				<IconButton icon={FileText} size={15} label="Open as Text" onclick={() => openFile(app, model.path, 'text.file')} />
			</Hideable>
			<IconButton icon={Binary} size={15} label="Values at the Cursor" active={side} onclick={() => app.settings.set('hex.inspector', !side)} />
		</div>
	</HideableGroup>
	{#if model.error}<div class="error">{model.error}</div>{/if}
	<div class="main">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="bytes" bind:clientWidth={width} onpointerdown={down} onpointermove={move} onpointerup={() => (dragging = false)}>
			{#if model.size}
				<BigList bind:this={list} bind:visible count={rows} rowHeight={20} label="Bytes" onkeydown={key}>
					{#snippet row(r)}
						{@const start = r * columns}
						{@const length = Math.min(columns, model.size - start)}
						{#key model.version}
							<div class="row">
								<span class="address">{hex(start, digits)}</span>
								<span class="cells">
									{#each { length } as _, i (i)}
										{@const at = start + i}
										{@const b = model.byte(at)}
										<span class="cell {kind(b)}" class:gap={i % 8 === 7} class:selected={at >= from && at <= to} class:cursor={at === cursor && !inText} class:half={half && at === cursor} class:edited={model.edits.has(at)} data-at={at}>{b === undefined ? '··' : hex(b)}</span>
									{/each}
									{#each { length: columns - length } as _, i (i)}<span class="cell" class:gap={(length + i) % 8 === 7}></span>{/each}
								</span>
								<span class="chars">{#each { length } as _, i (i)}{@const at = start + i}{@const b = model.byte(at)}<span class="char {kind(b)}" class:selected={at >= from && at <= to} class:cursor={at === cursor && inText} class:edited={model.edits.has(at)} data-at={at} data-text>{char(b)}</span>{/each}</span>
							</div>
						{/key}
					{/snippet}
				</BigList>
			{:else}<p class="empty">This file is empty.</p>{/if}
		</div>
		{#if side && model.size}
			<aside aria-label="Values at the Cursor">
				<Select small label="Byte order" value={order} onchange={(v) => app.settings.set('hex.byteOrder', v as 'little')} options={[{ value: 'little', label: 'Little endian' }, { value: 'big', label: 'Big endian' }]} />
				<dl>
					{#each READINGS as r (r.id)}
						<dt>{r.label}</dt>
						<dd>{#if r.write && !model.readOnly && here.byteLength >= r.size}<input aria-label={r.label} value={value(r)} onchange={(e) => set(r, e.currentTarget)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />{:else}{value(r) || '-'}{/if}</dd>
					{/each}
				</dl>
			</aside>
		{/if}
	</div>
	<footer>
		<span>Offset {hex(cursor)} ({cursor})</span>
		{#if to > from}<span>{to - from + 1} bytes selected</span>{/if}
		<span class="space"></span>
		{#if model.readOnly}<span>Read only</span>{/if}
		<span>{sizeText}</span>
	</footer>
</div>

<style>
	.hex {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	.bar,
	footer {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 4px 8px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-xs);
	}
	footer {
		border-top: var(--cc-border-width) solid var(--cc-border);
		border-bottom: none;
		color: var(--cc-fg-subtle);
	}
	.group {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.space {
		flex: 1;
	}
	.offset {
		width: 100px;
		height: 24px;
		padding: 0 6px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
	}
	.link {
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
	}
	.error {
		padding: 6px 10px;
		background: color-mix(in srgb, var(--cc-danger) 14%, transparent);
		font-size: var(--cc-font-size-xs);
	}
	.main {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.bytes {
		flex: 1;
		min-width: 0;
		font-family: var(--cc-font-mono);
		font-size: 13px;
		user-select: none;
	}
	.row {
		display: flex;
		align-items: center;
		height: 20px;
		padding: 0 12px;
		line-height: 20px;
		white-space: pre;
	}
	.address {
		margin-right: 16px;
		color: var(--cc-fg-subtle);
	}
	.cells {
		margin-right: 12px;
	}
	.cell {
		display: inline-block;
		width: 24px;
		text-align: center;
	}
	.cell.gap {
		margin-right: 8px;
	}
	.char {
		display: inline-block;
		width: 9px;
		text-align: center;
	}
	.zero {
		color: color-mix(in srgb, var(--cc-fg-subtle) 60%, transparent);
	}
	.control {
		color: var(--cc-syntax-keyword);
	}
	.high {
		color: var(--cc-syntax-number);
	}
	.char.control,
	.char.zero {
		opacity: 0.6;
	}
	.edited {
		color: var(--cc-danger);
		font-weight: var(--cc-font-weight-semibold);
	}
	.selected {
		background: color-mix(in srgb, var(--cc-accent) 28%, transparent);
	}
	.cursor {
		outline: 1.5px solid var(--cc-accent);
		outline-offset: -1.5px;
	}
	.cursor.half {
		background: linear-gradient(90deg, transparent 50%, color-mix(in srgb, var(--cc-accent) 60%, transparent) 50%);
	}
	aside {
		flex: none;
		width: 220px;
		padding: 8px;
		overflow: auto;
		border-left: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-xs);
	}
	dl {
		margin: 8px 0 0;
	}
	dt {
		color: var(--cc-fg-subtle);
	}
	dd {
		min-height: 20px;
		margin: 0 0 6px;
		font-family: var(--cc-font-mono);
		overflow-wrap: anywhere;
		user-select: text;
	}
	dd input {
		width: 100%;
		box-sizing: border-box;
		padding: 1px 4px;
		border: 1px solid transparent;
		border-radius: 3px;
		background: none;
		color: var(--cc-fg);
		font: inherit;
	}
	dd input:hover,
	dd input:focus {
		border-color: var(--cc-border-strong);
		background: var(--cc-bg-elevated);
	}
	.empty {
		padding: 16px;
		color: var(--cc-fg-subtle);
	}
	@media (max-width: 640px) {
		.main {
			flex-direction: column;
		}
		aside {
			width: auto;
			max-height: 35%;
			border-top: var(--cc-border-width) solid var(--cc-border);
			border-left: none;
		}
	}
</style>
