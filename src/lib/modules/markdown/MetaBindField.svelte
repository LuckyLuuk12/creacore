<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import type { NoteBindings } from './bindings.svelte';
	import {
		arg,
		argValue,
		display,
		evaluate,
		literal,
		options,
		parseBindTarget,
		parseDeclaration,
		type ButtonConfig,
		type Declaration,
		type InputDeclaration,
		type ViewDeclaration
	} from './meta-bind';
	import { renderInline } from './render';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import TimeField from '#lib/components/ui/TimeField.svelte';

	/**
	 * One Meta Bind field: an input bound to a property, a view of values,
	 * or a button. Unknown or broken syntax shows as a small error, the way
	 * Meta Bind does, instead of breaking the note.
	 */
	interface Props {
		/** The declaration (`INPUT[...]`, `VIEW[...]`, `BUTTON[...]`), or a button's YAML. */
		source: string;
		button?: ButtonConfig;
		bindings: NoteBindings;
		/** Buttons of the note by id, for `BUTTON[id]`. */
		buttons: Map<string, ButtonConfig>;
		readOnly: boolean;
		/** Opens a link from a button or a link view. */
		onopen: (link: string) => void;
		/** Makes HTML from a view's markdown safe to show. */
		sanitize: (html: string) => string;
		onnotice: (title: string, message: string) => void;
	}

	let { source, button, bindings, buttons, readOnly, onopen, sanitize, onnotice }: Props = $props();

	const decl = $derived<Declaration | { kind: 'error'; message: string }>(button ? { kind: 'button', ids: [] } : parseDeclaration(source));

	// ---- inputs --------------------------------------------------------------------

	/** Value of an input without a bind target (it lives only while the note is shown). */
	let local = $state<unknown>(undefined);

	function current(d: InputDeclaration): unknown {
		const v = d.target ? bindings.get(d.target) : local;
		if (v !== undefined && v !== null) return v;
		const fallback = argValue(d.args, 'defaultValue');
		return fallback === undefined ? undefined : literal(fallback);
	}

	function set(d: InputDeclaration, value: unknown) {
		if (readOnly) {
			onnotice('This note cannot be changed', 'It is read-only.');
			return;
		}
		if (d.target) void bindings.set(d.target, value);
		else local = value;
	}

	const num = (v: string | undefined, fallback: number) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? fallback : Number(v));

	/** Text fields write a moment after typing stops, so each key is not a separate change. */
	let draft = $state<string>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	function typed(d: InputDeclaration, text: string, asNumber = false) {
		draft = text;
		clearTimeout(timer);
		timer = setTimeout(() => commitDraft(d, asNumber), 400);
	}
	function commitDraft(d: InputDeclaration, asNumber = false) {
		clearTimeout(timer);
		if (draft === undefined) return;
		const text = draft;
		draft = undefined;
		if (asNumber) {
			if (text.trim() === '') set(d, null);
			else if (!Number.isNaN(Number(text))) set(d, Number(text));
		} else set(d, text);
	}

	const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
	let adding = $state('');

	function toggleOption(d: InputDeclaration, value: unknown) {
		const list = asList(current(d));
		const has = list.some((x) => x === value);
		set(d, has ? list.filter((x) => x !== value) : [...list, value]);
	}

	const KNOWN = new Set([
		'toggle',
		'slider',
		'text',
		'textarea',
		'number',
		'date',
		'datepicker',
		'time',
		'datetime',
		'inlineselect',
		'select',
		'multiselect',
		'suggester',
		'imagesuggester',
		'list',
		'inlinelist',
		'progressbar',
		'editor',
		'listsuggester'
	]);

	// ---- views ---------------------------------------------------------------------

	const view = $derived.by(() => {
		if (decl.kind !== 'view') return undefined;
		return computeView(decl);
	});

	function computeView(d: ViewDeclaration): { text?: string; html?: string; link?: string; image?: string; error?: string } {
		const values = d.parts.map((p) => (typeof p === 'string' ? p : bindings.get(p)));
		try {
			if (d.viewType === 'math') {
				const vars: Record<string, unknown> = {};
				const expression = d.parts.map((p, i) => (typeof p === 'string' ? p : ((vars[`__v${i}`] = values[i]), `__v${i}`))).join('');
				return { text: display(evaluate(expression, vars)) };
			}
			const text = values.map(display).join('');
			if (d.viewType === 'link') return { link: text };
			if (d.viewType === 'image') return { image: text };
			if (arg(d.args, 'renderMarkdown')) return { html: sanitize(renderInline(text)) };
			return { text };
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
	}

	// ---- buttons -------------------------------------------------------------------

	const buttonList = $derived.by((): (ButtonConfig | string)[] => {
		if (button) return [button];
		if (decl.kind !== 'button') return [];
		return decl.ids.map((id) => buttons.get(id) ?? id);
	});

	async function press(config: ButtonConfig) {
		for (const action of config.actions) {
			if (action.type === 'updateMetadata' && action.bindTarget) {
				const target = parseBindTarget(action.bindTarget);
				let value = action.value;
				if (action.evaluate) {
					try {
						value = evaluate(String(action.value ?? ''), { x: bindings.get(target) });
					} catch (error) {
						onnotice(`Button "${config.label}" failed`, error instanceof Error ? error.message : String(error));
						return;
					}
				}
				if (readOnly) return onnotice('This note cannot be changed', 'It is read-only.');
				await bindings.set(target, value);
			} else if (action.type === 'open' && action.link) {
				onopen(action.link);
			} else if (action.type === 'sleep') {
				await new Promise((r) => setTimeout(r, Number((action as { ms?: unknown }).ms) || 0));
			} else {
				onnotice(`Button "${config.label}"`, `The "${action.type}" action needs Obsidian; CreaCore runs updateMetadata, open and sleep.`);
				return;
			}
		}
	}
</script>

{#if decl.kind === 'error'}
	<span class="mb-error" title={source}>Meta Bind: {decl.message}</span>
{:else if decl.kind === 'input'}
	{@const d = decl}
	{@const type = d.type.toLowerCase()}
	{@const value = current(d)}
	{@const title = argValue(d.args, 'title')}
	<span class="mb-input mb-{type}" class:block={['select', 'multiselect', 'list', 'textarea', 'editor'].includes(type)}>
		{#if !KNOWN.has(type)}
			<span class="mb-error" title={source}>Meta Bind: "{d.type}" inputs are not supported (templates neither)</span>
		{:else if type === 'toggle'}
			{@const on = literal(argValue(d.args, 'onValue') ?? 'true')}
			{@const off = literal(argValue(d.args, 'offValue') ?? 'false')}
			<label class="switch">
				<input type="checkbox" checked={value === on || (on === true && value === 'true')} onchange={(e) => set(d, e.currentTarget.checked ? on : off)} />
				<span></span>
			</label>
		{:else if type === 'slider'}
			{@const min = num(argValue(d.args, 'minValue'), 0)}
			{@const max = num(argValue(d.args, 'maxValue'), 100)}
			{#if arg(d.args, 'addLabels')}<span class="label">{min}</span>{/if}
			<input
				type="range"
				{min}
				{max}
				step={num(argValue(d.args, 'stepSize'), 1)}
				value={typeof value === 'number' ? value : num(String(value ?? ''), min)}
				oninput={(e) => set(d, Number(e.currentTarget.value))}
			/>
			{#if arg(d.args, 'addLabels')}<span class="label">{max}</span>{/if}
			<span class="value">{display(value ?? min)}</span>
		{:else if type === 'text'}
			<input
				type="text"
				placeholder={argValue(d.args, 'placeholder') ?? ''}
				value={draft ?? display(value)}
				oninput={(e) => typed(d, e.currentTarget.value)}
				onblur={() => commitDraft(d)}
				onkeydown={(e) => e.key === 'Enter' && commitDraft(d)}
			/>
		{:else if type === 'textarea' || type === 'editor'}
			<textarea
				rows="4"
				placeholder={argValue(d.args, 'placeholder') ?? ''}
				value={draft ?? display(value)}
				oninput={(e) => typed(d, e.currentTarget.value)}
				onblur={() => commitDraft(d)}
			></textarea>
		{:else if type === 'number'}
			<input
				type="number"
				placeholder={argValue(d.args, 'placeholder') ?? ''}
				value={draft ?? display(value)}
				oninput={(e) => typed(d, e.currentTarget.value, true)}
				onblur={() => commitDraft(d, true)}
			/>
		{:else if type === 'date' || type === 'datepicker'}
			<DatePicker value={display(value).slice(0, 10) || undefined} disabled={readOnly} onchange={(day) => set(d, day ?? null)} />
		{:else if type === 'time'}
			<TimeField value={display(value)} disabled={readOnly} onchange={(time) => set(d, time ?? null)} />
		{:else if type === 'datetime'}
			{@const [day, time] = display(value).slice(0, 16).split(/[T ]/)}
			<DatePicker value={day || undefined} disabled={readOnly} onchange={(next) => set(d, next ? `${next}T${time || '00:00'}` : null)} />
			<TimeField value={time} disabled={readOnly || !day} onchange={(next) => set(d, `${day}T${next ?? '00:00'}`)} />
		{:else if type === 'inlineselect' || type === 'suggester' || type === 'imagesuggester'}
			{@const opts = options(d.args)}
			<Select
				value={String(value ?? '')}
				options={[...(opts.some((o) => String(o.value) === String(value ?? '')) ? [] : [{ value: String(value ?? ''), label: display(value) }]), ...opts.map((o) => ({ value: String(o.value), label: o.label }))]}
				onchange={(v) => set(d, opts.find((o) => String(o.value) === v)?.value ?? v)}
			/>
		{:else if type === 'select' || type === 'multiselect'}
			{@const multi = type === 'multiselect'}
			{#if title}<span class="title">{title}</span>{/if}
			<span class="options">
				{#each options(d.args) as o, i (i)}
					{@const chosen = multi ? asList(value).some((x) => x === o.value) : value === o.value}
					<button type="button" class:chosen onclick={() => (multi ? toggleOption(d, o.value) : set(d, o.value))}>
						{#if multi}<input type="checkbox" checked={chosen} tabindex="-1" />{/if}{o.label}
					</button>
				{/each}
			</span>
		{:else if type === 'list' || type === 'inlinelist' || type === 'listsuggester'}
			{#if title}<span class="title">{title}</span>{/if}
			<span class="list">
				{#each asList(value) as item, i (i)}
					<span class="chip">
						{display(item)}
						<button type="button" title="Remove" onclick={() => set(d, asList(value).filter((_, j) => j !== i))}><X size={11} /></button>
					</span>
				{/each}
				<input
					type="text"
					placeholder={argValue(d.args, 'placeholder') ?? 'Add…'}
					bind:value={adding}
					onkeydown={(e) => {
						if (e.key === 'Enter' && adding.trim()) {
							set(d, [...asList(value), adding.trim()]);
							adding = '';
						}
					}}
				/>
			</span>
		{:else if type === 'progressbar'}
			{@const min = num(argValue(d.args, 'minValue'), 0)}
			{@const max = num(argValue(d.args, 'maxValue'), 100)}
			{@const n = typeof value === 'number' ? value : num(String(value ?? ''), min)}
			<button
				type="button"
				class="progress"
				title="Click to set"
				onclick={(e) => {
					const box = e.currentTarget.getBoundingClientRect();
					const step = num(argValue(d.args, 'stepSize'), 1);
					const raw = min + ((e.clientX - box.left) / box.width) * (max - min);
					set(d, Math.min(max, Math.max(min, Math.round(raw / step) * step)));
				}}
			>
				<span style:width="{Math.max(0, Math.min(1, (n - min) / (max - min || 1))) * 100}%"></span>
				<b>{display(n)} / {max}</b>
			</button>
		{/if}
	</span>
{:else if decl.kind === 'view' && view}
	{#if view.error}
		<span class="mb-error" title={source}>Meta Bind: {view.error}</span>
	{:else if view.html !== undefined}
		<span class="mb-view">{@html view.html}</span>
	{:else if view.link !== undefined}
		<a class="internal-link mb-view" href={view.link} onclick={(e) => (e.preventDefault(), onopen(view.link!.replace(/^\[\[|\]\]$/g, '')))}>{view.link}</a>
	{:else if view.image !== undefined}
		<img class="mb-view embed-image" data-src={view.image.replace(/^!?\[\[|\]\]$/g, '')} alt="" />
	{:else}
		<span class="mb-view">{view.text}</span>
	{/if}
{:else if decl.kind === 'button'}
	{#each buttonList as b, i (i)}
		{#if typeof b === 'string'}
			<span class="mb-error">Meta Bind: no button with id "{b}" in this note</span>
		{:else if !b.hidden || !button}
			<button type="button" class="mb-button {b.style}" title={b.tooltip} style={b.cssStyle} onclick={() => press(b)}>{b.label}</button>
		{/if}
	{/each}
{/if}

<style>
	.mb-input {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		vertical-align: middle;
		max-width: 100%;
	}

	.mb-input.block {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		margin: 4px 0;
	}

	input[type='text'],
	input[type='number'],
	textarea {
		font: inherit;
		color: var(--cc-fg);
		background: var(--cc-bg-input);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		padding: 2px 6px;
	}

	textarea {
		width: 100%;
		box-sizing: border-box;
		resize: vertical;
	}

	input[type='range'] {
		accent-color: var(--cc-accent);
		width: 160px;
	}

	.label,
	.value,
	.title {
		color: var(--cc-fg-muted);
		font-size: 0.9em;
	}

	.title {
		font-weight: 600;
	}

	.switch {
		position: relative;
		display: inline-block;
		width: 32px;
		height: 18px;
	}

	.switch input {
		position: absolute;
		opacity: 0;
		inset: 0;
		margin: 0;
		cursor: pointer;
		z-index: 1;
	}

	.switch span {
		position: absolute;
		inset: 0;
		border-radius: 9px;
		background: var(--cc-bg-input);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		transition: background 0.15s;
	}

	.switch span::after {
		content: '';
		position: absolute;
		top: 2px;
		left: 2px;
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--cc-fg-muted);
		transition: transform 0.15s;
	}

	.switch input:checked + span {
		background: var(--cc-accent);
		border-color: var(--cc-accent);
	}

	.switch input:checked + span::after {
		transform: translateX(14px);
		background: var(--cc-fg-on-accent);
	}

	.options {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.options button {
		display: flex;
		align-items: center;
		gap: 6px;
		text-align: left;
		padding: 3px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}

	.options button.chosen {
		border-color: var(--cc-accent);
		background: color-mix(in srgb, var(--cc-accent) 18%, transparent);
	}

	.list {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		padding: 1px 4px 1px 8px;
		border-radius: 10px;
		background: var(--cc-bg-hover);
	}

	.chip button {
		display: inline-grid;
		place-items: center;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		cursor: pointer;
		padding: 2px;
	}

	.progress {
		position: relative;
		width: 220px;
		height: 20px;
		padding: 0;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: 10px;
		background: var(--cc-bg-input);
		overflow: hidden;
		cursor: pointer;
	}

	.progress span {
		position: absolute;
		inset: 0 auto 0 0;
		background: var(--cc-accent);
	}

	.progress b {
		position: relative;
		font-weight: 500;
		font-size: 0.85em;
		color: var(--cc-fg);
	}

	.mb-button {
		font: inherit;
		padding: 4px 12px;
		margin: 2px 4px 2px 0;
		border-radius: var(--cc-radius-sm);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
		cursor: pointer;
	}

	.mb-button.primary {
		background: var(--cc-accent);
		border-color: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}

	.mb-button.destructive {
		background: #c9373a;
		border-color: #c9373a;
		color: #fff;
	}

	.mb-button.plain {
		background: transparent;
		border-color: transparent;
		color: var(--cc-accent);
	}

	.mb-error {
		display: inline-block;
		padding: 0 6px;
		border-radius: var(--cc-radius-sm);
		background: color-mix(in srgb, #e5484d 18%, transparent);
		color: #e5484d;
		font-size: 0.85em;
	}
</style>
