<script lang="ts">
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import type { Component } from 'svelte';
	import AlignCenter from '@lucide/svelte/icons/align-center';
	import AlignLeft from '@lucide/svelte/icons/align-left';
	import AlignRight from '@lucide/svelte/icons/align-right';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Bold from '@lucide/svelte/icons/bold';
	import BringToFront from '@lucide/svelte/icons/bring-to-front';
	import Circle from '@lucide/svelte/icons/circle';
	import Copy from '@lucide/svelte/icons/copy';
	import Eraser from '@lucide/svelte/icons/eraser';
	import FilePlus from '@lucide/svelte/icons/file-plus';
	import Files from '@lucide/svelte/icons/files';
	import Highlighter from '@lucide/svelte/icons/highlighter';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import Italic from '@lucide/svelte/icons/italic';
	import Minus from '@lucide/svelte/icons/minus';
	import MousePointer from '@lucide/svelte/icons/mouse-pointer-2';
	import MoveUpRight from '@lucide/svelte/icons/move-up-right';
	import PenLine from '@lucide/svelte/icons/pen-line';
	import RectangleEllipsis from '@lucide/svelte/icons/rectangle-ellipsis';
	import Redo from '@lucide/svelte/icons/redo-2';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import SendToBack from '@lucide/svelte/icons/send-to-back';
	import Square from '@lucide/svelte/icons/square';
	import SquareCheck from '@lucide/svelte/icons/square-check';
	import TextCursor from '@lucide/svelte/icons/text-cursor';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Type from '@lucide/svelte/icons/type';
	import Undo from '@lucide/svelte/icons/undo-2';
	import type { DocumentModel } from '../document-model.svelte';
	import { IMAGE_FILTER, insertImage, pickFile } from './insert';
	import { isBox, type FontFamily, type PdfObject, type TextAlign } from './objects';
	import { pdfTools, type PdfSelection, type PdfTool, type PdfToolSettings } from './tools.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	/**
	 * Editing tools for a PDF: undo, the tools, the style of new or selected
	 * objects, and page changes for the current page.
	 */
	interface Props {
		model: DocumentModel;
		selection: PdfSelection;
		/** Page in view (from 1). */
		current: number;
		/** The editing tools, or the page actions (shown in the viewer's toolbar). */
		part?: 'tools' | 'pages';
	}
	let { model, selection, current, part = 'tools' }: Props = $props();
	const app = getApp();

	const TOOLS: { id: PdfTool; label: string; icon: Component; key: string }[] = [
		{ id: 'select', label: 'Select and Move', icon: MousePointer, key: 'V' },
		{ id: 'text', label: 'Add Text', icon: Type, key: 'T' },
		{ id: 'edittext', label: 'Edit Page Text (click a line to change it)', icon: TextCursor, key: 'E' },
		{ id: 'ink', label: 'Draw', icon: PenLine, key: 'P' },
		{ id: 'highlight', label: 'Highlighter', icon: Highlighter, key: 'H' },
		{ id: 'line', label: 'Line (Shift snaps to 45°)', icon: Minus, key: 'L' },
		{ id: 'arrow', label: 'Arrow (Shift snaps to 45°)', icon: MoveUpRight, key: 'A' },
		{ id: 'rect', label: 'Rectangle', icon: Square, key: 'R' },
		{ id: 'ellipse', label: 'Ellipse', icon: Circle, key: 'O' },
		{ id: 'whiteout', label: 'Cover (white box over content; the text below stays in the file)', icon: Eraser, key: 'W' },
		{ id: 'textfield', label: 'Text Field (fillable)', icon: RectangleEllipsis, key: 'F' },
		{ id: 'checkbox', label: 'Checkbox (fillable)', icon: SquareCheck, key: 'K' }
	];

	const selected = $derived(model.object(selection.id));
	/** What the style controls show: the selected object, else the tool. */
	const kind = $derived(selected?.kind ?? (pdfTools.tool === 'highlight' ? 'ink' : pdfTools.tool === 'text' || pdfTools.tool === 'edittext' ? 'text' : pdfTools.tool));
	const isText = $derived(kind === 'text');
	const hasStroke = $derived(['ink', 'line', 'arrow', 'rect', 'ellipse'].includes(kind));
	const hasFill = $derived(kind === 'rect' || kind === 'ellipse');
	const highlighting = $derived(!selected && pdfTools.tool === 'highlight');

	const value = $derived.by(() => {
		const o = selected as Partial<Record<string, unknown>> | undefined;
		const color = (o?.kind === 'text' ? o.color : o?.stroke) as string | undefined;
		return {
			color: color ?? (highlighting ? pdfTools.highlightColor : pdfTools.color),
			fill: (o?.fill as string | undefined) ?? pdfTools.fill,
			strokeWidth: (o?.strokeWidth as number | undefined) ?? (highlighting ? pdfTools.highlightWidth : pdfTools.strokeWidth),
			font: (o?.font as FontFamily | undefined) ?? pdfTools.font,
			size: (o?.size as number | undefined) ?? pdfTools.size,
			bold: (o?.bold as boolean | undefined) ?? pdfTools.bold,
			italic: (o?.italic as boolean | undefined) ?? pdfTools.italic,
			align: (o?.align as TextAlign | undefined) ?? pdfTools.align,
			opacity: (o?.opacity as number | undefined) ?? pdfTools.opacity
		};
	});

	/** Changes a style: for new objects, and for the selected one. */
	function set(patch: Partial<PdfToolSettings>) {
		const tools: Partial<PdfToolSettings> = { ...patch };
		if (highlighting && patch.color) (tools.highlightColor = patch.color), delete tools.color;
		if (highlighting && patch.strokeWidth) (tools.highlightWidth = patch.strokeWidth), delete tools.strokeWidth;
		Object.assign(pdfTools, tools);
		const o = selected;
		if (!o) return;
		const changes: Record<string, unknown> = {};
		if (patch.color !== undefined) changes[o.kind === 'text' ? 'color' : 'stroke'] = patch.color;
		for (const key of ['fill', 'strokeWidth', 'font', 'size', 'bold', 'italic', 'align', 'opacity'] as const) if (patch[key] !== undefined && key in o) changes[key] = patch[key];
		if (patch.opacity !== undefined) changes.opacity = patch.opacity;
		if (Object.keys(changes).length) model.update(o.id, changes as Partial<PdfObject>, 'Style');
	}

	function pickTool(tool: PdfTool) {
		pdfTools.tool = tool;
		selection.editing = undefined;
		if (tool !== 'select') selection.id = undefined;
	}

	const pageIndex = $derived(Math.max(0, Math.min(model.pages - 1, current - 1)));

	async function addImage() {
		try {
			const file = await pickFile('Insert Image', IMAGE_FILTER);
			if (!file) return;
			const object = await insertImage(model, pageIndex, file);
			if (object) {
				pdfTools.tool = 'select';
				selection.id = object.id;
			}
		} catch (error) {
			app.reportError(error, 'Could not insert the image');
		}
	}

	async function addPdf() {
		try {
			const file = await pickFile('Insert PDF', { name: 'PDF', extensions: ['pdf'] });
			if (!file) return;
			const count = await model.insertPdf(pageIndex + 1, file.bytes);
			app.notifications.info(`Inserted ${count} page${count === 1 ? '' : 's'} from "${file.name}" after page ${pageIndex + 1}`);
		} catch (error) {
			app.reportError(error, 'Could not insert the PDF');
		}
	}

	async function pageAction(run: () => Promise<unknown>, failure: string) {
		try {
			await run();
		} catch (error) {
			app.reportError(error, failure);
		}
	}

	function rotateObject() {
		const o = selected;
		if (o && isBox(o)) model.update(o.id, { angle: (o.angle + 90) % 360 }, 'Rotate');
	}

	const percent = (n: number) => Math.round(n * 100);
	const disabled = $derived(!model.editable || model.busy);
