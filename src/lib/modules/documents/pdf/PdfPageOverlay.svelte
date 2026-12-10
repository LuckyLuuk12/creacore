<script lang="ts">
	import type { DocumentModel } from '../document-model.svelte';
	import {
		CSS_FONTS,
		fromShown,
		isBox,
		LINE_HEIGHT,
		moved,
		newId,
		pathData,
		rotatePoint,
		TEXT_PADDING,
		wrapLines,
		type BoxObject,
		type FontFamily,
		type Measurer,
		type PathObject,
		type PdfObject,
		type TextObject
	} from './objects';
	import { BOX_TOOLS, pdfTools, type PdfSelection } from './tools.svelte';

	/**
	 * The editor's objects on one PDF page, above its text and form layers.
	 * Lays itself out in the page's unrotated space (PDF points × scale) and
	 * turns with the page. With the Select tool only objects take the
	 * pointer, so the page text stays selectable; other tools draw.
	 */
	interface Props {
		model: DocumentModel;
		index: number;
		scale: number;
		selection: PdfSelection;
		measurer: Measurer | undefined;
		/** The page element, for pointer positions and the text under the pointer. */
		page: () => HTMLElement | undefined;
		onnotice: (message: string) => void;
	}
	let { model, index, scale, selection, measurer, page, onnotice }: Props = $props();

	const info = $derived(model.pageInfo[index] ?? { w: 0, h: 0, rotation: 0 });
	const pageId = $derived(model.pageIds[index]);
	const objects = $derived(model.objects.filter((o) => o.page === pageId));
	const drawing = $derived(pdfTools.tool !== 'select' && model.editable);
	/** Angle new objects get so they look upright on a turned page. */
	const upright = $derived((360 - info.rotation) % 360);

	const transform = $derived.by(() => {
		const W = info.w * scale;
		const H = info.h * scale;
		switch (info.rotation % 360) {
			case 90:
				return `translate(${H}px, 0) rotate(90deg)`;
			case 180:
				return `translate(${W}px, ${H}px) rotate(180deg)`;
			case 270:
				return `translate(0, ${W}px) rotate(270deg)`;
			default:
				return 'none';
		}
	});

	type Point = [number, number];

	/** A pointer position in page points: unrotated, and as shown. */
	function at(event: PointerEvent | MouseEvent): { p: Point; shown: Point } {
		const box = page()!.getBoundingClientRect();
		const shown: Point = [(event.clientX - box.left) / scale, (event.clientY - box.top) / scale];
		return { p: fromShown(shown[0], shown[1], info.rotation, info), shown };
	}

	type Drag =
		| { kind: 'move'; id: string; from: Point; start: PdfObject }
		| { kind: 'resize'; id: string; handle: string; start: BoxObject; aspect: number }
		| { kind: 'box'; from: Point; to: Point }
		| { kind: 'path'; object: PathObject };
	let drag = $state.raw<Drag | undefined>(undefined);

	/** The box a box tool is dragging out, in shown space, turned back into an object frame. */
	const draft = $derived.by(() => {
		if (drag?.kind !== 'box') return undefined;
		return boxFrom(drag.from, drag.to);
	});

	function boxFrom(a: Point, b: Point) {
		const x = Math.min(a[0], b[0]);
		const y = Math.min(a[1], b[1]);
		const w = Math.abs(b[0] - a[0]);
		const h = Math.abs(b[1] - a[1]);
		const [cx, cy] = fromShown(x + w / 2, y + h / 2, info.rotation, info);
		return { cx, cy, w, h, angle: upright };
	}

	function common() {
		return { id: newId(), page: pageId!, opacity: pdfTools.opacity };
	}

	function newText(box: { cx: number; cy: number; w: number; h: number; angle: number }, text = '', extra: Partial<TextObject> = {}): TextObject {
		return { ...common(), kind: 'text', ...box, text, font: pdfTools.font, bold: pdfTools.bold, italic: pdfTools.italic, size: pdfTools.size, color: pdfTools.color, align: pdfTools.align, background: '', ...extra };
	}

	function onPointerDown(event: PointerEvent) {
		if (event.button !== 0 || !model.editable || !pageId) return;
		const target = event.target as HTMLElement;
		const hit = target.closest<HTMLElement>('[data-id]');
		const object = hit ? model.object(hit.dataset.id) : undefined;
		const { p, shown } = at(event);
		const tool = pdfTools.tool;

		// Clicking an object selects it (and a text box opens for typing with the text tools).
		if (object && (tool === 'select' || ((tool === 'text' || tool === 'edittext') && object.kind === 'text'))) {
			if (selection.editing === object.id) return;
			event.preventDefault();
			event.stopPropagation();
			selection.id = object.id;
			if (tool !== 'select') {
				selection.editing = object.id;
				return;
			}
			const handle = target.dataset.handle;
			// The overlay itself takes no pointer with the Select tool, so the object keeps it.
			hit!.setPointerCapture(event.pointerId);
			if (handle && isBox(object)) drag = { kind: 'resize', id: object.id, handle, start: object, aspect: object.w / Math.max(1, object.h) };
			else drag = { kind: 'move', id: object.id, from: p, start: object };
			return;
		}
		if (tool === 'select') return;
		event.preventDefault();
		event.stopPropagation();
		selection.editing = undefined;
		if (tool === 'edittext') return editTextAt(event);
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		if (BOX_TOOLS.has(tool)) {
			drag = { kind: 'box', from: shown, to: shown };
			return;
		}
		const highlight = tool === 'highlight';
		drag = {
			kind: 'path',
			object: {
				...common(),
				kind: tool === 'line' || tool === 'arrow' ? tool : 'ink',
				points: tool === 'line' || tool === 'arrow' ? [p, p] : [p],
				stroke: highlight ? pdfTools.highlightColor : pdfTools.color,
				strokeWidth: highlight ? pdfTools.highlightWidth : pdfTools.strokeWidth,
				opacity: highlight ? Math.min(pdfTools.opacity, 0.4) : pdfTools.opacity
			}
		};
	}

	function onPointerMove(event: PointerEvent) {
		const d = drag;
		if (!d) return;
		const { p, shown } = at(event);
		if (d.kind === 'box') drag = { ...d, to: shown };
		else if (d.kind === 'path') {
			const o = d.object;
			if (o.kind === 'ink') {
				const last = o.points.at(-1)!;
				if (Math.hypot(p[0] - last[0], p[1] - last[1]) * scale < 2) return;
				drag = { ...d, object: { ...o, points: [...o.points, p] } };
			} else {
				let end = p;
				if (event.shiftKey) {
					const [a, b] = o.points[0]!;
					const angle = Math.round(Math.atan2(p[1] - b, p[0] - a) / (Math.PI / 4)) * (Math.PI / 4);
					const length = Math.hypot(p[0] - a, p[1] - b);
					end = [a + Math.cos(angle) * length, b + Math.sin(angle) * length];
				}
				drag = { ...d, object: { ...o, points: [o.points[0]!, end] } };
			}
		} else if (d.kind === 'move') {
			model.updateLive(d.id, moved(d.start, p[0] - d.from[0], p[1] - d.from[1]));
		} else if (d.kind === 'resize') {
			model.updateLive(d.id, resized(d.start, d.handle, p, event.shiftKey !== (d.start.kind === 'image'), d.aspect));
		}
	}

	function onPointerUp(event: PointerEvent) {
		const d = drag;
		drag = undefined;
		if (!d) return;
		if (d.kind === 'move') return model.finishLive('Move');
		if (d.kind === 'resize') return model.finishLive('Resize');
		if (d.kind === 'path') {
			const o = d.object;
			if (o.kind !== 'ink' && Math.hypot(o.points[1]![0] - o.points[0]![0], o.points[1]![1] - o.points[0]![1]) < 2) return;
			model.add(o, o.kind === 'ink' ? (pdfTools.tool === 'highlight' ? 'Highlight' : 'Draw') : o.kind === 'arrow' ? 'Arrow' : 'Line');
			return;
		}
		finishBox(d.from, at(event).shown);
	}

	/** Creates the object a box tool dragged out; a click gives a default size. */
	function finishBox(from: Point, to: Point) {
		const tool = pdfTools.tool;
		const small = Math.abs(to[0] - from[0]) * scale < 6 && Math.abs(to[1] - from[1]) * scale < 6;
		const defaults: Record<string, Point> = {
			text: [200, pdfTools.size * LINE_HEIGHT + TEXT_PADDING * 2],
			rect: [120, 80],
			ellipse: [120, 80],
			whiteout: [120, 30],
			textfield: [160, 22],
			checkbox: [14, 14]
		};
		const size = defaults[tool]!;
		const box = small ? boxFrom(from, [from[0] + size[0], from[1] + size[1]]) : boxFrom(from, to);
		if (tool === 'text') {
			const text = newText(box);
			model.addLive(text);
			selection.id = selection.editing = text.id;
			return;
		}
		if (tool === 'textfield' || tool === 'checkbox') {
			const count = model.objects.filter((o) => o.kind === tool).length + 1;
			model.add({ ...common(), kind: tool, ...box, name: `${tool === 'checkbox' ? 'Checkbox' : 'Field'} ${count}`, multiline: box.h > 40, size: Math.min(14, Math.max(8, box.h * 0.6)) }, tool === 'checkbox' ? 'Add Checkbox' : 'Add Text Field');
		} else if (tool === 'whiteout') {
			model.add({ ...common(), kind: 'rect', ...box, stroke: '#ffffff', strokeWidth: 0, fill: '#ffffff', opacity: 1 }, 'Cover');
		} else {
			model.add({ ...common(), kind: tool as 'rect' | 'ellipse', ...box, stroke: pdfTools.color, strokeWidth: pdfTools.strokeWidth, fill: pdfTools.fill }, tool === 'rect' ? 'Rectangle' : 'Ellipse');
		}
		selection.id = model.objects.at(-1)?.id;
	}

	/** A box resized by dragging `handle` to `p` (page points), in the box's own turned frame. */
	function resized(o: BoxObject, handle: string, p: Point, keepAspect: boolean, aspect: number): BoxObject {
		const [lx, ly] = rotatePoint(p[0], p[1], -o.angle, o.cx, o.cy).map((v, i) => v - (i ? o.cy : o.cx)) as Point;
		let l = -o.w / 2;
		let r = o.w / 2;
		let t = -o.h / 2;
		let b = o.h / 2;
		if (handle.includes('w')) l = Math.min(lx, r - 4);
		if (handle.includes('e')) r = Math.max(lx, l + 4);
		if (handle.includes('n')) t = Math.min(ly, b - 4);
		if (handle.includes('s')) b = Math.max(ly, t + 4);
		if (keepAspect && handle.length === 2) {
			const w = r - l;
			const h = w / aspect;
			if (handle.includes('n')) t = b - h;
			else b = t + h;
		}
		const [cx, cy] = rotatePoint(o.cx + (l + r) / 2, o.cy + (t + b) / 2, o.angle, o.cx, o.cy);
		return { ...o, cx, cy, w: r - l, h: b - t };
	}

	/**
	 * Edit Text: covers the line of page text under the pointer with a text
	 * box holding the same words, ready to change.
	 */
	function editTextAt(event: PointerEvent) {
		const root = page();
		const span = document
			.elementsFromPoint(event.clientX, event.clientY)
			.find((el): el is HTMLElement => el instanceof HTMLElement && el.tagName === 'SPAN' && !!el.closest('.textLayer') && root?.contains(el) === true);
		if (!span?.textContent?.trim()) {
			onnotice('Click on text of the page to change it.');
			return;
		}
		const pageBox = root!.getBoundingClientRect();
		const r = span.getBoundingClientRect();
		const turned = info.rotation % 180 !== 0;
		const x = (r.left - pageBox.left) / scale;
		const y = (r.top - pageBox.top) / scale;
		const w = r.width / scale;
		const h = r.height / scale;
		// On a turned page the line runs along the other side of its box.
		const along = turned ? h : w;
		const across = turned ? w : h;
		const [cx, cy] = fromShown(x + w / 2, y + h / 2, info.rotation, info);
		const family = getComputedStyle(span).fontFamily.toLowerCase();
		const font: FontFamily = /mono|courier/.test(family) ? 'courier' : /serif/.test(family) && !/sans/.test(family) ? 'times' : 'helvetica';
		const size = Math.max(4, Math.round(across * 0.9 * 2) / 2);
		const pad = TEXT_PADDING + 1;
		const text = newText(
			{ cx, cy, w: along + pad * 2 + size * 0.5, h: Math.max(across, size * LINE_HEIGHT) + pad * 2, angle: upright },
			span.textContent.trim(),
			{ font, size, color: '#000000', background: '#ffffff', opacity: 1 }
		);
		model.addLive(text);
		selection.id = selection.editing = text.id;
	}

	// Text boxes

	function lines(o: TextObject): string[] {
		if (!measurer) return o.text.split('\n');
		const width = Math.max(1, o.w - 2 * TEXT_PADDING);
		return wrapLines(o.text, width, (s) => measurer!.width(s, o.font, o.bold, o.italic, o.size));
	}

	function typed(o: TextObject, value: string) {
		const text = measurer ? measurer.encodable(value) : value;
		const next = { ...o, text };
		// The box grows downwards to fit its text.
		const needed = lines(next).length * o.size * LINE_HEIGHT + TEXT_PADDING * 2;
		if (needed > o.h + 0.5) {
			const grow = needed - o.h;
			const [dx, dy] = rotatePoint(0, grow / 2, o.angle);
			Object.assign(next, { h: needed, cx: o.cx + dx, cy: o.cy + dy });
		}
		model.updateLive(o.id, next);
	}

	function stopEditing(o: TextObject) {
		if (selection.editing !== o.id) return;
		selection.editing = undefined;
		const current = model.object(o.id) as TextObject | undefined;
		if (!current?.text.trim()) {
			model.cancelLive();
			if (current) model.remove(o.id);
			selection.id = undefined;
			return;
		}
		model.finishLive('Text');
	}

	function focusEditor(element: HTMLTextAreaElement) {
		requestAnimationFrame(() => {
			element.focus();
			element.setSelectionRange(element.value.length, element.value.length);
		});
	}

	const style = (o: BoxObject) =>
		[`left:${(o.cx - o.w / 2) * scale}px`, `top:${(o.cy - o.h / 2) * scale}px`, `width:${o.w * scale}px`, `height:${o.h * scale}px`, `transform:rotate(${o.angle}deg)`, `opacity:${o.opacity}`].join(';');

	const textStyle = (o: TextObject) =>
		[
			`font-family:${CSS_FONTS[o.font]}`,
			`font-size:${o.size * scale}px`,
			`font-weight:${o.bold ? 700 : 400}`,
			`font-style:${o.italic ? 'italic' : 'normal'}`,
			`line-height:${LINE_HEIGHT}`,
			`color:${o.color}`,
			`text-align:${o.align}`,
			`padding:${TEXT_PADDING * scale}px`,
			o.background ? `background:${o.background}` : ''
		].join(';');

	const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
