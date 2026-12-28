<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import ArrowDownToLine from '@lucide/svelte/icons/arrow-down-to-line';
	import Clock from '@lucide/svelte/icons/clock';
	import Copy from '@lucide/svelte/icons/copy';
	import FileText from '@lucide/svelte/icons/file-text';
	import Regex from '@lucide/svelte/icons/regex';
	import { tick, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFile } from '#lib/app/editor-resolver.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import BigList from '#lib/components/ui/BigList.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import { ansiRuns, plainText } from '#lib/modules/text-files/ansi.ts';
	import { inField } from '#lib/modules/text-files/edits.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { LogModel } from './index';
	import { isFilter, LEVELS, LineIndex, readStamp, type Filter } from './lines';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as LogModel);

	let index = $state.raw<LineIndex>();
	let count = $state(0);
	/** Goes up when lines came or changed. */
	let version = $state(0);
	let busy = $state<number>();
	let error = $state<string>();
	let follow = $state(app.settings.get('log.follow'));
	let list = $state<BigList>();
	let atEnd = $state(true);
	let visible = $state(20);

	// ---- reading ----
	let working = false;
	let gone: AbortController | undefined;
	async function update(first = false) {
		if (!index || working) return;
		const mine = index;
		const signal = gone!.signal;
		working = true;
		const slow = setTimeout(() => (busy = 0), 200);
		try {
			const before = mine.size;
			const same = await mine.update((part) => {
				if (busy !== undefined) busy = part;
				if (first && mine === index) count = mine.count;
			}, signal);
			error = undefined;
			if (signal.aborted) return;
			if (mine.size !== before || !same) {
				count = mine.count;
				version++;
				if (filtering) void filter(same ? undefined : 0);
				await tick();
				if (follow || first) list?.[follow ? 'toEnd' : 'focus']();
			}
		} catch (e) {
			if (!signal.aborted) error = nativeErrorMessage(e);
		} finally {
			clearTimeout(slow);
			if (mine === index) [busy, working] = [undefined, false];
		}
	}
	$effect(() => {
		const { source } = model;
		gone = new AbortController();
		untrack(() => {
			index = new LineIndex(source);
			working = false;
			count = 0;
			void update(true);
		});
		return () => gone?.abort();
	});
	// Looks once a second whether the file grew, as long as somebody can see it.
	$effect(() => {
		if (!editor.visible || model.fixed) return;
		const timer = setInterval(() => !document.hidden && void update(), 1000);
		return () => clearInterval(timer);
	});

	// ---- filter ----
	let query = $state('');
	let regex = $state(false);
	let levels = $state(LEVELS.map(() => true));
	let times = $state(false);
	let from = $state('');
	let until = $state('');
	const pattern = $derived.by((): RegExp | null | undefined => {
		if (!query) return undefined;
		try {
			return new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), query === query.toLowerCase() ? 'gi' : 'g');
		} catch {
			return null;
		}
	});
	const what = $derived.by((): Filter => {
		const p = pattern;
		// Searching for a line starts from its begin each time.
		const test = p ? (line: string) => ((p.lastIndex = 0), p.test(line.includes('\x1b') ? plainText(line) : line)) : undefined;
		return { levels: [...levels], test, from: times ? readStamp(from) : undefined, until: times ? readStamp(until) : undefined };
	});
	const filtering = $derived(isFilter(what));
	let found = $state.raw<number[]>([]);
	let filtered = $state<number>();
	let done = 0;
	let run: AbortController | undefined;
	async function filter(start = done) {
		run?.abort();
		const mine = (run = new AbortController());
		if (!index) return;
		// The last line can have grown since.
		start = Math.max(0, start - 1);
		let lines = start ? found.filter((l) => l < start) : [];
		const end = index.count;
		if (!start) list?.show(0);
		filtered = 0;
		try {
			await index.filter(what, start, (more, part) => {
				lines = lines.concat(more);
				found = lines;
				filtered = part;
			}, mine.signal);
			if (mine.signal.aborted) return;
			found = lines;
			done = end;
			await tick();
			if (follow) list?.toEnd();
		} catch (e) {
			if (!mine.signal.aborted) error = nativeErrorMessage(e);
		} finally {
			if (run === mine) filtered = undefined;
		}
	}
	$effect(() => {
		void what;
		if (!filtering) return void run?.abort();
		const timer = setTimeout(() => untrack(() => void filter(0)), 200);
		return () => clearTimeout(timer);
	});
	$effect(() => () => run?.abort());

	const rows = $derived(filtering ? found.length : count);
	const lineAt = (row: number) => (filtering ? found[row]! : row);

	// ---- lines ----
	let current = $state<number>();
	let anchor = $state<number>();
	const text = (line: number) => {
		void version;
		return index?.text(line, () => version++);
	};
	/** Colours that programs print, and what is searched for. */
	function pieces(line: string): { text: string; style: string; hit?: boolean }[] {
		if (line.includes('\x1b')) return ansiRuns(line);
		const cut = line.length > 2000 ? `${line.slice(0, 2000)}…` : line;
		if (!pattern) return [{ text: cut, style: '' }];
		const out: { text: string; style: string; hit?: boolean }[] = [];
		let at = 0;
		// Testing lines leaves it somewhere else.
		pattern.lastIndex = 0;
		for (const m of cut.matchAll(pattern)) {
			if (!m[0]) continue;
			if (m.index > at) out.push({ text: cut.slice(at, m.index), style: '' });
			out.push({ text: m[0], style: '', hit: true });
			at = m.index + m[0].length;
		}
		out.push({ text: cut.slice(at), style: '' });
		return out;
	}
	const gutter = $derived(String(Math.max(count, 1)).length);
	const inside = (line: number) => current !== undefined && line >= Math.min(current, anchor ?? current) && line <= Math.max(current, anchor ?? current);

	function pick(line: number, extend: boolean) {
		current = line;
		if (!extend || anchor === undefined) anchor = line;
		list?.focus();
	}
	/** All lines again, with this one in the middle. */
	async function around(line: number) {
		query = from = until = '';
		times = false;
		levels = LEVELS.map(() => true);
		follow = false;
		pick(line, false);
		await tick();
		list?.show(line, true);
	}
	async function copy() {
		if (!index || current === undefined) return;
		const [a, b] = [Math.min(current, anchor ?? current), Math.max(current, anchor ?? current)];
		let lines = filtering ? found.filter((l) => l >= a && l <= b) : Array.from({ length: Math.min(b - a + 1, 20_001) }, (_, i) => a + i);
		if (lines.length > 20_000) {
			lines = lines.slice(0, 20_000);
			app.notifications.info('Copied the first 20,000 lines');
		}
		await navigator.clipboard.writeText((await index.textOf(lines)).map(plainText).join('\n'));
	}
	function key(event: KeyboardEvent) {
		if (inField(event)) return;
		const row = current === undefined ? 0 : filtering ? found.findIndex((l) => l >= current!) : current;
		const go = (to: number) => {
			const next = Math.max(0, Math.min(rows - 1, to));
			if (rows) pick(lineAt(next), event.shiftKey);
			list?.show(next);
		};
		if (event.ctrlKey || event.metaKey) {
			const lower = event.key.toLowerCase();
			if (lower === 'c' && !getSelection()?.toString()) void copy();
			else if (lower === 'f') document.querySelector<HTMLInputElement>(`#log-find-${CSS.escape(editor.viewId)} input`)?.focus();
			else if (event.key === 'Home') ((follow = false), go(0));
			else if (event.key === 'End') go(rows - 1);
			else return;
		} else if (event.altKey) return;
		else if (event.key === 'ArrowDown') go(row + 1);
		else if (event.key === 'ArrowUp') go(row - 1);
		else if (event.key === 'PageDown') go(row + visible);
		else if (event.key === 'PageUp') go(row - visible);
		else if (event.key === 'Home') go(0);
		else if (event.key === 'End') go(rows - 1);
		else if (event.key === 'Enter' && filtering && current !== undefined) void around(current);
		else return;
		event.preventDefault();
		event.stopPropagation();
	}
	/** Scrolling back stops following; at the end it goes on. */
	function wheel(event: WheelEvent) {
		if (event.deltaY < 0) follow = false;
		else if (atEnd && !model.fixed) follow = true;
	}
	const show = (level: number) => {
		// Alone when all were shown; otherwise on or off.
		levels = levels.every(Boolean) ? levels.map((_, i) => i === level) : levels.map((on, i) => (i === level ? !on : on));
		if (!levels.some(Boolean)) levels = LEVELS.map(() => true);
	};
