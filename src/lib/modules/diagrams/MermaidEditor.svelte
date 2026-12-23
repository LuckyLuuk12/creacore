<script lang="ts">
	import FileCode from '@lucide/svelte/icons/file-code';
	import ImageDown from '@lucide/svelte/icons/image-down';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Workflow from '@lucide/svelte/icons/workflow';
	import { getApp } from '#lib/app/app-context.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { stem } from '#lib/core/paths/paths.ts';
	import { drawMermaid } from '#lib/modules/markdown/mermaid.ts';
	import { editText } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import DiagramPane from './DiagramPane.svelte';
	import { saveDiagram } from './export';
	import { TEMPLATES } from './templates';

	/** A Mermaid diagram that is drawn while its text is typed. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	let svg = $state.raw('');
	let error = $state<string>();
	let zoom = $state(1);
	let pane = $state<DiagramPane>();
	let theme = $state('auto');
	let latest = 0;
	const drawn = $derived(theme === 'auto' ? undefined : theme);

	$effect(() => {
		const [text, look] = [model.text, drawn];
		void app.settings.get('workbench.colorTheme');
		if (!model.loaded) return;
		const turn = ++latest;
		const timer = setTimeout(
			async () => {
				if (!text.trim()) return ((svg = ''), (error = undefined));
				try {
					const next = await drawMermaid(text, look);
					if (turn === latest) [svg, error] = [next, undefined];
				} catch (e) {
					// The last good drawing stays, so typing does not make it flicker.
					if (turn === latest) error = e instanceof Error ? e.message : String(e);
				}
			},
			svg ? 250 : 0
		);
		return () => clearTimeout(timer);
	});
	const name = $derived(stem(editor.document.resource ?? editor.document.title));
	/** On white paper, whatever the theme of the app. */
	async function save(kind: 'svg' | 'png') {
		try {
			await saveDiagram(app, await drawMermaid(model.text, drawn ?? 'default'), name, kind, drawn === 'dark' ? '#1f2020' : '#ffffff');
		} catch (e) {
			app.reportError(e, 'The diagram has a mistake in it');
		}
	}
</script>

<SplitEditor {editor} id="mermaid" label="Diagram Toolbar" mode="split" viewIcon={Workflow} viewLabel="Diagram" edits>
	{#snippet tools()}
		<Hideable id="mermaid.zoom" label="Zoom">
			<span class="tools"><IconButton icon={Maximize} size={15} label="Show the Whole Diagram" onclick={() => pane?.fit()} />{Math.round(zoom * 100)}%</span>
		</Hideable>
		<Hideable id="mermaid.theme" label="Colours">
			<Select small label="Colours" bind:value={theme} options={[{ value: 'auto', label: 'As the app' }, { value: 'default', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'forest', label: 'Forest' }, { value: 'neutral', label: 'Grey' }]} />
		</Hideable>
		{#if !model.readOnly && !model.text.trim()}
			<Select small label="Start with" value="" placeholder="Start with…" options={TEMPLATES.map((t) => ({ value: t.id, label: t.label }))} onchange={(id) => editText(app, editor, TEMPLATES.find((t) => t.id === id)!.text)} />
		{/if}
		<Hideable id="mermaid.export" label="Save as Picture">
			<span class="tools">
				<IconButton icon={ImageDown} size={15} label="Save as PNG…" onclick={() => save('png')} />
				<IconButton icon={FileCode} size={15} label="Save as SVG…" onclick={() => save('svg')} />
			</span>
		</Hideable>
	{/snippet}
	{#snippet view()}
		<div class="view">
			{#if svg}<DiagramPane bind:this={pane} bind:zoom {svg} label={name} background={drawn && drawn !== 'dark' ? '#ffffff' : drawn ? '#1f2020' : ''} />
			{:else if !error}
				<div class="start">
					<p>Start with an example:</p>
					<div>{#each TEMPLATES as t (t.id)}<button type="button" disabled={model.readOnly} onclick={() => editText(app, editor, t.text)}>{t.label}</button>{/each}</div>
				</div>
			{/if}
			{#if error}<pre class="error">{error}</pre>{/if}
		</div>
	{/snippet}
</SplitEditor>

<style>
	.tools {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.view {
		position: relative;
		height: 100%;
	}
	.error {
		position: absolute;
		inset: auto 8px 8px;
		max-height: 40%;
		margin: 0;
		padding: 8px 10px;
		overflow: auto;
		border: var(--cc-border-width) solid var(--cc-danger);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font-family: var(--cc-font-mono);
		font-size: var(--cc-font-size-xs);
		user-select: text;
	}
	.start {
		padding: 32px 24px;
		color: var(--cc-fg-muted);
		text-align: center;
	}
	.start div {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}
	.start button {
		padding: 6px 12px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
	}
	.start button:hover {
		border-color: var(--cc-accent);
	}
</style>
