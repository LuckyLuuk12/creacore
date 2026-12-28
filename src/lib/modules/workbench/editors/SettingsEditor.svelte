<script lang="ts">
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Palette from '@lucide/svelte/icons/palette';
	import Keyboard from '@lucide/svelte/icons/keyboard';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ChevronsDownUp from '@lucide/svelte/icons/chevrons-down-up';
	import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
	import Shapes from '@lucide/svelte/icons/shapes';
	import Eye from '@lucide/svelte/icons/eye';
	import { getApp } from '#lib/app/app-context.ts';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { enumOptions, type SettingDefinition, type SettingKey, type SettingTarget } from '#lib/core/settings/settings-service.ts';
	import { inEnglish } from '#lib/i18n/index.ts';
	import { markWords, searchWords } from '#lib/core/search/words.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { SingletonEditorModel } from './open.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { tick, untrack } from 'svelte';

	/**
	 * Settings editor. Categories are folded until they are opened. Navigation:
	 * a category sidebar with live counts and scroll tracking, a search that
	 * forgives typing mistakes, and filters typed into the search box:
	 * `@modified` and `@category:<name>`.
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as SingletonEditorModel);

	const LAYOUT_SECTION = 'Interface Layout';
	const CONTAINERS = [
		{ group: 'menubar', label: 'Menu Bar' },
		{ group: 'toolbar', label: 'Toolbar' },
		{ group: 'statusbar', label: 'Status Bar' }
	];

	let target = $state<SettingTarget>('user');
	let activeCategory = $state<string | undefined>();
	let body: HTMLElement;
	const workspaceLabel = $derived(app.workspaces.get(app.workbench.activeWorkspaceId)?.label ?? 'Workspace');

	/** Splits the search box into free text and `@filters`. */
	const parsed = $derived.by(() => {
		const words = (model.query ?? '').trim().split(/\s+/).filter(Boolean);
		const category = words.find((w) => w.toLowerCase().startsWith('@category:'))?.slice('@category:'.length).toLowerCase();
		return {
			modified: words.some((w) => w.toLowerCase() === '@modified'),
			category,
			text: words.filter((w) => !w.startsWith('@')).join(' ').toLowerCase()
		};
	});

	const definitions = $derived(app.settings.definitions().filter((d) => !d.hidden && (target === 'user' || d.scope === 'workspace')));

	const found = $derived.by(() => {
		const { text, modified, category } = parsed;
		const from = definitions.filter((def) => (!modified || isModified(def)) && (!category || def.category.toLowerCase().startsWith(category)));
		return searchWords(text, from, (def) => [
			{ text: def.title, weight: 100, fuzzy: true },
			{ text: inEnglish(def.title), weight: 60 },
			{ text: def.category, weight: 60, fuzzy: true },
			{ text: def.key, weight: 40, fuzzy: true },
			{ text: def.keywords ?? '', weight: 40, fuzzy: true },
			{ text: def.type === 'enum' ? enumOptions(def).map((o) => o.label).join(' ') : '', weight: 20 },
			{ text: def.description ?? '', weight: 10 }
		]);
	});
	const searching = $derived(!!parsed.text || parsed.modified || !!parsed.category);

	/** Categories the person folded or unfolded: while searching all start open, else as the setting says. */
	const toggled = new SvelteSet<string>();
	const openByDefault = $derived(searching || app.settings.get('workbench.settings.expanded'));
	const isOpen = (category: string) => openByDefault !== toggled.has(category);
	const toggle = (category: string) => (toggled.has(category) ? toggled.delete(category) : toggled.add(category));
	/** What was unfolded before a search comes back after it. */
	let before: string[] = [];
	let wasSearching = false;
	$effect.pre(() => {
		if (searching === wasSearching) return;
		wasSearching = searching;
		const now = untrack(() => [...toggled]);
		toggled.clear();
		if (searching) before = now;
		else for (const category of before) toggled.add(category);
	});

	const grouped = $derived.by(() => {
		const groups = new Map<string, SettingDefinition[]>();
		for (const def of found.items) {
			if (!groups.has(def.category)) groups.set(def.category, []);
			groups.get(def.category)!.push(def);
		}
		// A search has its best match on top.
		return parsed.text ? [...groups.entries()] : [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
	});
	const showLayout = $derived(
		target === 'user' && !parsed.modified && (!parsed.category || LAYOUT_SECTION.toLowerCase().startsWith(parsed.category)) &&
			(!parsed.text || searchWords(parsed.text, ['interface layout menu bar toolbar status bar hidden reset'], (text) => [{ text, weight: 1 }]).items.length > 0)
	);
	const sections = $derived([...grouped.map(([category]) => category), ...(showLayout ? [LAYOUT_SECTION] : [])]);
	const allOpen = $derived(sections.every(isOpen));
	function setAll(open: boolean) {
		for (const category of sections) if (isOpen(category) !== open) toggle(category);
	}
	const totals = $derived(new Map([...new Set(definitions.map((d) => d.category))].map((c) => [c, definitions.filter((d) => d.category === c).length])));
	const modifiedCount = $derived(definitions.filter(isModified).length);

	function current(def: SettingDefinition): unknown {
		const inspection = app.settings.inspect(def.key);
		return target === 'workspace' ? (inspection.workspace ?? inspection.value) : (inspection.user ?? inspection.default);
	}

	function isModified(def: SettingDefinition): boolean {
		const inspection = app.settings.inspect(def.key);
		return (target === 'workspace' ? inspection.workspace : inspection.user) !== undefined;
	}

	function update(def: SettingDefinition, value: unknown) {
		try {
			app.settings.set(def.key as SettingKey, value as never, target);
		} catch (error) {
			app.reportError(error, `Invalid value for "${def.title}"`);
		}
	}

	async function jumpTo(category: string) {
		if (!isOpen(category)) toggle(category);
		await tick();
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

	function toggleFilter(filter: string) {
		const words = (model.query ?? '').split(/\s+/).filter(Boolean);
		model.query = (words.includes(filter) ? words.filter((w) => w !== filter) : [...words, filter]).join(' ');
	}

</script>

{#snippet marked(text: string)}
	{#each markWords(parsed.text, text, found.fuzzy) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

{#snippet heading(category: string, defs: SettingDefinition[])}
	{@const open = isOpen(category)}
	{@const changed = defs.filter(isModified).length}
	<h2>
		<button type="button" aria-expanded={open} onclick={() => toggle(category)}>
			<ChevronRight size={16} aria-hidden="true" class="fold" />
			<span class="name">{@render marked(category)}</span>
			{#if changed}<span class="badge" title="Settings you changed">{changed} changed</span>{/if}
			{#if !open}<span class="about">{defs.length ? defs.map((d) => d.title).join(', ') : 'Menu Bar, Toolbar, Status Bar'}</span>{/if}
		</button>
	</h2>
{/snippet}

<div class="settings">
	<header class="header">
		<SearchInput bind:value={model.query!} placeholder="Search settings (try @modified or @category:appearance)" label="Search settings" autofocus />
		<div class="row">
			<div class="targets" role="tablist" aria-label="Settings scope">
				<button type="button" role="tab" aria-selected={target === 'user'} class:selected={target === 'user'} onclick={() => (target = 'user')}>User</button>
				<button
					type="button"
					role="tab"
					aria-selected={target === 'workspace'}
					class:selected={target === 'workspace'}
					onclick={() => (target = 'workspace')}
				>
					Layout: {workspaceLabel}
				</button>
			</div>
			<div class="tools">
				<button type="button" class="chip" class:on={parsed.modified} onclick={() => toggleFilter('@modified')}>
					Modified ({modifiedCount})
				</button>
				<IconButton
					icon={allOpen ? ChevronsDownUp : ChevronsUpDown}
					size={15}
					label={allOpen ? 'Fold All Categories' : 'Unfold All Categories'}
					onclick={() => setAll(!allOpen)}
				/>
			</div>
		</div>
	</header>

	<div class="layout">
		<nav class="toc" aria-label="Setting categories">
			<ul>
				{#each grouped as [category, defs] (category)}
					<li>
						<button type="button" class:active={activeCategory === category} onclick={() => jumpTo(category)}>
							<span>{category}</span>
							<span class="count">{defs.length === totals.get(category) ? defs.length : `${defs.length}/${totals.get(category)}`}</span>
						</button>
					</li>
				{/each}
				{#if showLayout}
					<li>
						<button type="button" class:active={activeCategory === LAYOUT_SECTION} onclick={() => jumpTo(LAYOUT_SECTION)}>
							<span>{LAYOUT_SECTION}</span>
						</button>
					</li>
				{/if}
			</ul>
			<div class="links">
				<span class="links-title">Also configurable</span>
				<button type="button" onclick={() => app.run('preferences.openThemeEditor')}><Palette size={14} aria-hidden="true" /> Theme Editor</button>
				<button type="button" onclick={() => app.run('preferences.openFileIcons')}><Shapes size={14} aria-hidden="true" /> File Icons</button>
				<button type="button" onclick={() => app.run('preferences.openKeybindings')}><Keyboard size={14} aria-hidden="true" /> Keyboard Shortcuts</button>
			</div>
		</nav>

		<div class="body" bind:this={body} onscroll={onScroll}>
			{#if found.fuzzy && parsed.text && grouped.length}
				<p class="description similar">Nothing has “{parsed.text}” in it. These look like it:</p>
			{/if}
			{#each grouped as [category, defs] (category)}
				<section data-category={category}>
					{@render heading(category, defs)}
					{#each isOpen(category) ? defs : [] as def (def.key)}
						{@const value = current(def)}
						<div class="setting" class:modified={isModified(def)} id="setting-{def.key}">
							<div class="label">
								<span class="title">{@render marked(def.title)}</span>
								<code class="key">{@render marked(def.key)}</code>
								{#if def.scope === 'workspace'}<span class="badge" title="Can differ per layout">per layout</span>{/if}
								{#if isModified(def)}
									<IconButton icon={RotateCcw} size={13} label="Reset to default" onclick={() => app.settings.reset(def.key, target)} />
								{/if}
							</div>
							{#if def.description}<p class="description">{@render marked(def.description)}</p>{/if}
							<div class="control">
								{#if def.type === 'boolean'}
									<label class="checkbox">
										<input type="checkbox" checked={value as boolean} onchange={(e) => update(def, e.currentTarget.checked)} />
										<span>{def.title}</span>
									</label>
								{:else if def.type === 'enum'}
									<Select style="min-width: min(240px, 100%)" value={value as string} options={enumOptions(def)} onchange={(v) => update(def, v)} label={def.title} />
								{:else if def.type === 'number'}
									<input
										type="number"
										value={value as number}
										min={def.min}
										max={def.max}
										step={def.step}
										aria-label={def.title}
										onchange={(e) => update(def, e.currentTarget.valueAsNumber)}
									/>
								{:else if def.type === 'string'}
									<input
										type="text"
										value={value as string}
										placeholder={def.placeholder}
										aria-label={def.title}
										spellcheck="false"
										onchange={(e) => update(def, e.currentTarget.value)}
									/>
								{:else if def.edit}
									<Button size="sm" onclick={() => app.run(def.edit!.command)}>{def.edit.label}</Button>
								{:else}
									<code class="json">{JSON.stringify(value)}</code>
								{/if}
							</div>
						</div>
					{/each}
				</section>
			{/each}

			{#if showLayout}
				<section data-category={LAYOUT_SECTION}>
					{@render heading(LAYOUT_SECTION, [])}
					{#if isOpen(LAYOUT_SECTION)}
					<p class="description intro">
						Drag items in the menu bar, toolbar and status bar to reorder them or move them to another part of the bar.
						Right-click a bar to hide items or show hidden ones. Panel groups collapse with their chevron or a double-click
						on empty tab space.
					</p>
					{#each CONTAINERS as container (container.group)}
						{@const hidden = app.customization.hiddenIn(container.group)}
						<div class="setting" class:modified={app.customization.isCustomized(container.group)}>
							<div class="label">
								<span class="title">{container.label}</span>
								<span class="spacer"></span>
								<Button size="sm" variant="ghost" disabled={!app.customization.isCustomized(container.group)} onclick={() => app.customization.reset(container.group)}>
									<RotateCcw size={13} aria-hidden="true" /> Reset
								</Button>
							</div>
							{#if hidden.length}
								<div class="hidden-items">
									<span class="description">Hidden:</span>
									{#each hidden as item (item.id)}
										<button type="button" class="chip" title="Show again" onclick={() => app.customization.setHidden(item.id, false)}>
											<Eye size={12} aria-hidden="true" /> {item.label}
										</button>
									{/each}
								</div>
							{:else}
								<p class="description">All items are shown.</p>
							{/if}
						</div>
					{/each}
					{/if}
				</section>
			{/if}

			{#if !grouped.length && !showLayout}
				<EmptyState title="No settings found">
					{target === 'workspace' ? 'Only settings marked "per layout" can be overridden for a layout.' : 'Try a different search.'}
				</EmptyState>
			{/if}
		</div>
	</div>
</div>

<style>
	.settings {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		container-type: inline-size;
	}
	.header {
		padding: var(--cc-space-4) var(--cc-space-5) 0;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.row {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--cc-space-3);
		margin-top: var(--cc-space-3);
	}
	.targets {
		display: flex;
		gap: var(--cc-space-1);
	}
	.targets button {
		padding: var(--cc-space-2) var(--cc-space-3);
		border: none;
		border-bottom: 2px solid transparent;
		background: none;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.targets button.selected {
		color: var(--cc-fg);
		border-bottom-color: var(--cc-accent);
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-1);
		margin-bottom: var(--cc-space-2);
		padding: 2px var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: 999px;
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.chip:hover {
		color: var(--cc-fg);
		background: var(--cc-bg-hover);
	}
	.chip.on {
		border-color: var(--cc-accent);
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
	}
	.layout {
		flex: 1;
		display: flex;
		min-height: 0;
	}
	.toc {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		width: clamp(150px, 22%, 220px);
		flex: none;
		padding: var(--cc-space-3);
		border-right: var(--cc-border-width) solid var(--cc-border);
		overflow: auto;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.toc li button,
	.links button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--cc-space-2);
		width: 100%;
		padding: var(--cc-space-1) var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		text-align: left;
	}
	.links button {
		justify-content: flex-start;
	}
	.toc li button:hover,
	.links button:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.toc li button.active {
		background: var(--cc-bg-selected);
		color: var(--cc-fg);
	}
	.count {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.links {
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding-top: var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.links-title {
		padding: 0 var(--cc-space-2) var(--cc-space-1);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.body {
		flex: 1;
		overflow: auto;
		padding: var(--cc-space-2) var(--cc-space-5) var(--cc-space-6);
	}
	section {
		max-width: 860px;
	}
	h2 {
		position: sticky;
		top: 0;
		z-index: 1;
		margin: 0;
		padding: var(--cc-space-1) 0;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-lg);
		font-weight: var(--cc-font-weight-semibold);
	}
	h2 button {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		width: 100%;
		min-height: 34px;
		padding: var(--cc-space-1) var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
	}
	h2 button:hover {
		background: var(--cc-bg-hover);
	}
	h2 .name {
		flex: none;
	}
	h2 .badge {
		flex: none;
		font-weight: var(--cc-font-weight-normal, 400);
	}
	h2 .about {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-sm);
		font-weight: var(--cc-font-weight-normal, 400);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	h2 :global(.fold) {
		flex: none;
		color: var(--cc-fg-muted);
		transition: transform 120ms;
	}
	h2 [aria-expanded='true'] :global(.fold) {
		transform: rotate(90deg);
	}
	.tools {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		margin-bottom: var(--cc-space-2);
	}
	.tools .chip {
		margin-bottom: 0;
	}
	.similar {
		padding: var(--cc-space-3) var(--cc-space-2) 0;
	}
	.setting {
		padding: var(--cc-space-3) var(--cc-space-4);
		border-left: 2px solid transparent;
	}
	.setting:hover {
		background: var(--cc-bg-hover);
	}
	.setting.modified {
		border-left-color: var(--cc-accent);
	}
	.label {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--cc-space-1) var(--cc-space-3);
		min-height: 22px;
	}
	.title {
		font-weight: var(--cc-font-weight-semibold);
	}
	.key {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.badge {
		padding: 0 var(--cc-space-2);
		border-radius: 999px;
		background: var(--cc-accent-muted);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.spacer {
		flex: 1;
	}
	.description {
		margin: var(--cc-space-1) 0 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		max-width: 680px;
	}
	.intro {
		margin-bottom: var(--cc-space-2);
	}
	mark {
		background: var(--cc-accent-muted);
		color: inherit;
		border-radius: 2px;
	}
	.control {
		margin-top: var(--cc-space-2);
	}
	.control input[type='text'],
	.control input[type='number'] {
		height: var(--cc-size-control);
		min-width: min(240px, 100%);
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		font-size: var(--cc-font-size-sm);
	}
	.checkbox {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-2);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.checkbox input {
		accent-color: var(--cc-accent);
	}
	.json {
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-muted);
	}
	.hidden-items {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		margin-top: var(--cc-space-2);
	}
	.hidden-items .chip {
		margin: 0;
	}
	.hidden-items .description {
		margin: 0;
	}
	/* Narrow windows and phones: the folded categories are the list to choose from. */
	@container (max-width: 560px) {
		.header {
			padding: var(--cc-space-3) var(--cc-space-3) 0;
		}
		.row {
			flex-wrap: wrap;
		}
		.toc {
			display: none;
		}
		.body {
			padding: var(--cc-space-2) var(--cc-space-2) var(--cc-space-6);
		}
	}
</style>