</script>

{#if part === 'pages'}
	<Hideable id="documents.edit.pages" label="Page Actions">
		<span class="pages" role="group" aria-label="Page actions">
			<IconButton icon={RotateCcw} label="Rotate Page {pageIndex + 1} Left" size={15} {disabled} onclick={() => pageAction(() => model.rotatePage(pageIndex, -90), 'Could not rotate the page')} />
			<IconButton icon={RotateCw} label="Rotate Page {pageIndex + 1} Right" size={15} {disabled} onclick={() => pageAction(() => model.rotatePage(pageIndex, 90), 'Could not rotate the page')} />
			<IconButton icon={ArrowUp} label="Move Page {pageIndex + 1} Up" size={15} disabled={disabled || pageIndex === 0} onclick={() => pageAction(() => model.movePage(pageIndex, pageIndex - 1), 'Could not move the page')} />
			<IconButton icon={ArrowDown} label="Move Page {pageIndex + 1} Down" size={15} disabled={disabled || pageIndex >= model.pages - 1} onclick={() => pageAction(() => model.movePage(pageIndex, pageIndex + 1), 'Could not move the page')} />
			<IconButton icon={FilePlus} label="Insert Blank Page After Page {pageIndex + 1}" size={15} {disabled} onclick={() => pageAction(() => model.insertBlankPage(pageIndex + 1), 'Could not insert a page')} />
			<IconButton icon={Copy} label="Duplicate Page {pageIndex + 1}" size={15} {disabled} onclick={() => pageAction(() => model.duplicatePage(pageIndex), 'Could not duplicate the page')} />
			<IconButton icon={Files} label="Insert Pages from a PDF After Page {pageIndex + 1}…" size={15} {disabled} onclick={addPdf} />
			<IconButton icon={Trash} label="Delete Page {pageIndex + 1}" size={15} disabled={disabled || model.pages < 2} onclick={() => pageAction(() => model.deletePage(pageIndex), 'Could not delete the page')} />
		</span>
	</Hideable>
{:else}
<HideableGroup group="documents.editbar" label="PDF Edit Toolbar">
	<div class="bar" role="toolbar" aria-label="PDF editing">
		<Hideable id="documents.edit.undo" label="Undo and Redo">
			<IconButton icon={Undo} label={model.undoLabel ? `Undo ${model.undoLabel}` : 'Undo'} shortcut="Ctrl+Z" size={15} disabled={!model.canUndo} onclick={() => model.undo()} />
			<IconButton icon={Redo} label={model.redoLabel ? `Redo ${model.redoLabel}` : 'Redo'} shortcut="Ctrl+Y" size={15} disabled={!model.canRedo} onclick={() => model.redo()} />
		</Hideable>
		<span class="sep"></span>
		<Hideable id="documents.edit.tools" label="Tools">
			{#each TOOLS as t (t.id)}
				<IconButton icon={t.icon} label={t.label} shortcut={t.key} size={15} active={pdfTools.tool === t.id} {disabled} onclick={() => pickTool(t.id)} />
			{/each}
			<IconButton icon={ImagePlus} label="Insert Image (or paste one)" size={15} {disabled} onclick={addImage} />
		</Hideable>
		<span class="sep"></span>

		<Hideable id="documents.edit.style" label="Style">
			<label class="swatch" title={isText ? 'Text colour' : hasStroke ? 'Line colour' : 'Colour'}>
				<input type="color" list="cc-palette" value={value.color} {disabled} onchange={(e) => set({ color: e.currentTarget.value })} />
			</label>
			{#if hasFill}
				<label class="swatch fill" class:none={!value.fill} title="Fill colour">
					<input type="color" list="cc-palette" value={value.fill || '#ffffff'} {disabled} onchange={(e) => set({ fill: e.currentTarget.value })} />
				</label>
				<button type="button" class="text-button" {disabled} title="No fill" aria-pressed={!value.fill} onclick={() => set({ fill: '' })}>No fill</button>
			{/if}
			{#if hasStroke}
				<label class="field" title="Line width (points)">
					<span>Width</span>
					<input class="num" type="number" min="0" max="72" step="0.5" value={value.strokeWidth} {disabled} onchange={(e) => set({ strokeWidth: Math.max(0, +e.currentTarget.value) })} />
				</label>
			{/if}
			{#if isText}
				<Select small label="Font" value={value.font} {disabled} options={choices<FontFamily>({ helvetica: 'Helvetica', times: 'Times', courier: 'Courier' })} onchange={(font) => set({ font })} />
				<label class="field" title="Font size (points)">
					<input class="num" type="number" min="4" max="288" step="0.5" value={value.size} {disabled} onchange={(e) => set({ size: Math.max(4, +e.currentTarget.value) })} />
					<span>pt</span>
				</label>
				<IconButton icon={Bold} label="Bold" size={14} active={value.bold} {disabled} onclick={() => set({ bold: !value.bold })} />
				<IconButton icon={Italic} label="Italic" size={14} active={value.italic} {disabled} onclick={() => set({ italic: !value.italic })} />
				<IconButton icon={AlignLeft} label="Align Left" size={14} active={value.align === 'left'} {disabled} onclick={() => set({ align: 'left' })} />
				<IconButton icon={AlignCenter} label="Align Center" size={14} active={value.align === 'center'} {disabled} onclick={() => set({ align: 'center' })} />
				<IconButton icon={AlignRight} label="Align Right" size={14} active={value.align === 'right'} {disabled} onclick={() => set({ align: 'right' })} />
			{/if}
			<label class="field" title="Opacity">
				<input class="range" type="range" min="5" max="100" value={percent(value.opacity)} {disabled} onchange={(e) => set({ opacity: +e.currentTarget.value / 100 })} />
				<span class="pct">{percent(value.opacity)}%</span>
			</label>
		</Hideable>

		{#if selected}
			<span class="sep"></span>
			{#if selected.kind === 'textfield' || selected.kind === 'checkbox'}
				<label class="field" title="Field name, as forms and other programs see it">
					<span>Name</span>
					<input class="name" value={selected.name} {disabled} onchange={(e) => model.update(selected.id, { name: e.currentTarget.value.trim() || selected.name }, 'Rename Field')} />
				</label>
				{#if selected.kind === 'textfield'}
					<label class="field"><input type="checkbox" checked={selected.multiline} {disabled} onchange={(e) => model.update(selected.id, { multiline: e.currentTarget.checked }, 'Field Lines')} /> Multiple lines</label>
				{/if}
			{/if}
			{#if isBox(selected)}<IconButton icon={RotateCw} label="Rotate Object 90°" size={15} {disabled} onclick={rotateObject} />{/if}
			<IconButton icon={BringToFront} label="Bring to Front" size={15} {disabled} onclick={() => model.arrange(selected.id, true)} />
			<IconButton icon={SendToBack} label="Send to Back" size={15} {disabled} onclick={() => model.arrange(selected.id, false)} />
			<IconButton
				icon={Trash}
				label="Delete Object"
				shortcut="Del"
				size={15}
				{disabled}
				onclick={() => {
					model.remove(selected.id);
					selection.id = undefined;
				}}
			/>
		{/if}

	</div>
</HideableGroup>
{/if}

<style>
	.bar {
		display: flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
		min-height: 34px;
		padding: 2px 8px;
		/* One line, so the pages never jump while tools change; narrow windows scroll it. */
		flex-wrap: nowrap;
		overflow-x: auto;
		white-space: nowrap;
		border-bottom: 1px solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.sep {
		width: 1px;
		height: 18px;
		margin: 0 6px;
		background: var(--cc-border);
	}
	.pages {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.swatch {
		position: relative;
		display: inline-block;
		width: 20px;
		height: 20px;
		margin: 0 3px;
		overflow: hidden;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
	}
	.swatch input {
		position: absolute;
		inset: -6px;
		width: 32px;
		height: 32px;
		padding: 0;
		border: none;
		cursor: pointer;
	}
	.swatch.fill.none::after {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(to top right, transparent 45%, #e5484d 45% 55%, transparent 55%), #fff;
		pointer-events: none;
	}
	.field {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin: 0 4px;
		color: var(--cc-fg-muted);
	}
	.num {
		width: 52px;
	}
	.name {
		width: 110px;
	}
	.num,
	.name {
		height: 22px;
		padding: 0 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, transparent);
		color: var(--cc-fg);
		font: inherit;
	}
	.range {
		width: 70px;
		accent-color: var(--cc-accent);
	}
	.pct {
		width: 4ch;
		color: var(--cc-fg);
		font-variant-numeric: tabular-nums;
	}
	.text-button {
		height: 22px;
		padding: 0 6px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
	}
	.text-button[aria-pressed='true'] {
		background: var(--cc-accent-muted);
	}
</style>