</script>

<!-- svelte-ignore a11y_no_static_element_interactions: drawing surface; objects are also reachable from the edit bar -->
<div
	class="overlay"
	class:drawing
	style:width="{info.w * scale}px"
	style:height="{info.h * scale}px"
	style:transform
	style:cursor={drawing ? (pdfTools.tool === 'edittext' ? 'text' : 'crosshair') : undefined}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={() => {
		drag = undefined;
		model.cancelLive();
	}}
>
	{#each objects as o (o.id)}
		{@const selected = selection.id === o.id}
		{#if isBox(o)}
			<div class="object {o.kind}" class:selected data-id={o.id} style={style(o)}>
				{#if o.kind === 'text'}
					{#if selection.editing === o.id}
						<textarea
							class="text-input"
							style={textStyle(o)}
							value={o.text}
							spellcheck="true"
							aria-label="Text"
							use:focusEditor
							oninput={(e) => typed(model.object(o.id) as TextObject, e.currentTarget.value)}
							onblur={() => stopEditing(o)}
							onkeydown={(e) => {
								e.stopPropagation();
								if (e.key === 'Escape') e.currentTarget.blur();
							}}
							onpointerdown={(e) => e.stopPropagation()}
						></textarea>
					{:else}
						<div class="text" style={textStyle(o)}>
							{#each lines(o) as line, i (i)}<div class="line">{line || ' '}</div>{/each}
						</div>
					{/if}
				{:else if o.kind === 'image'}
					<img src="data:{o.mime};base64,{o.data}" alt="" draggable="false" />
				{:else if o.kind === 'rect' || o.kind === 'ellipse'}
					<div
						class="shape"
						class:round={o.kind === 'ellipse'}
						style:border="{o.strokeWidth * scale}px solid {o.strokeWidth > 0 ? o.stroke : 'transparent'}"
						style:background={o.fill || 'transparent'}
					></div>
				{:else if o.kind === 'textfield'}
					<div class="field" style:font-size="{Math.min(o.size, 11) * scale}px">{o.name}</div>
				{:else if o.kind === 'checkbox'}
					<div class="field check"></div>
				{/if}
				{#if selected && selection.editing !== o.id && model.editable}
					{#each HANDLES as handle (handle)}<span class="handle {handle}" data-handle={handle}></span>{/each}
				{/if}
			</div>
		{:else}
			<svg class="path" viewBox="0 0 {info.w} {info.h}" width={info.w * scale} height={info.h * scale} aria-hidden="true">
				<path d={pathData(o)} fill="none" stroke={o.stroke} stroke-width={o.strokeWidth} stroke-linecap="round" stroke-linejoin="round" opacity={o.opacity} />
				{#if selected}<path class="outline" d={pathData(o)} fill="none" stroke-width={o.strokeWidth + 4 / scale} />{/if}
				<path class="hit" data-id={o.id} d={pathData(o)} fill="none" stroke="transparent" stroke-width={Math.max(o.strokeWidth, 10 / scale)} stroke-linecap="round" />
			</svg>
		{/if}
	{/each}

	{#if drag?.kind === 'path'}
		{@const o = drag.object}
		<svg class="path" viewBox="0 0 {info.w} {info.h}" width={info.w * scale} height={info.h * scale} aria-hidden="true">
			<path d={pathData(o)} fill="none" stroke={o.stroke} stroke-width={o.strokeWidth} stroke-linecap="round" stroke-linejoin="round" opacity={o.opacity} />
		</svg>
	{/if}
	{#if draft}
		<div class="draft" style="left:{(draft.cx - draft.w / 2) * scale}px;top:{(draft.cy - draft.h / 2) * scale}px;width:{draft.w * scale}px;height:{draft.h * scale}px;transform:rotate({draft.angle}deg)"></div>
	{/if}
</div>

<style>
	.overlay {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 3;
		transform-origin: 0 0;
		pointer-events: none;
		touch-action: none;
	}
	.overlay.drawing {
		pointer-events: auto;
	}
	.object {
		position: absolute;
		box-sizing: border-box;
		transform-origin: center;
		pointer-events: auto;
		cursor: move;
		user-select: none;
	}
	.object.selected {
		outline: 1px solid var(--cc-accent);
		outline-offset: 1px;
	}
	.object:hover:not(.selected) {
		outline: 1px dashed color-mix(in srgb, var(--cc-accent) 70%, transparent);
	}
	.text,
	.text-input {
		box-sizing: border-box;
		width: 100%;
		height: 100%;
		overflow: hidden;
	}
	.line {
		white-space: pre;
		min-height: 1lh;
	}
	.text-input {
		display: block;
		margin: 0;
		border: none;
		outline: 1px solid var(--cc-accent);
		resize: none;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		cursor: text;
	}
	img {
		display: block;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.shape {
		box-sizing: border-box;
		width: 100%;
		height: 100%;
	}
	.shape.round {
		border-radius: 50%;
	}
	.field {
		box-sizing: border-box;
		width: 100%;
		height: 100%;
		padding: 0 3px;
		overflow: hidden;
		border: 1px dashed #4a7dd8;
		background: rgb(74 125 216 / 0.12);
		color: #2c5aa8;
		font-family: system-ui, sans-serif;
		white-space: nowrap;
		display: flex;
		align-items: center;
	}
	.field.check {
		border-style: solid;
	}
	.handle {
		position: absolute;
		width: 8px;
		height: 8px;
		margin: -4px 0 0 -4px;
		border: 1px solid var(--cc-accent);
		background: #fff;
		box-sizing: border-box;
	}
	.handle.nw { left: 0; top: 0; cursor: nwse-resize; }
	.handle.n { left: 50%; top: 0; cursor: ns-resize; }
	.handle.ne { left: 100%; top: 0; cursor: nesw-resize; }
	.handle.e { left: 100%; top: 50%; cursor: ew-resize; }
	.handle.se { left: 100%; top: 100%; cursor: nwse-resize; }
	.handle.s { left: 50%; top: 100%; cursor: ns-resize; }
	.handle.sw { left: 0; top: 100%; cursor: nesw-resize; }
	.handle.w { left: 0; top: 50%; cursor: ew-resize; }
	.path {
		position: absolute;
		top: 0;
		left: 0;
		overflow: visible;
		pointer-events: none;
	}
	.path .hit {
		pointer-events: stroke;
		cursor: move;
	}
	.path .outline {
		stroke: var(--cc-accent);
		opacity: 0.35;
		pointer-events: none;
	}
	.draft {
		position: absolute;
		border: 1px dashed var(--cc-accent);
		background: color-mix(in srgb, var(--cc-accent) 10%, transparent);
		pointer-events: none;
	}
</style>
