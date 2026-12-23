<script lang="ts">
	import Files from '@lucide/svelte/icons/files';
	import FileCode from '@lucide/svelte/icons/file-code';
	import ImageDown from '@lucide/svelte/icons/image-down';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Pencil from '@lucide/svelte/icons/pencil';
	import PenTool from '@lucide/svelte/icons/pen-tool';
	import Workflow from '@lucide/svelte/icons/workflow';
	import { DropdownMenu } from 'bits-ui';
	import { tick } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { basename, extname } from '#lib/core/paths/paths.ts';
	import { editText, undoKey } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import { newDrawing, VECTOR_EDITOR } from '#lib/modules/vector/index.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { DrawioDiagram } from './drawio-edit';
	import DrawingStage from './DrawingStage.svelte';
	import type { Diagram } from './edit';
	import { ExcalidrawDiagram } from './excalidraw-edit';
	import { saveDiagram } from './export';

	/** Shows diagrams of draw.io and Excalidraw, and changes them in the file itself. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const file = $derived(basename(editor.document.resource ?? editor.document.title));
	const name = $derived(file.replace(/\.[^.]+$/, ''));
	let diagram = $state.raw<Diagram>();
	let error = $state<string>();
	let zoom = $state(1);
	let stage = $state<DrawingStage>();
	let edit = $state(app.settings.get('diagrams.edit'));
	const canChange = $derived(edit && !model.readOnly);

	/** The text that belongs to the diagram on the screen. */
	let known: string | undefined;
	const plain = (text: string) => text.replace(/\r\n?/g, '\n');
	$effect(() => {
		const text = model.text;
		if (!model.loaded || plain(text) === known) return;
		let gone = false;
		void (extname(file) === 'excalidraw' ? ExcalidrawDiagram : DrawioDiagram).open(text).then(
			(next) => {
				if (gone) return;
				// The same page as before, also after an undo.
				next.page = Math.max(0, Math.min(diagram?.page ?? 0, (next.pages?.length ?? 1) - 1));
				[diagram, error, known] = [next, undefined, plain(text)];
			},
			(e) => {
				if (!gone) [error, known] = [e instanceof Error ? e.message : String(e), undefined];
			}
		);
		return () => (gone = true);
	});
	function change(next: Diagram) {
		const text = next.toString();
		known = plain(text);
		diagram = next;
		editText(app, editor, text);
	}
	function show(page: number) {
		const next = diagram!.clone();
		next.page = page;
		diagram = next;
		void tick().then(() => stage?.fit());
	}
	const pages = $derived(diagram?.pages);
	async function namePage(add: boolean) {
		const value = await app.dialogs.prompt({ title: 'Name of the Page', value: add ? `Page-${pages!.length + 1}` : pages![diagram!.page]! });
		if (!value?.trim() || !diagram) return;
		const next = diagram.clone();
		if (add) next.addPage(value.trim());
		else next.renamePage(value.trim());
		change(next);
	}
	function removePage() {
		const next = diagram!.clone();
		next.removePage();
		change(next);
	}
	const svg = () => stage?.svg() ?? '';
	const canEdit = $derived(!!app.editors.get(VECTOR_EDITOR));
</script>

<SplitEditor {editor} id="diagram" label="Diagram Toolbar" viewIcon={Workflow} viewLabel="Diagram" edits={edit}>
	{#snippet tools()}
		<Hideable id="diagram.zoom" label="Zoom">
			<span class="tools"><IconButton icon={Maximize} size={15} label="Show the Whole Diagram" onclick={() => stage?.fit()} />{Math.round(zoom * 100)}%</span>
		</Hideable>
		{#if pages && diagram && (pages.length > 1 || canChange)}
			<Hideable id="diagram.pages" label="Pages">
				<span class="tools">
					{#if pages.length > 1}<Select small label="Page" value={String(diagram.page)} options={pages.map((p, i) => ({ value: String(i), label: p }))} onchange={(i) => show(Number(i))} />{/if}
					{#if canChange}
						<DropdownMenu.Root>
							<DropdownMenu.Trigger>{#snippet child({ props })}<IconButton {...props} icon={Files} size={15} label="Pages" />{/snippet}</DropdownMenu.Trigger>
							<DropdownMenu.Portal>
								<DropdownMenu.Content class="cc-menu-content" sideOffset={4} collisionPadding={8}>
									<DropdownMenu.Item class="cc-menu-item" onSelect={() => void namePage(true)}><span class="cc-menu-label">Add Page…</span></DropdownMenu.Item>
									<DropdownMenu.Item class="cc-menu-item" onSelect={() => void namePage(false)}><span class="cc-menu-label">Rename Page…</span></DropdownMenu.Item>
									<DropdownMenu.Item class="cc-menu-item" disabled={pages.length < 2} onSelect={removePage}><span class="cc-menu-label">Delete Page</span></DropdownMenu.Item>
								</DropdownMenu.Content>
							</DropdownMenu.Portal>
						</DropdownMenu.Root>
					{/if}
				</span>
			</Hideable>
		{/if}
		{#if !model.readOnly}
			<Hideable id="diagram.edit" label="Edit">
				<IconButton icon={Pencil} size={15} label="Edit the Diagram" text="Edit" display="both" active={edit} onclick={() => (edit = !edit)} />
			</Hideable>
		{/if}
		{#if canEdit}
			<Hideable id="diagram.copy" label="Edit a Copy">
				<IconButton icon={PenTool} size={15} label="Edit a Copy as Vector Drawing" onclick={() => newDrawing(app, svg(), `${name}.svg`)} />
			</Hideable>
		{/if}
		<Hideable id="diagram.export" label="Save as Picture">
			<span class="tools">
				<IconButton icon={ImageDown} size={15} label="Save as PNG…" onclick={() => saveDiagram(app, svg(), name, 'png', diagram?.background)} />
				<IconButton icon={FileCode} size={15} label="Save as SVG…" onclick={() => saveDiagram(app, svg(), name, 'svg')} />
			</span>
		</Hideable>
	{/snippet}
	{#snippet view()}
		{#if error}<EmptyState title="The diagram cannot be shown">{error}</EmptyState>
		{:else if diagram}<DrawingStage bind:this={stage} bind:zoom {diagram} label={name} onchange={canChange ? change : undefined} onundo={(e) => undoKey(editor, e)} />{/if}
	{/snippet}
</SplitEditor>

<style>
	.tools {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
</style>
