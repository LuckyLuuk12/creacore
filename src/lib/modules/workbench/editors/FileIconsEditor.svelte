<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { ICON_COLLECTIONS, isTypeKey, typeKey, type IconRef } from '#lib/core/icons/collections.ts';
	import { ownIcons } from '#lib/core/icons/own-icons.svelte.ts';
	import { isTauri, os } from '#lib/core/platform/platform.ts';
	import { searchWords } from '#lib/core/search/words.ts';
	import { enumOptions } from '#lib/core/settings/settings-service.ts';
	import { explorerOpeners, supportedExtensions, type Opener } from '#lib/modules/file-types/explorer.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { SvelteSet } from 'svelte/reactivity';
	import IconPicker from './IconPicker.svelte';
	import type { SingletonEditorModel } from './open.svelte';

	/** Chooses the collection of file icons, and icons per file type, for CreaCore and for Explorer. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as SingletonEditorModel);
	const windows = os === 'windows' && isTauri();

	const SAMPLES = ['a.pdf', 'a.mp4', 'a.ts', 'a.png', 'a.zip'];
	const theme = $derived(app.settings.get('workbench.iconTheme'));
	const chosen = $derived(app.settings.get('workbench.fileIcons') ?? {});
	const others = $derived(windows && app.settings.get('system.explorerIconsForOthers'));

	let onlyChanged = $state(false);
	const selected = new SvelteSet<string>();
	/** Types the picker is open for. */
	let picking = $state<string[]>([]);

	const known = $derived([...new Set([...Object.keys(chosen), ...supportedExtensions(app)])].sort());
	const shown = $derived(
		searchWords((model.query ?? '').replace(/(^|\s)\*?\./g, '$1'), onlyChanged ? known.filter((t) => chosen[t]) : known, (type) => [
			{ text: type, weight: 10, fuzzy: true },
			{ text: openers.get(type)?.app ?? '', weight: 1 }
		]).items
	);

	/** What opens each type in Windows: Explorer shows the icon that app has for it. */
	let openers = $state.raw(new Map<string, Opener>());
	async function readOpeners() {
		if (!windows) return;
		try {
			openers = new Map((await explorerOpeners(known)).map((o) => [o.ext, o]));
		} catch (error) {
			app.logs.scoped('file-icons').warn(`Could not read the default apps: ${String(error)}`);
		}
	}
	$effect(() => {
		void known.length;
		void readOpeners();
	});

	const elsewhere = $derived(Object.keys(chosen).filter((type) => openers.get(type)?.app && !openers.get(type)!.ours && !openers.get(type)!.fixed));

	function save(change: (icons: Record<string, IconRef>) => void) {
		const next = { ...chosen };
		change(next);
		if (Object.keys(next).length) app.settings.set('workbench.fileIcons', next);
		else app.settings.reset('workbench.fileIcons', 'user');
	}

	function pick(icon: IconRef | undefined) {
		const types = picking;
		save((icons) => {
			for (const type of types) {
				if (icon) icons[type] = icon;
				else delete icons[type];
			}
		});
		picking = [];
		selected.clear();
	}

	async function forget(icon: IconRef) {
		const used = Object.keys(chosen).filter((type) => chosen[type] === icon);
		if (used.length) {
			const answer = await app.dialogs.confirm({
				title: 'Remove this picture?',
				message: `It is the icon of ${used.map((t) => `.${t}`).join(', ')}, which will get the icon of the collection again.`,
				buttons: [{ id: 'remove', label: 'Remove', kind: 'danger' }, { id: 'cancel', label: 'Cancel' }],
				cancelId: 'cancel'
			});
			if (answer !== 'remove') return;
			save((icons) => {
				for (const type of used) delete icons[type];
			});
		}
		await ownIcons(app.storage).remove(icon.slice('own:'.length));
	}

	async function addType() {
		const text = await app.dialogs.prompt({
			title: 'File Type',
			message: 'An extension such as .xyz, or a whole file name such as Dockerfile.',
			placeholder: '.xyz',
			okLabel: 'Choose Icon',
			validate: (value) => (isTypeKey(typeKey(value)) ? undefined : 'Enter one extension or file name')
		});
		if (text) picking = [typeKey(text)];
	}

	const toggle = (type: string) => (selected.has(type) ? selected.delete(type) : selected.add(type));
	const explorerSetting = $derived(app.settings.definition('system.explorerIcons'));
