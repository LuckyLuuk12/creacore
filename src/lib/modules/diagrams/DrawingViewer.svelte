<script lang="ts">
	import FileCode from '@lucide/svelte/icons/file-code';
	import ImageDown from '@lucide/svelte/icons/image-down';
	import Maximize from '@lucide/svelte/icons/maximize';
	import PenTool from '@lucide/svelte/icons/pen-tool';
	import Workflow from '@lucide/svelte/icons/workflow';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { basename, extname } from '#lib/core/paths/paths.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import { newDrawing, VECTOR_EDITOR } from '#lib/modules/vector/index.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import DiagramPane from './DiagramPane.svelte';
	import { pageSvg, readPages, type Page } from './drawio';
	import { excalidrawSvg, type Scene } from './excalidraw';
	import { saveDiagram } from './export';

	/** Shows diagrams of draw.io and Excalidraw. To change one, a copy goes to the vector editor. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const file = $derived(basename(editor.document.resource ?? editor.document.title));
	const name = $derived(file.replace(/\.[^.]+$/, ''));
	let pages = $state.raw<Page[]>([]);
	let index = $state(0);
	let svg = $state.raw('');
	let background = $state('#ffffff');
	let error = $state<string>();
	let zoom = $state(1);
	let pane = $state<DiagramPane>();

	$effect(() => {
		const text = model.text;
		if (!model.loaded) return;
		let gone = false;
		void (async () => {
			try {
				if (extname(file) === 'excalidraw') {
					const scene = JSON.parse(text || '{}') as Scene;
					const colour = scene.appState?.viewBackgroundColor;
					background = colour && /^#[\da-f]{3,8}$/i.test(colour) ? colour : '#ffffff';
					const next = excalidrawSvg(scene);
					if (!gone) [svg, pages, error] = [next, [], undefined];
				} else {
					const next = await readPages(text);
					if (!gone) [pages, error] = [next, undefined];
				}
			} catch (e) {
				if (!gone) error = e instanceof Error ? e.message : String(e);
			}
		})();
		return () => (gone = true);
	});
	$effect(() => {
		const page = pages[Math.min(index, pages.length - 1)];
		if (page) svg = pageSvg(page);
	});
	const canEdit = $derived(!!app.editors.get(VECTOR_EDITOR));
</script>

<SplitEditor {editor} id="diagram" label="Diagram Toolbar" viewIcon={Workflow} viewLabel="Diagram">
	{#snippet tools()}
		<Hideable id="diagram.zoom" label="Zoom">
			<span class="tools"><IconButton icon={Maximize} size={15} label="Show the Whole Diagram" onclick={() => pane?.fit()} />{Math.round(zoom * 100)}%</span>
		</Hideable>
		{#if pages.length > 1}<Select small label="Page" value={String(index)} options={pages.map((p, i) => ({ value: String(i), label: p.name }))} onchange={(i) => ((index = Number(i)), pane?.fit())} />{/if}
		{#if canEdit}
			<Hideable id="diagram.copy" label="Edit a Copy">
				<IconButton icon={PenTool} size={15} label="Edit a Copy as Vector Drawing" text="Edit a Copy" display="both" onclick={() => newDrawing(app, svg, `${name}.svg`)} />
			</Hideable>
		{/if}
		<Hideable id="diagram.export" label="Save as Picture">
			<span class="tools">
				<IconButton icon={ImageDown} size={15} label="Save as PNG…" onclick={() => saveDiagram(app, svg, name, 'png', background)} />
				<IconButton icon={FileCode} size={15} label="Save as SVG…" onclick={() => saveDiagram(app, svg, name, 'svg')} />
			</span>
		</Hideable>
	{/snippet}
	{#snippet view()}
		{#if error}<EmptyState title="The diagram cannot be shown">{error}</EmptyState>
		{:else if svg}<DiagramPane bind:this={pane} bind:zoom {svg} {background} label={name} />
		{:else}<EmptyState title="This diagram is empty"></EmptyState>{/if}
	{/snippet}
</SplitEditor>

<style>
	.tools {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
</style>
