<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { listDir, nativeErrorMessage, statPath } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { basename, dirname, join } from '#lib/core/paths/paths.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { DEFAULT_RULE, planNames, renameSteps, type PlannedName, type RenameItem } from './rename';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	/** Renames many files at once, with every new name shown first. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as { paths: string[] });
	let rule = $state({ ...DEFAULT_RULE });
	let items = $state.raw<RenameItem[]>([]);
	let taken = $state.raw<ReadonlyMap<string, readonly string[]>>(new Map());
	let done = $state.raw<{ from: string; to: string }[]>();
	let busy = $state(false);

	const folderOf = (path: string) => path.slice(0, path.length - basename(path).length);
	async function load(paths: readonly string[]) {
		const stats = await Promise.all(paths.map((p) => statPath(p).catch(() => null)));
		items = stats.flatMap((s, i) => (s ? [{ dir: folderOf(paths[i]!), name: basename(paths[i]!), isDir: s.isDir, modified: s.modified }] : []));
		const dirs = [...new Set(items.map((i) => i.dir))];
		taken = new Map(await Promise.all(dirs.map(async (d) => [d, (await listDir(dirname(join(d, 'x')), { showHidden: true }).catch(() => [])).map((e) => e.name)] as const)));
	}
	$effect(() => void load(model.paths));

	const plan = $derived.by((): { names: PlannedName[]; error?: string } => {
		try {
			return { names: planNames(items, rule, taken) };
		} catch (error) {
			return { names: [], error: nativeErrorMessage(error) };
		}
	});
	const errors = $derived(plan.names.filter((n) => n.error).length);
	const changes = $derived(plan.names.filter((n, i) => n.name !== items[i]?.name).length);

	async function run(pairs: { from: string; to: string }[]): Promise<boolean> {
		busy = true;
		const finished: { from: string; to: string }[] = [];
		try {
			for (const step of renameSteps(pairs, (p) => `${p}.${Date.now().toString(36)}.renaming`)) {
				// The converter must not take over: only names change here.
				await app.files.rename(step.from, step.to, { participants: false });
				finished.push(step);
			}
			return true;
		} catch (error) {
			// All or nothing: half a renamed series is hard to repair by hand.
			let restored = true;
			for (const step of finished.reverse()) await app.files.rename(step.to, step.from, { participants: false }).catch(() => (restored = false));
			app.notifications.error('Could not rename the files', `${nativeErrorMessage(error)}. ${restored ? 'All names are as before.' : 'Some files kept their new name.'}`);
			return false;
		} finally {
			busy = false;
		}
	}
	async function apply() {
		const pairs = items.map((it, i) => ({ from: it.dir + it.name, to: it.dir + plan.names[i]!.name }));
		if (!(await run(pairs))) return load(model.paths);
		done = pairs;
		model.paths = pairs.map((p) => p.to);
		rule = { ...DEFAULT_RULE };
		await load(model.paths);
		app.notifications.success(`Renamed ${pairs.filter((p) => p.from !== p.to).length} files`);
	}
	async function back() {
		const pairs = done?.map((p) => ({ from: p.to, to: p.from }));
		if (!pairs || !(await run(pairs))) return;
		done = undefined;
		model.paths = pairs.map((p) => p.to);
		await load(model.paths);
	}
</script>

<div class="rename">
	<form onsubmit={(e) => (e.preventDefault(), void apply())}>
		<label>Find <input bind:value={rule.find} spellcheck="false" autocapitalize="off" /></label>
		<label>Replace with <input bind:value={rule.replace} spellcheck="false" autocapitalize="off" /></label>
		<label class="check"><input type="checkbox" bind:checked={rule.matchCase} /> Match case</label>
		<label class="check"><input type="checkbox" bind:checked={rule.regex} /> Regular expression</label>
		<label title="{'{name}'} the name, {'{n}'} a number, {'{n:3}'} a number with 3 digits, {'{date}'} the day it was changed, {'{folder}'} the folder">New name <input bind:value={rule.pattern} spellcheck="false" autocapitalize="off" /></label>
		<label>Numbers from <input type="number" class="short" bind:value={() => rule.start, (v) => (rule.start = Number.isInteger(v) ? v : 1)} /></label>
		<label>Letters
			<Select label="Letters" bind:value={rule.letters} options={choices({ keep: 'As they are', lower: 'lower case', upper: 'UPPER CASE', title: 'Every Word' })} />
		</label>
		<label>Extension
			<Select label="Extension" bind:value={rule.extension} options={choices({ keep: 'As it is', lower: '.jpg', upper: '.JPG' })} />
		</label>
		<p class="hint">{'{name}'} the name, {'{n}'} or {'{n:3}'} a number, {'{date}'} the day the file was changed, {'{folder}'} its folder.</p>
		<div class="actions">
			<Button type="submit" variant="primary" disabled={busy || !changes || errors > 0 || !!plan.error}>Rename {changes || ''}</Button>
			<Button disabled={busy || !done} onclick={back}>Undo Rename</Button>
			<span class="state" role="status">{plan.error ?? (errors ? `${errors} ${errors === 1 ? 'name has' : 'names have'} a problem` : '')}</span>
		</div>
	</form>
	{#if !items.length}
		<EmptyState title="No files">Select files in the explorer and choose Rename Several.</EmptyState>
	{:else}
		<div class="list">
			<table>
				<thead><tr><th>Now</th><th>New name</th></tr></thead>
				<tbody>
					{#each items as it, i (it.dir + it.name)}
						{@const next = plan.names[i]}
						<tr><td title={it.dir + it.name}>{it.name}</td><td class:same={next?.name === it.name} class:bad={!!next?.error}>{next?.name ?? it.name}{#if next?.error}<small>{next.error}</small>{/if}</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>

<style>
	.rename {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2) var(--cc-space-3);
		padding: var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	label {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-2);
		color: var(--cc-fg-muted);
	}
	input:not([type='checkbox']) {
		height: 28px;
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	.short {
		width: 70px;
	}
	.hint {
		flex-basis: 100%;
		margin: 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.actions {
		display: flex;
		flex-basis: 100%;
		align-items: center;
		gap: var(--cc-space-2);
	}
	.state,
	.bad {
		color: var(--cc-danger);
	}
	.list {
		flex: 1;
		overflow: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		table-layout: fixed;
	}
	th,
	td {
		padding: 4px var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		text-align: left;
		overflow-wrap: anywhere;
	}
	th {
		position: sticky;
		top: 0;
		background: var(--cc-bg-panel);
		color: var(--cc-fg-muted);
		font-weight: normal;
	}
	.same {
		color: var(--cc-fg-subtle);
	}
	small {
		display: block;
	}
</style>
