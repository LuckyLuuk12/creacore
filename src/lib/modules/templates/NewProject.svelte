<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Anvil from '@lucide/svelte/icons/anvil';
	import AppWindow from '@lucide/svelte/icons/app-window';
	import Atom from '@lucide/svelte/icons/atom';
	import Blocks from '@lucide/svelte/icons/blocks';
	import Cog from '@lucide/svelte/icons/cog';
	import FileCode from '@lucide/svelte/icons/file-code';
	import FolderGit from '@lucide/svelte/icons/folder-git-2';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import Folder from '@lucide/svelte/icons/folder';
	import Globe from '@lucide/svelte/icons/globe';
	import Image from '@lucide/svelte/icons/image';
	import Package from '@lucide/svelte/icons/package';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Puzzle from '@lucide/svelte/icons/puzzle';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Server from '@lucide/svelte/icons/server';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import SquareTerminal from '@lucide/svelte/icons/square-terminal';
	import Trash from '@lucide/svelte/icons/trash-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { onMount, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { deletePaths, nativeErrorMessage, pickFolder, statPath } from '#lib/app/native-project.ts';
	import { getKnownPaths, openNewWindow } from '#lib/app/native.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { dirname, join } from '#lib/core/paths/paths.ts';
	import { isMobile, isTauri, os } from '#lib/core/platform/platform.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { createProject, projectFolder, runCommands } from './create';
	import { parseRepository } from './repository';
	import type { TemplateFiles } from './sources';
	import { commandsFor, fill, holds, MANIFEST, planFiles, problem, withDefaults, type Manifest, type Option, type TemplateField, type Values } from './template';
	import { templatesState, type Entry } from './templates.svelte';
	import { versionOptions } from './versions';

	/** Choose a template, fill in its form, and a new project is made. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const service = $derived(templatesState.service);

	const ICONS = { anvil: Anvil, 'app-window': AppWindow, atom: Atom, blocks: Blocks, cog: Cog, 'file-code': FileCode, folder: Folder, globe: Globe, image: Image, package: Package, puzzle: Puzzle, server: Server, smartphone: Smartphone, 'square-terminal': SquareTerminal };
	const iconOf = (e: Entry) => (e.origin === 'repository' ? FolderGit : (ICONS[(e.icon ?? 'folder') as keyof typeof ICONS] ?? Folder));

	// ---- the list ------------------------------------------------------------------

	// Own templates may have been changed in the meantime.
	$effect(() => {
		if (editor.visible) untrack(() => void service?.load());
	});

	let query = $state('');
	const groups = $derived.by(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		const found = (service?.list ?? []).filter((e) => words.every((w) => `${e.name} ${e.description} ${e.category}`.toLowerCase().includes(w)));
		return [...Map.groupBy(found, (e) => e.category)];
	});

	let chosen = $state.raw<Entry>();
	let opened = $state.raw<{ manifest: Manifest; files: TemplateFiles }>();
	let opening = $state(false);
	let failed = $state('');

	/** The person's own name and package in place of the examples. */
	function personal(manifest: Manifest): Manifest {
		const start = app.settings.get('templates.package').trim();
		const author = app.settings.get('templates.author').trim();
		return {
			...manifest,
			fields: manifest.fields.map((f) => {
				if (f.id === 'author' && author && !f.default) return { ...f, default: author };
				return start && f.default.startsWith('com.example.') ? { ...f, default: start + f.default.slice('com.example'.length) } : f;
			})
		};
	}

	async function choose(entry: Entry) {
		chosen = entry;
		opened = undefined;
		failed = '';
		typed = {};
		ticked = {};
		opening = true;
		try {
			const found = await entry.open();
			if (chosen !== entry) return;
			opened = { ...found, manifest: personal(found.manifest) };
			for (const field of opened.manifest.fields) void lookUp(field);
		} catch (error) {
			if (chosen === entry) failed = nativeErrorMessage(error);
		} finally {
			if (chosen === entry) opening = false;
		}
	}
	function back() {
		chosen = undefined;
		opened = undefined;
	}

	async function addRepository() {
		const address = (
			await app.dialogs.prompt({
				title: 'Use a Git Repository',
				message: `New projects start as a copy of its files, without its history. With a ${MANIFEST} in it, the repository has its own form.`,
				placeholder: 'owner/name, or a link',
				okLabel: 'Add',
				validate: (v) => (parseRepository(v) ? undefined : 'Type owner/name for GitHub, or an https or ssh address. A branch goes behind it: owner/name#branch')
			})
		)?.trim();
		if (!address || !service) return;
		service.setRepositories((list) => (list.includes(address) ? list : [...list, address]));
		const entry = service.repository(address);
		if (entry) await choose(entry);
	}
	/** The form as text, or the folder when there is no form. */
	async function edit(folder: string) {
		const file = join(folder, MANIFEST);
		if (await statPath(file).catch(() => null)) await app.run('file.openPath', file);
		else await app.project.open(folder);
	}
	async function remove(entry: Entry) {
		if (entry.address) {
			const { address } = entry;
			service?.setRepositories((list) => list.filter((a) => a !== address));
			service?.forget(address);
			back();
			app.notifications.notify({ severity: 'info', title: `Removed "${entry.name}"`, actions: [{ label: 'Undo', run: () => service?.setRepositories((list) => [...list, address]) }] });
			return;
		}
		if (!entry.folder) return;
		const answer = await app.dialogs.confirm({
			title: `Delete the template "${entry.name}"?`,
			message: isTauri() ? `Its folder goes to the recycle bin: ${entry.folder}` : `Its folder is deleted for good: ${entry.folder}`,
			buttons: [
				{ id: 'yes', label: 'Delete', kind: 'danger' },
				{ id: 'no', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'no'
		});
		if (answer !== 'yes') return;
		try {
			await deletePaths([entry.folder], !isTauri());
			back();
			await service?.load();
		} catch (error) {
			app.reportError(error, 'The template was not deleted');
		}
	}

	// ---- the form ------------------------------------------------------------------

	let typed = $state<Values>({});
	/** Commands whose box was changed. */
	let ticked = $state<Record<string, boolean>>({});
	let versions = $state<Record<string, Option[]>>({});
	let parent = $state('');
	let withGit = $state(app.settings.get('templates.git'));
	let busy = $state('');
	let tried = $state(false);

	const keyOf = (f: TemplateField) => `${f.source} ${f.min ?? ''}`;
	const optionsOf = (f: TemplateField): Option[] => (f.source ? versions[keyOf(f)] : undefined) ?? f.options;
	async function lookUp(field: TemplateField) {
		if (!field.source || versions[keyOf(field)]) return;
		// The lists of pack formats are our own.
		if (!app.settings.get('templates.lookup') && !['datapack', 'resource-pack'].includes(field.source)) return;
		try {
			const list = await versionOptions(field.source, field.min);
			if (list.length) versions[keyOf(field)] = list;
		} catch (error) {
			app.log.info(`Versions of ${field.source} could not be looked up: ${nativeErrorMessage(error)}`);
		}
	}

	const manifest = $derived(opened?.manifest);
	const values = $derived(manifest ? withDefaults(manifest, typed, optionsOf) : {});
	const fields = $derived.by(() => {
		if (!manifest) return [];
		return manifest.fields.filter((f) => holds(f.when, values)).map((field) => ({ field, wrong: problem(field, values[field.id]!) }));
	});
	/** What depends on values that are looked up is left as its place. */
	const preview = $derived.by(() => {
		if (!opened || !manifest) return undefined;
		try {
			const all: Values = { ...values };
			for (const [id, v] of Object.entries(manifest.values)) {
				all[id] = typeof v === 'string' ? fill(v, all) : Array.isArray(v) ? fill(v.find((c) => holds(c.when, all))?.value ?? '', all) : '1.0';
			}
			const icons = manifest.icons.filter((i) => holds(i.when, all)).map((i) => fill(i.path, all));
			return {
				files: [...planFiles(manifest, opened.files.paths, all).map((f) => f.path), ...icons, ...(manifest.include.includes('gradle-wrapper') ? ['gradlew', 'gradlew.bat', 'gradle/wrapper/'] : [])].sort(),
				commands: isMobile ? [] : commandsFor(manifest, all, os === 'windows').map((c, i) => ({ ...c, i }))
			};
		} catch (error) {
			return { problem: nativeErrorMessage(error), files: [], commands: [] };
		}
	});
	const target = $derived.by(() => {
		try {
			return manifest && projectFolder(manifest, values, parent);
		} catch {
			return undefined;
		}
	});
	/** Commands of others are only run when somebody turns them on. */
	const isOn = (c: { run: string; optional?: boolean }) => ticked[c.run] ?? (chosen?.origin === 'builtin' && !c.optional);

	onMount(async () => {
		const chosenFolder = app.settings.get('templates.location').trim();
		const last = app.project.root ?? app.project.recent[0];
		const beside = last && dirname(last);
		if (chosenFolder) parent = chosenFolder;
		// In the browser nothing can be made next to the folders that were opened.
		else if (beside && (isTauri() || beside.length > 1)) parent = beside;
		else if (app.project.root) parent = app.project.root;
		else parent = (await getKnownPaths()).documents ?? '';
	});

	async function make() {
		if (!opened || !manifest || busy) return;
		tried = true;
		if (fields.some((f) => f.wrong)) return;
		if (!parent) return void (failed = 'Choose a folder for the project first.');
		failed = '';
		busy = 'Making the project';
		const commands = (preview?.commands ?? []).filter(isOn).map((c) => c.run);
		try {
			const made = await createProject(app, manifest, opened.files, $state.snapshot(values), { parent, git: withGit, lookup: app.settings.get('templates.lookup') }, (message) => (busy = message));
			const how = isTauri() && !isMobile ? app.settings.get('templates.open') : app.settings.get('templates.open') === 'no' ? 'no' : 'here';
			app.project.notifyChanged([parent, made.folder]);
			if (how === 'here') await app.project.open(made.folder);
			else if (how === 'window') await openNewWindow(made.folder);
			if (how === 'here' && made.open) await app.run('file.openPath', made.open);
			await runCommands(app, commands, made.folder);
			if (how === 'no') app.notifications.success('The project is ready', made.folder);
			tried = false;
			typed = {};
			if (how === 'here') await editor.close();
		} catch (error) {
			failed = nativeErrorMessage(error);
		} finally {
			busy = '';
		}
	}
</script>

<div class={['page', chosen && 'chosen']}>
	<aside>
		<div class="top"><SearchInput bind:value={query} placeholder="Find a template" label="Find a template" /></div>
		<div class="list">
			{#each groups as [category, entries] (category)}
				<h3>{category}</h3>
				<ul>
					{#each entries as entry (entry.id)}
						{@const Icon = iconOf(entry)}
						<li>
							<button type="button" aria-pressed={chosen?.id === entry.id} onclick={() => choose(entry)}>
								<Icon size={18} aria-hidden="true" />
								<span>{entry.name}<small>{entry.error ? 'Its form has a mistake' : entry.description}</small></span>
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				{#if service && !service.loading}<p class="none">{query ? 'No template has these words.' : 'There are no templates yet.'}</p>{/if}
			{/each}
		</div>
		<div class="own">
			<Button size="sm" onclick={addRepository}>Git Repository…</Button>
			<Button size="sm" onclick={() => app.run('templates.saveFolder')}>From a Folder…</Button>
			<Button size="sm" onclick={() => app.run('templates.new')}>Empty Template…</Button>
		</div>
	</aside>

	{#if chosen}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				void make();
			}}
		>
			<header>
				<span class="back"><IconButton icon={ArrowLeft} size={16} label="All Templates" onclick={back} /></span>
				<div>
					<h2>{chosen.name}</h2>
					<p>{opened?.manifest.description ?? chosen.description}</p>
				</div>
				{#if chosen.origin === 'repository'}
					<IconButton
						icon={RefreshCw}
						size={15}
						label="Get It Again"
						onclick={() => {
							service?.forget(chosen!.address!);
							void choose(chosen!);
						}}
					/>
				{:else if chosen.origin === 'own'}
					<IconButton icon={Pencil} size={15} label="Edit This Template" onclick={() => edit(chosen!.folder!)} />
				{/if}
				{#if chosen.origin !== 'builtin'}<IconButton icon={Trash} size={15} label={chosen.address ? 'Remove From the List' : 'Delete This Template'} onclick={() => remove(chosen!)} />{/if}
			</header>

			{#if opening}
				<p class="note" role="status">{chosen.origin === 'repository' ? 'Getting the repository…' : 'Opening…'}</p>
			{:else if opened}
				{#each fields as { field, wrong } (field.id)}
					{#if field.type === 'boolean'}
						<label class="check"><input type="checkbox" checked={values[field.id] === 'true'} onchange={(e) => (typed[field.id] = String(e.currentTarget.checked))} />{field.label}{#if field.help}<small>{fill(field.help, values)}</small>{/if}</label>
					{:else}
						<label>
							<span>{field.label}{#if !field.required}{' '}<small>(optional)</small>{/if}</span>
							{#if field.type === 'text'}
								<input
									value={values[field.id]}
									spellcheck="false"
									autocapitalize="off"
									autocomplete="off"
									aria-invalid={!!wrong && (tried || field.id in typed)}
									oninput={(e) => (typed[field.id] = e.currentTarget.value)}
								/>
							{:else}
								<Select value={values[field.id]!} options={optionsOf(field)} onchange={(v) => (typed[field.id] = v)} label={field.label} />
							{/if}
							{#if wrong && (tried || field.id in typed)}<small class="wrong">{wrong}</small>{:else if field.help}<small>{fill(field.help, values)}</small>{/if}
						</label>
					{/if}
				{/each}

				<label>
					<span>Folder</span>
					<span class="row">
						<input bind:value={parent} spellcheck="false" autocapitalize="off" readonly={!isTauri()} />
						<IconButton icon={FolderOpen} size={15} label="Choose a Folder" onclick={async () => (parent = (await pickFolder('Folder for the new project')) ?? parent)} />
					</span>
					{#if target}<small>Becomes {target}</small>{/if}
				</label>
				<label class="check"><input type="checkbox" bind:checked={withGit} />Start a git repository</label>

				{#if preview?.problem}
					<p class="wrong"><TriangleAlert size={14} aria-hidden="true" /> The template has a mistake. {preview.problem}</p>
				{:else if preview}
					{#if preview.commands.length}
						<fieldset>
							<legend>{isTauri() ? 'Then run in the terminal' : 'Then run this yourself in the folder'}</legend>
							{#if chosen.origin !== 'builtin' && isTauri()}<small>These come with the template. Only turn on what you know and trust.</small>{/if}
							{#each preview.commands as command (command.i)}
								<label class="check">
									{#if isTauri()}<input type="checkbox" checked={isOn(command)} onchange={(e) => (ticked[command.run] = e.currentTarget.checked)} />{/if}
									<span>{#if command.label}{command.label}<br />{/if}<code>{command.run}</code></span>
								</label>
							{/each}
						</fieldset>
					{/if}
					<details>
						<summary>{preview.files.length} {preview.files.length === 1 ? 'file' : 'files'}</summary>
						<ul class="files">{#each preview.files.slice(0, 300) as file (file)}<li>{file}</li>{/each}</ul>
						{#if preview.files.length > 300}<small>and {preview.files.length - 300} more</small>{/if}
					</details>
				{/if}
			{/if}
			{#if failed}<p class="wrong" role="alert"><TriangleAlert size={14} aria-hidden="true" /> {failed}</p>{/if}
			{#if opened}
				<footer>
					<Button variant="primary" type="submit" disabled={!!busy || !!preview?.problem}>Create Project</Button>
					{#if busy}<span class="note" role="status">{busy}</span>{/if}
				</footer>
			{/if}
		</form>
	{:else}
		<div class="empty"><EmptyState title="New project">Choose what you want to make. Your own folders and Git repositories can be templates too.</EmptyState></div>
	{/if}
</div>

<style>
	.page {
		container-type: inline-size;
		display: flex;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	aside {
		display: flex;
		flex: 0 0 clamp(220px, 34%, 330px);
		flex-direction: column;
		border-right: var(--cc-border-width) solid var(--cc-border);
	}
	.top {
		padding: var(--cc-space-3);
	}
	.list {
		flex: 1;
		overflow: auto;
	}
	h3 {
		margin: var(--cc-space-3) 0 var(--cc-space-1);
		padding: 0 var(--cc-space-3);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li button {
		display: flex;
		gap: var(--cc-space-3);
		width: 100%;
		padding: var(--cc-space-2) var(--cc-space-3);
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	li button :global(svg) {
		flex: none;
		margin-top: 1px;
		color: var(--cc-fg-muted);
	}
	li button span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	li button:hover,
	li button[aria-pressed='true'] {
		background: var(--cc-bg-hover);
	}
	li button[aria-pressed='true'] {
		box-shadow: inset 2px 0 var(--cc-accent);
	}
	li small {
		display: block;
	}
	small {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		overflow-wrap: anywhere;
	}
	.own {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-2);
		padding: var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.none {
		margin: 0;
		padding: var(--cc-space-3);
		color: var(--cc-fg-subtle);
	}
	.empty {
		flex: 1;
	}
	form {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: var(--cc-space-4);
		min-width: 0;
		padding: var(--cc-space-4) var(--cc-space-5, 20px);
		overflow: auto;
	}
	form > * {
		flex: none;
		box-sizing: border-box;
		width: 100%;
		max-width: 560px;
	}
	header {
		display: flex;
		align-items: flex-start;
		gap: var(--cc-space-2);
	}
	header div {
		flex: 1;
		min-width: 0;
	}
	h2 {
		margin: 0;
		font-size: var(--cc-font-size-lg);
		overflow-wrap: anywhere;
	}
	header p,
	.note {
		margin: 2px 0 0;
		color: var(--cc-fg-muted);
		overflow-wrap: anywhere;
	}
	.back {
		display: none;
	}
	label {
		display: grid;
		gap: 4px;
	}
	.check {
		display: flex;
		align-items: baseline;
		gap: var(--cc-space-2);
	}
	.check input {
		flex: none;
		margin: 0;
		transform: translateY(1px);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	input:not([type='checkbox']) {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		height: 28px;
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	input[aria-invalid='true'] {
		border-color: var(--cc-danger);
	}
	.wrong {
		margin: 0;
		color: var(--cc-danger);
		overflow-wrap: anywhere;
	}
	.wrong :global(svg) {
		vertical-align: -2px;
	}
	fieldset {
		display: grid;
		gap: var(--cc-space-2);
		margin: 0;
		padding: var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
	}
	code {
		color: var(--cc-fg-muted);
		font-family: var(--cc-font-mono);
		font-size: 12px;
		overflow-wrap: anywhere;
	}
	summary {
		color: var(--cc-fg-muted);
		cursor: pointer;
	}
	.files {
		padding: var(--cc-space-2) 0 0 var(--cc-space-4);
		color: var(--cc-fg-muted);
		font-family: var(--cc-font-mono);
		font-size: 12px;
		line-height: 1.6;
		overflow-wrap: anywhere;
	}
	footer {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
	}
	footer .note {
		margin: 0;
	}
	:global(:root.cc-touch) .page input:not([type='checkbox']) {
		height: 38px;
	}
	/* Narrow: the list first, then the form in its place. */
	@container (max-width: 560px) {
		aside {
			flex: 1;
			border-right: none;
		}
		.empty {
			display: none;
		}
		.page.chosen aside {
			display: none;
		}
		.page.chosen .back {
			display: block;
		}
	}
</style>
