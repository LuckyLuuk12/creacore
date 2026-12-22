<script lang="ts">
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Trash from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import { draggingFiles, droppedItems, localPaths } from '#lib/app/external-files.ts';
	import { nativeErrorMessage, pickFolder } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import { explorerState } from '#lib/modules/explorer/state.svelte.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { EMPTY_AUTOMATION, newStep, parseAutomation, STEP_NAMES, writeAutomation, type Automation, type Plan, type Step } from './automation';
	import { inputsOf } from './inputs.svelte';
	import { canUndo, plan as makePlan, noTrash, run, undo, type Outcome } from './run';

	/** The steps on one side, what they make of the chosen files on the other. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const file = $derived(editor.document.model as TextFileModel);
	const inputs = $derived(inputsOf(editor.document));

	const read = $derived.by((): { automation: Automation; error?: string } => {
		try {
			return { automation: parseAutomation(file.text) };
		} catch (error) {
			return { automation: EMPTY_AUTOMATION, error: nativeErrorMessage(error) };
		}
	});
	const automation = $derived(read.automation);

	let plan = $state.raw<Plan>({ jobs: [], skipped: [] });
	let outcomes = $state.raw<Outcome[]>([]);
	let stop = $state.raw<AbortController>();
	let shown = $state(200);
	const busy = $derived(!!stop);
	const problems = $derived(plan.jobs.filter((j) => j.error).length);
	const ready = $derived(plan.jobs.length - problems);
	const byFile = $derived(new Map(outcomes.map((o) => [o.job.from, o])));

	$effect(() => {
		const [wanted, files] = [automation, inputs.files];
		if (outcomes.length || busy) return;
		// A moment after the last key, as it looks in the target folders.
		let current = true;
		const timer = setTimeout(() => void makePlan(wanted, files).then((p) => current && (plan = p), (e: unknown) => app.reportError(e, 'Could not look at the files')), 120);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});

	function change(next: Partial<Automation>) {
		if (file.readOnly || busy) return;
		outcomes = [];
		file.text = writeAutomation({ ...automation, ...next });
		editor.document.dirty = true;
		app.documents.notifyContentChanged(editor.document);
	}
	const setStep = (i: number, step: Step) => change({ steps: automation.steps.map((s, j) => (j === i ? step : s)) });
	const removeStep = (i: number) => change({ steps: automation.steps.filter((_, j) => j !== i) });
	function moveStep(i: number, by: number) {
		const steps = [...automation.steps];
		const [step] = steps.splice(i, 1);
		steps.splice(i + by, 0, step!);
		change({ steps });
	}

	async function add(paths: string[]) {
		outcomes = [];
		await inputs.add(paths).catch((e: unknown) => app.reportError(e, 'Could not add the files'));
	}
	function addSelected() {
		const paths = explorerState.model?.selectedPaths() ?? [];
		if (paths.length) void add(paths);
		else app.notifications.info('Nothing is selected in the explorer');
	}
	async function addFolder() {
		const path = await pickFolder('Files of Folder');
		if (path) await add([path]);
	}
	function drop(event: DragEvent) {
		const own = event.dataTransfer?.getData('application/x-creacore-paths');
		if (!own && !draggingFiles(event.dataTransfer)) return;
		event.preventDefault();
		event.stopPropagation();
		if (own) void add(JSON.parse(own) as string[]);
		else void droppedItems(event).then((items) => localPaths(app, items)).then(add);
	}

	async function start() {
		const { jobs } = plan;
		if (automation.originals === 'trash') {
			const answer = await app.dialogs.confirm({
				title: `Replace ${ready} ${ready === 1 ? 'file' : 'files'}?`,
				message: `${noTrash ? 'Each original is deleted for good once its result is made: there is no trash here.' : 'Each original goes to the trash once its result is made.'} Files that only get another name or place are moved.`,
				buttons: [
					{ id: 'run', label: 'Replace', kind: 'primary' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (answer !== 'run') return;
		}
		stop = new AbortController();
		outcomes = [];
		try {
			await run(app, automation, jobs, (o) => (outcomes = [...outcomes, o]), stop.signal);
		} finally {
			stop = undefined;
		}
		const failed = outcomes.filter((o) => o.error).length;
		const done = outcomes.length - failed;
		if (failed) app.notifications.warn(`${done} of ${jobs.length} files are done`, `${failed} could not be made. Their originals are untouched.`);
		else app.notifications.success(`${done} ${done === 1 ? 'file is' : 'files are'} done`);
	}
	async function takeBack() {
		try {
			await undo(app, outcomes);
			app.notifications.info('The results are taken back');
		} catch (error) {
			app.reportError(error, 'Not everything could be taken back');
		}
		outcomes = [];
	}
	const relative = (path: string) => app.project.relative(path) ?? path;
	const whole = (event: Event, fallback: number) => {
		const value = (event.currentTarget as HTMLInputElement).valueAsNumber;
		return Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
	};
	const kinds: Step['type'][] = ['only', 'resize', 'convert', 'rename'];
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="automation" ondragover={(e) => draggingFiles(e.dataTransfer) || e.dataTransfer?.types.includes('application/x-creacore-paths') ? e.preventDefault() : undefined} ondrop={drop}>
	{#if read.error}
		<EmptyState title="This automation cannot be read">{read.error}</EmptyState>
	{:else}
		<section class="steps" aria-label="Steps">
			<h2>Steps</h2>
			<ol>
				{#each automation.steps as step, i (i)}
					<li>
						<header>
							<strong>{i + 1}. {STEP_NAMES[step.type]}</strong>
							<IconButton icon={ArrowUp} size={14} label="Move up" disabled={busy || i === 0} onclick={() => moveStep(i, -1)} />
							<IconButton icon={ArrowDown} size={14} label="Move down" disabled={busy || i === automation.steps.length - 1} onclick={() => moveStep(i, 1)} />
							<IconButton icon={Trash} size={14} label="Remove step" disabled={busy} onclick={() => removeStep(i)} />
						</header>
						<fieldset disabled={busy}>
							{#if step.type === 'only'}
								<label>Names like <input value={step.match} spellcheck="false" oninput={(e) => setStep(i, { ...step, match: e.currentTarget.value })} /></label>
							{:else if step.type === 'resize'}
								<label>Width at most <input type="number" min="0" value={step.width || ''} placeholder="Any" oninput={(e) => setStep(i, { ...step, width: whole(e, 0) })} /></label>
								<label>Height at most <input type="number" min="0" value={step.height || ''} placeholder="Any" oninput={(e) => setStep(i, { ...step, height: whole(e, 0) })} /></label>
								<p>Pictures keep their shape. Smaller ones stay as they are.</p>
							{:else if step.type === 'convert'}
								<label>To <input value={step.to} list="automation-types" spellcheck="false" autocapitalize="off" oninput={(e) => setStep(i, { ...step, to: e.currentTarget.value.toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/^\./, '') })} /></label>
								{#if step.to === 'jpg' || step.to === 'jpeg' || step.to === 'webp'}
									<label>Quality <input type="range" min="1" max="100" value={step.quality} oninput={(e) => setStep(i, { ...step, quality: whole(e, 85) })} /> {step.quality}</label>
								{:else if step.to !== 'png' && !app.context.get('converterAvailable')}
									<p>Here only png, jpg and webp can be made. Other types need the desktop app.</p>
								{/if}
							{:else}
								<label>New name <input value={step.pattern} spellcheck="false" oninput={(e) => setStep(i, { ...step, pattern: e.currentTarget.value })} /></label>
								<label>Find <input value={step.find} spellcheck="false" oninput={(e) => setStep(i, { ...step, find: e.currentTarget.value })} /></label>
								<label>Replace with <input value={step.replace} spellcheck="false" oninput={(e) => setStep(i, { ...step, replace: e.currentTarget.value })} /></label>
								<label>Letters
									<select value={step.letters} onchange={(e) => setStep(i, { ...step, letters: e.currentTarget.value as typeof step.letters })}>
										<option value="keep">As they are</option><option value="lower">lower case</option><option value="upper">UPPER CASE</option><option value="title">Every Word</option>
									</select>
								</label>
								<label>Numbers from <input type="number" min="0" value={step.start} oninput={(e) => setStep(i, { ...step, start: whole(e, 1) })} /></label>
								<p>{'{name}'} the name, {'{n}'} or {'{n:3}'} a number, {'{date}'} the day the file was changed, {'{folder}'} its folder.</p>
							{/if}
						</fieldset>
					</li>
				{/each}
			</ol>
			<div class="add">
				{#each kinds as type (type)}<Button size="sm" disabled={busy} onclick={() => change({ steps: [...automation.steps, newStep(type)] })}>+ {STEP_NAMES[type]}</Button>{/each}
			</div>
			<h2>Results</h2>
			<fieldset disabled={busy}>
				<label>In folder <input value={automation.folder} placeholder="Beside each file" spellcheck="false" oninput={(e) => change({ folder: e.currentTarget.value })} /></label>
				<Button size="sm" onclick={async () => { const path = await pickFolder('Folder for the Results'); if (path) change({ folder: path }); }}>Choose…</Button>
				<p>From each file's own folder, or a whole path. {'{type}'}, {'{year}'}, {'{month}'} and {'{folder}'} sort files into folders.</p>
				<label>Originals
					<select value={automation.originals} onchange={(e) => change({ originals: e.currentTarget.value as Automation['originals'] })}>
						<option value="keep">Stay where they are</option><option value="trash">{noTrash ? 'Are replaced (deleted for good)' : 'Are replaced (to the trash)'}</option>
					</select>
				</label>
			</fieldset>
		</section>

		<section class="files" aria-label="Files">
			<div class="bar">
				<Button size="sm" disabled={busy} onclick={addSelected}>Add Selected in Explorer</Button>
				<Button size="sm" disabled={busy} onclick={addFolder}>Add Folder…</Button>
				{#if inputs.files.length}<Button size="sm" variant="ghost" disabled={busy} onclick={() => ((inputs.files = []), (outcomes = []))}>Clear</Button>{/if}
				<span class="grow" role="status">
					{#if busy}{outcomes.length} of {plan.jobs.length}{:else if problems && !outcomes.length}{problems} cannot be made{/if}
				</span>
				{#if busy}<Button size="sm" onclick={() => stop?.abort()}>Stop</Button>
				{:else if outcomes.length}
					{#if canUndo(outcomes)}<Button size="sm" onclick={takeBack}>Undo</Button>{/if}
					<Button size="sm" onclick={() => (outcomes = [])}>Again</Button>
				{:else}<Button size="sm" variant="primary" disabled={!ready} onclick={start}>Run on {ready} {ready === 1 ? 'File' : 'Files'}</Button>{/if}
			</div>
			{#if inputs.tooMany}<p class="note">Only the first 5000 files are taken.</p>{/if}
			{#if !inputs.files.length}
				<EmptyState title="No files yet">Drop files or folders here, or add those selected in the explorer.</EmptyState>
			{:else}
				<div class="list">
					<table>
						<thead><tr><th>File</th><th>Result</th><th class="x"></th></tr></thead>
						<tbody>
							{#each plan.jobs.slice(0, shown) as job (job.from)}
								{@const outcome = byFile.get(job.from)}
								{@const error = outcome?.error ?? job.error}
								<tr class:done={outcome && !outcome.error}>
									<td title={job.from}>{basename(job.from)}</td>
									<td title={job.to} class:bad={!!error}>
										{#if error}{error}{:else if outcome}<button type="button" class="link" onclick={() => void app.run('file.openPath', outcome.outputs[0])}>{relative(outcome.outputs[0]!)}</button>{outcome.outputs.length > 1 ? ` and ${outcome.outputs.length - 1} more` : ''}{:else}{relative(job.to)}{/if}
									</td>
									<td class="x">{#if !busy && !outcomes.length}<IconButton icon={X} size={12} label="Leave out" onclick={() => inputs.remove(job.from)} />{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
					{#if plan.jobs.length > shown}<Button size="sm" onclick={() => (shown += 500)}>Show more</Button>{/if}
					{#if plan.skipped.length}<p class="note">{plan.skipped.length} left out by "{STEP_NAMES.only}"</p>{/if}
				</div>
			{/if}
		</section>
	{/if}
	<datalist id="automation-types">{#each ['webp', 'jpg', 'png', ...(app.context.get('converterAvailable') ? ['pdf', 'gif', 'avif', 'mp4', 'mp3', 'ogg', 'docx', 'html', 'txt'] : [])] as type (type)}<option value={type}></option>{/each}</datalist>
</div>

<style>
	.automation {
		container-type: inline-size;
		display: flex;
		flex-wrap: wrap;
		height: 100%;
		overflow: auto;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.steps {
		box-sizing: border-box;
		width: 340px;
		max-height: 100%;
		overflow: auto;
		padding: var(--cc-space-3);
		border-right: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
	}
	.files {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		max-height: 100%;
	}
	@container (max-width: 640px) {
		.steps,
		.files {
			flex: none;
			width: 100%;
			max-height: none;
			border-right: none;
		}
	}
	h2 {
		margin: var(--cc-space-3) 0 var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
	}
	h2:first-child {
		margin-top: 0;
	}
	ol {
		display: grid;
		gap: var(--cc-space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		padding: var(--cc-space-2) var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-editor);
	}
	header {
		display: flex;
		align-items: center;
	}
	strong {
		flex: 1;
		font-weight: 600;
	}
	fieldset {
		display: grid;
		gap: var(--cc-space-2);
		margin: 0;
		padding: 0;
		border: none;
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		color: var(--cc-fg-muted);
	}
	input:not([type='range']),
	select {
		box-sizing: border-box;
		flex: 1;
		min-width: 0;
		height: 28px;
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	input[type='range'] {
		flex: 1;
		min-width: 0;
	}
	p,
	.note {
		margin: 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.note {
		padding: var(--cc-space-2) var(--cc-space-3);
	}
	.add,
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		margin-top: var(--cc-space-2);
	}
	.bar {
		margin: 0;
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.grow {
		flex: 1;
		color: var(--cc-fg-muted);
		text-align: right;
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
	.x {
		width: 28px;
		padding: 0 4px;
	}
	.bad {
		color: var(--cc-danger);
	}
	.link {
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-syntax-link);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
</style>