</script>

<svelte:window onfocus={() => void readOpeners()} />

<div class="page">
	<section>
		<h2>Collection</h2>
		<div class="collections" role="radiogroup" aria-label="Icon collection">
			{#each [...ICON_COLLECTIONS, { value: 'none' as const, label: 'None', description: 'No icons for files and folders' }] as collection (collection.value)}
				<button type="button" role="radio" aria-checked={theme === collection.value} class="collection" class:on={theme === collection.value} onclick={() => app.settings.set('workbench.iconTheme', collection.value)}>
					<span class="samples">
						{#if collection.value !== 'none'}
							<FileIcon folder name="files" collection={collection.value} size={24} />
							{#each SAMPLES as name (name)}<FileIcon {name} collection={collection.value} size={24} />{/each}
						{/if}
					</span>
					<span class="name">{collection.label}</span>
					<span class="muted">{collection.description}</span>
				</button>
			{/each}
		</div>
	</section>

	{#if windows && explorerSetting?.type === 'enum'}
		<section>
			<h2>Windows File Explorer</h2>
			<div class="line">
				<span>Icons of files that CreaCore opens</span>
				<Select value={app.settings.get('system.explorerIcons')} options={enumOptions(explorerSetting) as never} onchange={(v) => app.settings.set('system.explorerIcons', v)} label="Icons in File Explorer" />
			</div>
			<label class="line">
				<input type="checkbox" checked={others} onchange={(e) => app.settings.set('system.explorerIconsForOthers', e.currentTarget.checked)} />
				<span>Show the icons you choose below also for files that other apps open</span>
			</label>
			<p class="muted">
				Explorer shows a preview instead of an icon for pictures and videos, unless previews are turned off there. Types that an app keeps together, such as
				.txt and .log, change together. Turning this off brings the old icons back.
			</p>
			{#if elsewhere.length && !others}
				<p class="note">{elsewhere.map((t) => `.${t}`).join(', ')}: another app opens these, so Explorer still shows the icon of that app.</p>
			{/if}
		</section>
	{/if}

	<section>
		<h2>File Types</h2>
		<div class="tools">
			<div class="search"><SearchInput bind:value={model.query!} placeholder="Search file types" label="Search file types" /></div>
			<button type="button" class="chip" class:on={onlyChanged} aria-pressed={onlyChanged} onclick={() => (onlyChanged = !onlyChanged)}>Changed ({Object.keys(chosen).length})</button>
			<Button onclick={addType}><Plus size={14} aria-hidden="true" /> Add Type…</Button>
		</div>
		{#if selected.size}
			<div class="tools bar">
				<span>{selected.size} selected</span>
				<Button size="sm" variant="primary" onclick={() => (picking = [...selected])}>Choose Icon…</Button>
				<Button
					size="sm"
					disabled={![...selected].some((t) => chosen[t])}
					onclick={() => {
						save((icons) => {
							for (const type of selected) delete icons[type];
						});
						selected.clear();
					}}>Reset</Button
				>
				<Button size="sm" variant="ghost" onclick={() => selected.clear()}>Clear</Button>
			</div>
		{/if}
		<div class="types">
			{#each shown as type (type)}
				{@const opener = openers.get(type)}
				<div class="type" class:on={selected.has(type)} class:changed={!!chosen[type]}>
					<input type="checkbox" checked={selected.has(type)} aria-label="Select .{type}" onchange={() => toggle(type)} />
					<button type="button" class="pick" title="Choose an icon for .{type}" onclick={() => (picking = [type])}>
						<FileIcon name="file.{type}" size={28} />
						<span class="texts">
							<span class="ext">{type}</span>
							{#if opener?.fixed}<span class="muted">Windows keeps its icon</span>
							{:else if opener}<span class="muted">{opener.app ?? 'No app opens it'}</span>{/if}
						</span>
					</button>
					{#if chosen[type]}
						<button
							type="button"
							class="reset"
							aria-label="Reset .{type}"
							title="Reset to Collection"
							onclick={() =>
								save((icons) => {
									delete icons[type];
								})}><RotateCcw size={13} aria-hidden="true" /></button
						>
					{/if}
				</div>
			{:else}
				<EmptyState title={onlyChanged && !model.query ? 'No icons changed yet' : 'No file type found'}>
					{onlyChanged && !model.query ? 'Click a file type to give it another icon.' : '“Add Type…” takes any extension or file name.'}
				</EmptyState>
			{/each}
		</div>
	</section>
</div>

{#if picking.length}
	<IconPicker types={picking} {known} current={picking.map((t) => chosen[t]).find(Boolean)} onpick={pick} onforget={forget} onclose={() => (picking = [])} />
{/if}

<style>
	.page {
		height: 100%;
		padding: var(--cc-space-2) var(--cc-space-5) var(--cc-space-6);
		overflow: auto;
		background: var(--cc-bg-editor);
		container-type: inline-size;
	}
	section {
		max-width: 1100px;
	}
	h2 {
		margin: var(--cc-space-4) 0 var(--cc-space-2);
		font-size: var(--cc-font-size-lg);
		font-weight: var(--cc-font-weight-semibold);
	}
	.muted {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	p {
		max-width: 680px;
		margin: var(--cc-space-2) 0 0;
	}
	.note {
		padding: var(--cc-space-2) var(--cc-space-3);
		border-left: 2px solid var(--cc-accent);
		background: var(--cc-bg-elevated);
		font-size: var(--cc-font-size-sm);
	}
	.collections {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
		gap: var(--cc-space-2);
	}
	.collection {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md, var(--cc-radius-sm));
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		text-align: left;
	}
	.collection:hover {
		border-color: var(--cc-border-strong);
	}
	.collection.on {
		border-color: var(--cc-accent);
		box-shadow: inset 0 0 0 1px var(--cc-accent);
	}
	.samples {
		display: flex;
		gap: var(--cc-space-2);
		height: 24px;
		margin-bottom: var(--cc-space-2);
	}
	.name {
		font-weight: var(--cc-font-weight-semibold);
	}
	.line,
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2) var(--cc-space-3);
		margin-bottom: var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
	}
	.search {
		flex: 1 1 200px;
		max-width: 360px;
	}
	.bar {
		padding: var(--cc-space-2) var(--cc-space-3);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
	}
	.chip {
		padding: 2px var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: 999px;
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.chip.on {
		border-color: var(--cc-accent);
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
	}
	input[type='checkbox'] {
		flex: none;
		accent-color: var(--cc-accent);
	}
	.types {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(165px, 1fr));
		gap: var(--cc-space-1);
	}
	.types > :global(:not(.type)) {
		grid-column: 1 / -1;
	}
	.type {
		display: flex;
		align-items: center;
		min-width: 0;
		padding-left: var(--cc-space-2);
		border: var(--cc-border-width) solid transparent;
		border-radius: var(--cc-radius-sm);
	}
	.type:hover {
		background: var(--cc-bg-hover);
	}
	.type.changed {
		border-color: var(--cc-border-strong);
	}
	.type.on {
		background: var(--cc-bg-selected);
	}
	.pick {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
		height: 42px;
		padding: 0 var(--cc-space-2);
		border: none;
		background: none;
		color: var(--cc-fg);
		text-align: left;
	}
	.texts {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.texts span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ext {
		font-size: var(--cc-font-size-sm);
	}
	.reset {
		display: grid;
		flex: none;
		place-items: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg-muted);
	}
	.reset:hover {
		color: var(--cc-fg);
	}
</style>