</script>

<div class="log">
	<HideableGroup group="log.toolbar" label="Log Toolbar">
		<div class="bar">
			<Hideable id="log.find" label="Filter Text">
				<span class="group" id="log-find-{editor.viewId}">
					<SearchInput bind:value={query} placeholder="Show lines with…" label="Show lines with" />
					<IconButton icon={Regex} size={14} label="Regular Expression" active={regex} onclick={() => (regex = !regex)} />
				</span>
			</Hideable>
			<Hideable id="log.levels" label="Levels">
				<span class="group levels" role="group" aria-label="Levels">
					{#each [5, 4, 3, 2, 1, 0] as level (level)}<button type="button" class="level l{level}" aria-pressed={levels[level]} onclick={() => show(level)}>{LEVELS[level]}</button>{/each}
				</span>
			</Hideable>
			<Hideable id="log.time" label="Filter Time">
				<span class="group">
					<IconButton icon={Clock} size={14} label="Filter by Time" active={times} onclick={() => (times = !times)} />
					{#if times}
						<input aria-label="From" placeholder="From 14:30" title="14:30, 2026-01-31 or 2026-01-31 14:30" class:wrong={from && !readStamp(from)} bind:value={from} />
						<input aria-label="Until" placeholder="Until 15:00" title="14:30, 2026-01-31 or 2026-01-31 14:30" class:wrong={until && !readStamp(until)} bind:value={until} />
					{/if}
				</span>
			</Hideable>
			<span class="space"></span>
			{#if !model.fixed}
				<Hideable id="log.follow" label="Follow">
					<IconButton icon={ArrowDownToLine} size={14} label="Follow New Lines" text="Follow" display="both" active={follow} onclick={() => ((follow = !follow), follow && list?.toEnd())} />
				</Hideable>
			{/if}
			<Hideable id="log.copy" label="Copy">
				<IconButton icon={Copy} size={14} label="Copy Selected Lines" shortcut="Ctrl+C" disabled={current === undefined} onclick={copy} />
			</Hideable>
			{#if !model.fixed}
				<Hideable id="log.text" label="Open as Text">
					<IconButton icon={FileText} size={14} label="Open as Text" onclick={() => openFile(app, model.path, 'text.file')} />
				</Hideable>
			{/if}
		</div>
	</HideableGroup>
	{#if error}<div class="error">{error}</div>{/if}
	{#if pattern === null}<div class="error">This regular expression is not complete.</div>{/if}
	<div class="lines" onwheel={wheel}>
		<BigList bind:this={list} bind:atEnd bind:visible count={rows} rowHeight={19} label="Lines" onkeydown={key}>
			{#snippet row(r)}
				{@const line = lineAt(r)}
				{#if line !== undefined}
					{@const shown = text(line)}
					<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
					<div class="line l{version >= 0 && index?.level(line)}" class:selected={inside(line)} onclick={(e) => pick(line, e.shiftKey)}>
						<button type="button" class="number" tabindex="-1" style:width="{gutter + 1}ch" title={filtering ? 'Show with the lines around it' : undefined} onclick={() => filtering && around(line)}>{line + 1}</button>
						<span class="text">{#each pieces(shown ?? '') as p, i (i)}{#if p.hit}<mark>{p.text}</mark>{:else if p.style}<span style={p.style}>{p.text}</span>{:else}{p.text}{/if}{/each}</span>
					</div>
				{/if}
			{/snippet}
		</BigList>
		{#if !rows && busy === undefined && filtered === undefined && !error}<p class="none">{count ? 'No line passes the filter.' : 'This log is empty.'}</p>{/if}
	</div>
	<footer>
		<span>{filtering ? `${found.length.toLocaleString(locale())} of ${count.toLocaleString(locale())}` : count.toLocaleString(locale())} lines</span>
		{#if busy !== undefined}<span>Reading {Math.round(busy * 100)}%</span>{:else if filtered !== undefined}<span>Filtering {Math.round(filtered * 100)}%</span>{/if}
		<span class="space"></span>
		{#if filtering}<span>Click a line number to see the lines around it</span>{/if}
	</footer>
</div>

<style>
	.log {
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
		gap: 3px;
	}
	.space {
		flex: 1;
	}
	.group input {
		width: 130px;
		height: 24px;
		padding: 0 6px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
	}
	.group input.wrong {
		border-color: var(--cc-danger);
	}
	.level {
		height: 22px;
		padding: 0 7px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: 11px;
		background: none;
		color: var(--cc-fg-subtle);
		font: inherit;
		opacity: 0.6;
	}
	.level[aria-pressed='true'] {
		background: var(--cc-bg-elevated);
		color: var(--tone, var(--cc-fg));
		opacity: 1;
	}
	.l5 {
		--tone: var(--cc-danger);
	}
	.l4 {
		--tone: var(--cc-warning);
	}
	.l2,
	.l1 {
		--tone: var(--cc-fg-subtle);
	}
	.error {
		padding: 6px 10px;
		background: color-mix(in srgb, var(--cc-danger) 14%, transparent);
		font-size: var(--cc-font-size-xs);
	}
	.lines {
		position: relative;
		flex: 1;
		min-height: 0;
		font-family: var(--cc-font-mono);
		font-size: 12.5px;
	}
	.line {
		display: flex;
		height: 19px;
		padding-right: 16px;
		line-height: 19px;
		white-space: pre;
		cursor: text;
	}
	.line.l5 {
		background: color-mix(in srgb, var(--cc-danger) 10%, transparent);
	}
	.line .text {
		color: var(--tone, var(--cc-fg));
		tab-size: 4;
		user-select: text;
	}
	.line.selected {
		background: color-mix(in srgb, var(--cc-accent) 22%, transparent);
	}
	.number {
		position: sticky;
		left: 0;
		flex: none;
		box-sizing: content-box;
		margin-right: 10px;
		padding: 0 6px 0 8px;
		border: none;
		background: var(--cc-bg-editor);
		color: var(--cc-fg-subtle);
		font: inherit;
		text-align: right;
		user-select: none;
	}
	mark {
		border-radius: 2px;
		background: color-mix(in srgb, var(--cc-warning) 45%, transparent);
		color: inherit;
	}
	.none {
		position: absolute;
		top: 0;
		padding: 8px 16px;
		color: var(--cc-fg-subtle);
		font-family: var(--cc-font-ui);
	}
</style>
