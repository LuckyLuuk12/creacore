<script lang="ts">
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Palette from '@lucide/svelte/icons/palette';
	import Keyboard from '@lucide/svelte/icons/keyboard';
	import Eye from '@lucide/svelte/icons/eye';
	import { getApp } from '#lib/app/app-context.ts';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { enumOptions, type SettingDefinition, type SettingKey, type SettingTarget } from '#lib/core/settings/settings-service.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { SingletonEditorModel } from './open.svelte';

	/**
	 * Settings editor. Navigation: a category sidebar with live counts and
	 * scroll tracking, full-text search, and filters typed into the search
	 * box: `@modified` and `@category:<name>`.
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

	function matches(def: SettingDefinition): boolean {
		const { text, modified, category } = parsed;
		if (modified && !isModified(def)) return false;
		if (category && !def.category.toLowerCase().startsWith(category)) return false;
		if (!text) return true;
		return [def.key, def.title, def.description ?? '', def.category].some((s) => s.toLowerCase().includes(text));
	}

	const grouped = $derived.by(() => {
		const groups = new Map<string, SettingDefinition[]>();
		for (const def of definitions.filter(matches)) {
			if (!groups.has(def.category)) groups.set(def.category, []);
			groups.get(def.category)!.push(def);
		}
		return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
	});
	const showLayout = $derived(
		target === 'user' && !parsed.modified && (!parsed.category || LAYOUT_SECTION.toLowerCase().startsWith(parsed.category)) &&
			(!parsed.text || 'interface layout menu bar toolbar status bar hidden reset'.includes(parsed.text))
	);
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

	function toggleFilter(filter: string) {
		const words = (model.query ?? '').split(/\s+/).filter(Boolean);
		model.query = (words.includes(filter) ? words.filter((w) => w !== filter) : [...words, filter]).join(' ');
	}

	/** Highlights the free-text part of the query inside `text`. */
	function highlight(text: string): { text: string; match: boolean }[] {
		const q = parsed.text;
		if (!q) return [{ text, match: false }];
		const index = text.toLowerCase().indexOf(q);
		if (index < 0) return [{ text, match: false }];
		return [
			{ text: text.slice(0, index), match: false },
			{ text: text.slice(index, index + q.length), match: true },
			{ text: text.slice(index + q.length), match: false }
		];
	}
</script>

{#snippet marked(text: string)}
	{#each highlight(text) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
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
			<button type="button" class="chip" class:on={parsed.modified} onclick={() => toggleFilter('@modified')}>
				Modified ({modifiedCount})
			</button>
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
				<button type="button" onclick={() => app.run('preferences.openKeybindings')}><Keyboard size={14} aria-hidden="true" /> Keyboard Shortcuts</button>
			</div>
		</nav>

		<div class="body" bind:this={body} onscroll={onScroll}>
			{#each grouped as [category, defs] (category)}
				<section data-category={category}>
					<h2>{category}</h2>
					{#each defs as def (def.key)}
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
									<select value={value as string} onchange={(e) => update(def, e.currentTarget.value)} aria-label={def.title}>
										{#each enumOptions(def) as option (option.value)}
											<option value={option.value}>{option.label}</option>
										{/each}
									</select>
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
					<h2>{LAYOUT_SECTION}</h2>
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
	/* Narrow windows and phones: the categories become a scrolling row above the settings. */
	@container (max-width: 560px) {
		.header {
			padding: var(--cc-space-3) var(--cc-space-3) 0;
		}
		.row {
			flex-wrap: wrap;
		}
		.layout {
			flex-direction: column;
		}
		.toc {
			width: auto;
			flex-direction: row;
			padding: var(--cc-space-2);
			border-right: none;
			border-bottom: var(--cc-border-width) solid var(--cc-border);
			overflow-x: auto;
			overflow-y: hidden;
			scrollbar-width: none;
		}
		.toc :global(ul) {
			display: flex;
			gap: var(--cc-space-1);
			white-space: nowrap;
		}
		.toc .links {
			display: none;
		}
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
		padding: 0 var(--cc-space-5) var(--cc-space-6);
	}
	section {
		max-width: 860px;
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
	.control select,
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
</style>
