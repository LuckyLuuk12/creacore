<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Copy from '@lucide/svelte/icons/copy';
	import Plus from '@lucide/svelte/icons/plus';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Upload from '@lucide/svelte/icons/upload';
	import Download from '@lucide/svelte/icons/download';
	import Lock from '@lucide/svelte/icons/lock';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { SYSTEM_THEME, type ThemeDefinition, type ThemeToken } from '#lib/core/theme/theme-service.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { SingletonEditorModel } from '#lib/modules/workbench/editors/open.svelte.ts';
	import { exportThemeToFile, importThemeFromFile } from './theme-files';
	import { normalizeColor, withAlpha } from './color';
	import Select from '#lib/components/ui/Select.svelte';

	/**
	 * Edits the design tokens of the active theme live. Built-in themes are
	 * read only: the first change creates an editable copy.
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as SingletonEditorModel);

	const theme = $derived(app.theme.current);
	const catalog = $derived(app.theme.catalog());
	const base = $derived(app.theme.baseTokens(theme.kind));
	const categories = $derived([...new Set(catalog.map((t) => t.category))]);
	let activeCategory = $state<string | undefined>();
	let onlyModified = $state(false);
	let body: HTMLElement;

	const visible = $derived.by(() => {
		const q = (model.query ?? '').trim().toLowerCase();
		return catalog.filter(
			(t) =>
				(!q || t.name.includes(q) || t.category.toLowerCase().includes(q) || valueOf(t).toLowerCase().includes(q)) &&
				(!onlyModified || isOverridden(t))
		);
	});
	const grouped = $derived(categories.map((c) => [c, visible.filter((t) => t.category === c)] as const).filter(([, t]) => t.length));

	function valueOf(token: ThemeToken): string {
		return theme.tokens?.[token.name] ?? base[token.name] ?? '';
	}

	function isOverridden(token: ThemeToken): boolean {
		return theme.tokens?.[token.name] !== undefined;
	}

	function isValid(token: ThemeToken, value: string): boolean {
		if (!value.trim()) return true;
		if (token.kind === 'color') return CSS.supports('color', value);
		if (token.kind === 'length') return CSS.supports('width', value) || CSS.supports('transition-duration', value);
		return !/[;{}]/.test(value);
	}

	/** Returns an editable theme, copying a built-in theme first. */
	function editableTheme(): ThemeDefinition {
		if (theme.custom) return theme;
		const original = theme;
		const copy = app.theme.saveCustom({ label: `${original.label} (Custom)`, kind: original.kind, tokens: { ...(original.tokens ?? {}) } });
		app.settings.set('workbench.colorTheme', copy.id);
		app.notifications.info(`Created "${copy.label}"`, `"${original.label}" is built in, so your changes are saved in a copy.`);
		return copy;
	}

	function setToken(token: ThemeToken, value: string | undefined) {
		if (value !== undefined && !isValid(token, value)) return;
		const target = editableTheme();
		// Values equal to the base are stored as "not overridden".
		const next = value !== undefined && value.trim() === (base[token.name] ?? '') ? undefined : value;
		app.theme.setToken(target.id, token.name, next);
	}

	function selectTheme(id: string) {
		app.settings.set('workbench.colorTheme', id);
	}

	async function createTheme(copyCurrent: boolean) {
		const name = await app.dialogs.prompt({
			title: copyCurrent ? 'Duplicate Theme' : 'New Theme',
			message: copyCurrent ? `Name of the copy of "${theme.label}":` : 'Name of the new theme. It starts from the current base scheme.',
			value: copyCurrent ? t(`${theme.label} Copy`) : 'My Theme',
			okLabel: 'Create'
		});
		if (!name) return;
		const created = app.theme.saveCustom({ label: name, kind: theme.kind, tokens: copyCurrent ? { ...(theme.tokens ?? {}) } : {} });
		selectTheme(created.id);
	}

	async function renameTheme() {
		if (!theme.custom) return;
		const name = await app.dialogs.prompt({ title: 'Rename Theme', value: theme.label, okLabel: 'Rename' });
		if (name) app.theme.saveCustom({ id: theme.id, label: name, kind: theme.kind, tokens: { ...(theme.tokens ?? {}) } });
	}

	async function deleteTheme() {
		if (!theme.custom) return;
		const target = theme;
		const choice = await app.dialogs.confirm({
			title: `Delete theme "${target.label}"?`,
			message: 'The theme is removed from this computer. Export it first if you want to keep a copy.',
			buttons: [
				{ id: 'delete', label: 'Delete', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'delete') return;
		selectTheme(target.kind);
		app.theme.deleteCustom(target.id);
	}

	function setKind(kind: 'dark' | 'light') {
		if (kind === theme.kind) return;
		const target = editableTheme();
		app.theme.saveCustom({ id: target.id, label: target.label, kind, tokens: { ...(target.tokens ?? {}) } });
	}

	function resetAll() {
		if (!theme.custom) return;
		app.theme.saveCustom({ id: theme.id, label: theme.label, kind: theme.kind, tokens: {} });
	}

	function jumpTo(category: string) {
		activeCategory = category;
		body?.querySelector(`[data-category="${CSS.escape(category)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
	}

	function onScroll() {
		const sections = [...body.querySelectorAll<HTMLElement>('[data-category]')];
		const top = body.getBoundingClientRect().top + 8;
		// At the end of the list the last sections cannot reach the top.
		if (body.scrollTop + body.clientHeight >= body.scrollHeight - 2) {
			activeCategory = sections.at(-1)?.dataset.category;
			return;
		}
		activeCategory = sections.findLast((s) => s.getBoundingClientRect().top <= top)?.dataset.category ?? sections[0]?.dataset.category;
	}

	const lengthNumber = (value: string) => {
		const match = /^(-?\d*\.?\d+)([a-z%]*)$/.exec(value.trim());
		return match ? { n: Number(match[1]), unit: match[2] ?? '' } : undefined;
	};
</script>

<div class="theme-editor">
	<header class="toolbar">
		<label class="field">
			<span>Theme</span>
			<Select style="min-width: 200px" label="Theme" value={app.theme.preference === SYSTEM_THEME ? theme.id : app.theme.preference} options={app.theme.themes().map((t) => ({ value: t.id, label: `${t.label}${t.custom ? '' : ' (built in)'}` }))} onchange={(id) => selectTheme(id)} />
		</label>
		<div class="scheme" role="radiogroup" aria-label="Base scheme">
			<button type="button" role="radio" aria-checked={theme.kind === 'dark'} class:selected={theme.kind === 'dark'} onclick={() => setKind('dark')}>Dark base</button>
			<button type="button" role="radio" aria-checked={theme.kind === 'light'} class:selected={theme.kind === 'light'} onclick={() => setKind('light')}>Light base</button>
		</div>
		<span class="spacer"></span>
		<IconButton icon={Plus} label="New theme" onclick={() => createTheme(false)} />
		<IconButton icon={Copy} label="Duplicate theme" onclick={() => createTheme(true)} />
		<IconButton icon={Pencil} label="Rename theme" disabled={!theme.custom} onclick={renameTheme} />
		<IconButton icon={Trash} label="Delete theme" disabled={!theme.custom} onclick={deleteTheme} />
		<span class="divider"></span>
		<IconButton icon={Upload} label="Import theme (YAML or JSON)" onclick={() => importThemeFromFile(app)} />
		<IconButton icon={Download} label="Export theme as YAML" onclick={() => exportThemeToFile(app, theme)} />
	</header>

	{#if !theme.custom}
		<p class="notice"><Lock size={13} aria-hidden="true" /> "{theme.label}" is built in. Changing a value creates an editable copy.</p>
	{/if}
	{#if app.theme.preference === SYSTEM_THEME}
		<p class="notice">The theme follows the system setting. Choosing a theme above pins it.</p>
	{/if}

	<div class="layout">
		<nav class="categories" aria-label="Token categories">
			<SearchInput bind:value={model.query!} placeholder="Search tokens" label="Search tokens" />
			<label class="filter"><input type="checkbox" bind:checked={onlyModified} /> Changed only</label>
			<ul>
				{#each grouped as [category, tokens] (category)}
					<li>
						<button type="button" class:active={activeCategory === category} onclick={() => jumpTo(category)}>
							<span>{category}</span><span class="count">{tokens.length}</span>
						</button>
					</li>
				{/each}
			</ul>
			{#if theme.custom && Object.keys(theme.tokens ?? {}).length}
				<Button size="sm" variant="ghost" onclick={resetAll}><RotateCcw size={13} aria-hidden="true" /> Reset all values</Button>
			{/if}
		</nav>

		<div class="body" bind:this={body} onscroll={onScroll}>
			{#each grouped as [category, tokens] (category)}
				<section data-category={category}>
					<h2>{category}</h2>
					{#each tokens as token (token.name)}
						{@const value = valueOf(token)}
						<div class="token" class:modified={isOverridden(token)}>
							<div class="name">
								<span class="short">{token.name.replace(/^--cc-/, '')}</span>
								<code>{token.name}</code>
							</div>
							<div class="control">
								{#if token.kind === 'color'}
									{@const hex = normalizeColor(value)}
									<label class="swatch" style:--swatch={value} title="Pick a color">
										<input
											type="color" list="cc-palette"
											value={hex.hex}
											oninput={(e) => setToken(token, withAlpha(e.currentTarget.value, hex.alpha))}
											aria-label="{token.name} color"
										/>
									</label>
								{:else if token.kind === 'length' && lengthNumber(value)}
									{@const parts = lengthNumber(value)!}
									<input
										class="number"
										type="number"
										value={parts.n}
										step={parts.unit === 'px' || parts.unit === 'ms' ? 1 : 0.1}
										aria-label="{token.name} amount"
										oninput={(e) => setToken(token, `${e.currentTarget.value}${parts.unit}`)}
									/>
								{:else if token.kind === 'font'}
									<span class="font-preview" style:font-family={value}>Aa</span>
								{/if}
								<input
									class="text"
									class:invalid={!isValid(token, value)}
									type="text"
									spellcheck="false"
									{value}
									aria-label={token.name}
									onchange={(e) => setToken(token, e.currentTarget.value)}
									onkeydown={(e) => e.key === 'Enter' && setToken(token, e.currentTarget.value)}
								/>
								<span class="reset">
									{#if isOverridden(token) && theme.custom}
										<IconButton icon={RotateCcw} size={13} label="Reset to {base[token.name] ?? 'default'}" onclick={() => setToken(token, undefined)} />
									{/if}
								</span>
							</div>
						</div>
					{/each}
				</section>
			{:else}
				<EmptyState title="No tokens found">Try a different search.</EmptyState>
			{/each}
		</div>
	</div>
</div>

<style>
	.theme-editor {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-3) var(--cc-space-4);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		flex-wrap: wrap;
	}
	.field {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
		color: var(--cc-fg-muted);
	}
	input.text,
	input.number {
		height: var(--cc-size-control);
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		font-size: var(--cc-font-size-sm);
	}
	.scheme {
		display: inline-flex;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		overflow: hidden;
	}
	.scheme button {
		padding: 0 var(--cc-space-3);
		height: calc(var(--cc-size-control) - 2px);
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.scheme button.selected {
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
	}
	.spacer {
		flex: 1;
	}
	.divider {
		width: 1px;
		height: 18px;
		background: var(--cc-border);
	}
	.notice {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		margin: 0;
		padding: var(--cc-space-2) var(--cc-space-4);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-accent-muted);
		font-size: var(--cc-font-size-sm);
	}
	.layout {
		flex: 1;
		display: flex;
		min-height: 0;
	}
	.categories {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
		width: clamp(150px, 22%, 220px);
		flex: none;
		padding: var(--cc-space-3);
		border-right: var(--cc-border-width) solid var(--cc-border);
		overflow: auto;
	}
	.filter {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
		color: var(--cc-fg-muted);
	}
	.filter input {
		accent-color: var(--cc-accent);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li button {
		display: flex;
		justify-content: space-between;
		width: 100%;
		padding: var(--cc-space-1) var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		text-align: left;
	}
	li button:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	li button.active {
		background: var(--cc-bg-selected);
		color: var(--cc-fg);
	}
	.count {
		color: var(--cc-fg-subtle);
	}
	.body {
		flex: 1;
		overflow: auto;
		padding: 0 var(--cc-space-5) var(--cc-space-6);
	}
	h2 {
		position: sticky;
		top: 0;
		z-index: 1;
		margin: 0;
		padding: var(--cc-space-4) 0 var(--cc-space-2);
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-lg);
		font-weight: var(--cc-font-weight-semibold);
	}
	.token {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-1) var(--cc-space-4);
		padding: var(--cc-space-1) var(--cc-space-3);
		border-left: 2px solid transparent;
		max-width: 860px;
	}
	.token:hover {
		background: var(--cc-bg-hover);
	}
	.token.modified {
		border-left-color: var(--cc-accent);
	}
	.name {
		display: flex;
		flex-direction: column;
		flex: 1 1 160px;
		max-width: 240px;
		min-width: 0;
	}
	.short {
		font-size: var(--cc-font-size-sm);
	}
	code {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.control {
		flex: 999 1 240px;
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
	}
	.swatch {
		position: relative;
		flex: none;
		width: 26px;
		height: 22px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background:
			linear-gradient(var(--swatch), var(--swatch)),
			repeating-conic-gradient(#888 0 25%, #ccc 0 50%) 0 0 / 8px 8px;
		cursor: pointer;
	}
	.swatch input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}
	input.number {
		width: 80px;
	}
	input.text {
		flex: 1;
		min-width: 120px;
		font-family: var(--cc-font-mono);
		font-size: var(--cc-font-size-xs);
	}
	input.invalid {
		border-color: var(--cc-danger);
	}
	.font-preview {
		width: 26px;
		text-align: center;
	}
	.reset {
		width: 24px;
		flex: none;
	}
</style>
