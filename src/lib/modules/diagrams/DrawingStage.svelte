<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import BringToFront from '@lucide/svelte/icons/bring-to-front';
	import Ban from '@lucide/svelte/icons/ban';
	import Circle from '@lucide/svelte/icons/circle';
	import Copy from '@lucide/svelte/icons/copy';
	import Diamond from '@lucide/svelte/icons/diamond';
	import Pencil from '@lucide/svelte/icons/pencil';
	import SendToBack from '@lucide/svelte/icons/send-to-back';
	import Shapes from '@lucide/svelte/icons/shapes';
	import Square from '@lucide/svelte/icons/square';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Type from '@lucide/svelte/icons/type';
	import { ContextMenu, DropdownMenu } from 'bits-ui';
	import { tick } from 'svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { inField } from '#lib/modules/text-files/edits.ts';
	import type { Point } from '#lib/modules/vector/path.ts';
	import DiagramPane from './DiagramPane.svelte';
	import { HANDLES, itemAt, middleOf, resized, turned, type Clip, type Dash, type Diagram, type Handle, type Head, type Item, type Look } from './edit';
	import type { Box } from './shapes';

	/** A draw.io or Excalidraw drawing that can be changed: select, move, connect, write. */
	interface Props {
		diagram: Diagram;
		/** Undefined when it is only looked at. */
		onchange?: (next: Diagram) => void;
		zoom?: number;
		label: string;
		/** Undo and redo. Returns whether the key was one of them. */
		onundo?: (event: KeyboardEvent) => boolean;
	}
	let { diagram, onchange, zoom = $bindable(1), label, onundo }: Props = $props();

	let pane = $state<DiagramPane>();
	/** While something is dragged: how it would be. */
	let draft = $state.raw<Diagram>();
	const shown = $derived((draft ?? diagram).draw());
	const byId = $derived(new Map(shown.items.map((i) => [i.id, i])));
	let selection = $state.raw<string[]>([]);
	const chosen = $derived(selection.map((id) => byId.get(id)).filter((i): i is Item => !!i));
	const single = $derived(chosen.length === 1 ? chosen[0] : undefined);
	const can = $derived(!!onchange);
	$effect(() => {
		if (!can) selection = [];
	});
	export const fit = () => pane?.fit();
	export const svg = () => shown.svg;

	function apply(change: (d: Diagram) => string[] | void) {
		if (!onchange) return;
		const next = diagram.clone();
		const select = change(next);
		pane?.hold();
		onchange(next);
		if (select) selection = select;
	}
	const look = (value: Look) => apply((d) => d.setLook(selection, value));

	// ---- Dragging ----
	type Drag =
		| { kind: 'move'; ids: string[]; box: Box }
		| { kind: 'resize'; item: Item; handle: Handle }
		| { kind: 'rotate'; item: Item }
		| { kind: 'connect'; from: string }
		| { kind: 'end'; id: string; which: 'start' | 'end' }
		| { kind: 'bend'; id: string; at: number; bends: Point[] }
		| { kind: 'choose' }
		| { kind: 'pen'; points: Point[] };
	let drag = $state.raw<{ what: Drag; start: Point; now: Point; moved: boolean }>();
	let pen = $state(false);
	const near = () => 7 / zoom;
	const shapeAt = (p: Point, not: string) => itemAt(diagram.draw().items, p, near(), (i) => i.kind !== 'line' && i.id !== not && !i.way);
	/** The shape that a line would go to. */
	const target = $derived(drag && (drag.what.kind === 'connect' || drag.what.kind === 'end') && drag.moved ? shapeAt(drag.now, drag.what.kind === 'connect' ? drag.what.from : '') : undefined);
	const marquee = $derived.by(() => {
		if (drag?.what.kind !== 'choose') return undefined;
		const [a, b] = [drag.start, drag.now];
		return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
	});
	const around = (items: readonly Item[]): Box => {
		const [x, y] = [Math.min(...items.map((i) => i.x)), Math.min(...items.map((i) => i.y))];
		return { x, y, width: Math.max(...items.map((i) => i.x + i.width)) - x, height: Math.max(...items.map((i) => i.y + i.height)) - y };
	};

	function press(event: PointerEvent, at: Point): boolean {
		if (!onchange || editing) return false;
		if (drag) return true;
		const part = (event.target as Element).closest<SVGElement>('[data-part]')?.dataset;
		if (pen) return begin(event, at, { kind: 'pen', points: [at] });
		if (part && single) {
			if (part.part === 'rotate') return begin(event, at, { kind: 'rotate', item: single });
			if (part.part === 'connect') return begin(event, at, { kind: 'connect', from: single.id });
			if (part.part === 'start' || part.part === 'end') return begin(event, at, { kind: 'end', id: single.id, which: part.part });
			if (part.part === 'bend') return begin(event, at, { kind: 'bend', id: single.id, at: Number(part.at), bends: [...(single.bends ?? [])] });
			if (part.part === 'corner') return begin(event, at, { kind: 'bend', id: single.id, at: Number(part.at), bends: (single.bends ?? []).toSpliced(Number(part.at), 0, at) });
			return begin(event, at, { kind: 'resize', item: single, handle: part.part as Handle });
		}
		const hit = itemAt(shown.items, at, near());
		if (!hit) return event.shiftKey ? begin(event, at, { kind: 'choose' }) : false;
		const ids = diagram.whole(hit.id);
		if (event.shiftKey || event.ctrlKey || event.metaKey) {
			selection = selection.includes(hit.id) ? selection.filter((id) => !ids.includes(id)) : [...selection, ...ids];
			return true;
		}
		if (!ids.some((id) => selection.includes(id))) {
			// A finger that moves over something means to move the view.
			if (event.pointerType === 'touch') return false;
			selection = ids;
		}
		return begin(event, at, { kind: 'move', ids: selection, box: around(selection.map((id) => byId.get(id)).filter((i): i is Item => !!i)) });
	}
	function tap(_: PointerEvent, at: Point) {
		if (!onchange) return;
		const hit = itemAt(shown.items, at, near());
		selection = hit ? diagram.whole(hit.id) : [];
	}
	function begin(event: PointerEvent, start: Point, what: Drag): boolean {
		const pointer = event.pointerId;
		const from = { x: event.clientX, y: event.clientY };
		drag = { what, start, now: start, moved: false };
		pane?.focus();
		let frame = 0;
		let last = event;
		const show = () => {
			frame = 0;
			if (!drag || !pane) return;
			const now = pane.toDrawing(last.clientX, last.clientY);
			if (what.kind === 'pen') what.points = [...what.points, now];
			drag = { ...drag, now };
			draft = result(what, start, now, last);
		};
		const move = (e: PointerEvent) => {
			if (e.pointerId !== pointer || !drag) return;
			if (!drag.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4) return;
			if (!drag.moved) {
				pane?.hold();
				drag = { ...drag, moved: true };
			}
			last = e;
			if (what.kind === 'pen') return show();
			frame ||= requestAnimationFrame(show);
		};
		const stop = () => {
			cancelAnimationFrame(frame);
			for (const [name, run] of events) window.removeEventListener(name, run as EventListener, true);
			drag = draft = undefined;
		};
		const up = (e: PointerEvent) => {
			if (e.pointerId !== pointer) return;
			const now = pane!.toDrawing(e.clientX, e.clientY);
			const moved = drag?.moved;
			const area = marquee;
			const next = moved && e.type === 'pointerup' ? result(what, start, now, e) : undefined;
			stop();
			if (what.kind === 'choose' && area && moved) selection = shown.items.filter((i) => !i.locked && i.x >= area.x && i.y >= area.y && i.x + i.width <= area.x + area.width && i.y + i.height <= area.y + area.height).flatMap((i) => diagram.whole(i.id)).filter((id, i, all) => all.indexOf(id) === i);
			if (!next) return;
			onchange?.(next);
			if (what.kind === 'connect') selection = [next.draw().items.findLast((i) => i.kind === 'line')!.id];
		};
		const escape = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			e.stopPropagation();
			stop();
		};
		const events = [['pointermove', move], ['pointerup', up], ['pointercancel', up], ['keydown', escape]] as const;
		for (const [name, run] of events) window.addEventListener(name, run as EventListener, true);
		return true;
	}
	/** How the drawing is after a drag from one point to another. */
	function result(what: Drag, start: Point, now: Point, event: PointerEvent): Diagram | undefined {
		const next = diagram.clone();
		const grid = event.altKey ? 0 : diagram.grid;
		const snap = (n: number) => (grid ? Math.round(n / grid) * grid : n);
		const [dx, dy] = [now.x - start.x, now.y - start.y];
		switch (what.kind) {
			case 'move':
				next.move(what.ids, snap(what.box.x + dx) - what.box.x, snap(what.box.y + dy) - what.box.y);
				return next;
			case 'resize': {
				const point = what.item.angle ? now : { x: snap(now.x), y: snap(now.y) };
				next.resize(what.item.id, resized(what.item, what.item.angle, what.handle, point, event.shiftKey || what.item.kind === 'text'));
				return next;
			}
			case 'rotate': {
				const m = middleOf(what.item);
				const angle = (Math.atan2(now.y - m.y, now.x - m.x) * 180) / Math.PI + 90;
				next.rotate(what.item.id, event.shiftKey ? Math.round(angle / 15) * 15 : Math.abs(angle - Math.round(angle / 90) * 90) < 4 ? Math.round(angle / 90) * 90 : angle);
				return next;
			}
			case 'connect': {
				if (Math.hypot(dx, dy) * zoom < 12) return undefined;
				const to = shapeAt(now, what.from);
				next.connect({ id: what.from, point: start }, { id: to?.id, point: { x: snap(now.x), y: snap(now.y) } });
				return next;
			}
			case 'end':
				next.setEnd(what.id, what.which, { id: shapeAt(now, '')?.id, point: { x: snap(now.x), y: snap(now.y) } });
				return next;
			case 'bend':
				next.setBends(what.id, what.bends.with(what.at, { x: snap(now.x), y: snap(now.y) }));
				return next;
			case 'pen':
				next.addPen(what.points);
				return next;
		}
		return undefined;
	}

	// ---- Text ----
	let editing = $state<{ id: string; text: string }>();
	let input = $state<HTMLTextAreaElement>();
	async function write(id: string | undefined) {
		const item = id === undefined ? undefined : byId.get(id);
		if (!onchange || item?.text === undefined) return;
		selection = [item.id];
		editing = { id: item.id, text: item.text };
		await tick();
		input?.focus();
		input?.select();
	}
	function written() {
		const now = editing;
		editing = undefined;
		if (now && byId.get(now.id)?.text !== now.text) apply((d) => d.setText(now.id, now.text));
	}
	/** Where the field for the text comes. */
	function fieldAt(item: Item, place: (p: Point) => Point) {
		const line = item.kind === 'line';
		const way = item.way;
		const m = line && way ? (item.label ? middleOf(item.label) : { x: (way[(way.length - 1) >> 1]!.x + way[way.length >> 1]!.x) / 2, y: (way[(way.length - 1) >> 1]!.y + way[way.length >> 1]!.y) / 2 }) : middleOf(item);
		const p = place(m);
		const [width, height] = [Math.max(130, line ? 0 : item.width * zoom), Math.max(44, line ? 0 : item.height * zoom)];
		return `left:${p.x - width / 2}px;top:${p.y - height / 2}px;width:${width}px;height:${height}px;font-size:${Math.max(12, Math.min(40, (item.look.size ?? 16) * zoom))}px`;
	}

	// ---- Adding, copying ----
	/** The room nearest to the middle of the view where nothing is yet. */
	function freeSpot(): Point {
		const { x, y, width, height } = pane!.view();
		const m = { x: x + width / 2, y: y + height / 2 };
		const taken = shown.items.filter((i) => i.kind !== 'line' && i.width * i.height < (width * height) / 2);
		let best: { p: Point; far: number } | undefined;
		// With room for a line between them, or else at least beside each other.
		for (const [w, h] of [[280, 200], [180, 110]] as const) {
			if (best) break;
			for (let i = -8; i <= 8; i++) {
				for (let j = -8; j <= 8; j++) {
					const p = { x: m.x + (i * width) / 20, y: m.y + (j * height) / 20 };
					const far = Math.hypot(p.x - m.x, p.y - m.y);
					if ((best && best.far <= far) || Math.abs(p.x - m.x) > (width - 170) / 2 || Math.abs(p.y - m.y) > (height - 110) / 2) continue;
					if (!taken.some((t) => Math.abs(t.x + t.width / 2 - p.x) < (t.width + w) / 2 && Math.abs(t.y + t.height / 2 - p.y) < (t.height + h) / 2)) best = { p, far };
				}
			}
		}
		const shift = best ? 0 : 20 * (shown.items.length % 6);
		return best?.p ?? { x: m.x + shift, y: m.y + shift };
	}
	function add(shape: string) {
		const at = freeSpot();
		let id = '';
		apply((d) => [(id = d.add(shape, at))]);
		pane?.focus();
		if (shape === 'text') void tick().then(() => write(id));
	}
	function addLine() {
		if (chosen.length === 2 && chosen.every((i) => i.kind !== 'line')) return apply((d) => [d.connect({ id: chosen[0]!.id, point: middleOf(chosen[0]!) }, { id: chosen[1]!.id, point: middleOf(chosen[1]!) })]);
		const m = middleOf(pane!.view());
		apply((d) => [d.connect({ point: { x: m.x - 60, y: m.y } }, { point: { x: m.x + 60, y: m.y } })]);
	}
	let pasted = 0;
	function copy() {
		if (!selection.length) return;
		diagramClip.now = diagram.copy(selection);
		pasted = 0;
		// So that pasting text elsewhere gives the words.
		void navigator.clipboard?.writeText(chosen.map((i) => i.text).filter(Boolean).join('\n')).catch(() => {});
	}
	function paste() {
		const now = diagramClip.now;
		if (!now) return;
		pasted++;
		apply((d) => d.paste(now, 20 * pasted, 20 * pasted));
	}
	const duplicate = () => apply((d) => d.paste(diagram.copy(selection), 20, 20));
	const erase = () => apply((d) => (d.remove(selection), []));

	function key(event: KeyboardEvent): boolean {
		if (inField(event) || !onchange) return false;
		if (onundo?.(event)) return true;
		const ctrl = event.ctrlKey || event.metaKey;
		const k = event.key.toLowerCase();
		if (ctrl && k === 'a') selection = shown.items.filter((i) => !i.locked).map((i) => i.id);
		else if (ctrl && k === 'v' && diagramClip.now) paste();
		else if (event.key === 'Escape' && (selection.length || pen)) {
			selection = [];
			pen = false;
		} else if (!selection.length) return false;
		else if (ctrl && k === 'c') copy();
		else if (ctrl && k === 'x') {
			copy();
			erase();
		} else if (ctrl && k === 'd') duplicate();
		else if (ctrl || event.altKey) return false;
		else if (k === 'delete' || k === 'backspace') erase();
		else if (k === 'enter' || k === 'f2') void write(single?.id);
		else if (k.startsWith('arrow')) {
			const step = event.shiftKey ? 1 : diagram.grid || 5;
			apply((d) => d.move(selection, k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0));
		} else return false;
		return true;
	}

	// ---- Looks ----
	const first = $derived(chosen.find((i) => Object.keys(i.look).length)?.look ?? {});
	const has = (part: keyof Look) => chosen.some((i) => i.look[part] !== undefined);
	const value = <K extends keyof Look>(part: K): Look[K] => chosen.find((i) => i.look[part] !== undefined)?.look[part];
	let context: CanvasRenderingContext2D | null | undefined;
	/** A colour as the picker wants it. */
	function hex(color: string | undefined): string {
		context ??= document.createElement('canvas').getContext('2d');
		if (!context || !color || color === 'none') return '#ffffff';
		context.fillStyle = '#000000';
		context.fillStyle = color;
		const now = context.fillStyle;
		return /^#[\da-f]{6}$/i.test(now) ? now : '#000000';
	}
	const WIDTHS = [1, 2, 3, 4, 6, 8];
	const widths = $derived([...new Set([...WIDTHS, first.width ?? 1])].sort((a, b) => a - b).map((w) => ({ value: String(w), label: `${w} px` })));
	const DASHES: { value: Dash; label: string }[] = [{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }];
	const HEADS: { value: Head; label: string }[] = [{ value: 'none', label: 'Plain' }, { value: 'arrow', label: 'Arrow' }, { value: 'triangle', label: 'Triangle' }, { value: 'circle', label: 'Dot' }, { value: 'diamond', label: 'Diamond' }, { value: 'bar', label: 'Bar' }];
	const heads = (now: Head | undefined) => (now === 'other' ? [...HEADS, { value: 'other' as Head, label: 'Special', disabled: true }] : HEADS);
	const ICONS: Record<string, typeof Square> = { rectangle: Square, ellipse: Circle, diamond: Diamond, text: Type };
	const more = $derived(diagram.shapes.filter((s) => !(s.id in ICONS)));
	const box = (item: Item, place: (p: Point) => Point) => {
		const p = place(item);
		return { x: p.x, y: p.y, width: item.width * zoom, height: item.height * zoom };
	};
	const spot = (b: Box, h: Handle) => ({ x: b.x + (h.includes('w') ? 0 : h.includes('e') ? b.width : b.width / 2), y: b.y + (h.includes('n') ? 0 : h.includes('s') ? b.height : b.height / 2) });
</script>

<script lang="ts" module>
	/** What was copied, for every open drawing. */
	const diagramClip: { now?: Clip } = {};
</script>

{#snippet color(part: 'fill' | 'stroke' | 'ink', name: string)}
	{#if has(part)}
		<label class="colour" title={name}>
			<span class="swatch {part}" class:none={value(part) === 'none'} style:--colour={hex(value(part))}>{part === 'ink' ? 'A' : ''}</span>
			<input type="color" list="cc-palette" aria-label={name} value={hex(value(part))} onchange={(e) => look({ [part]: e.currentTarget.value })} />
		</label>
	{/if}
{/snippet}
{#snippet entry(name: string, run: () => void, disabled = false)}
	<ContextMenu.Item class="cc-menu-item" {disabled} onSelect={run}><span class="cc-menu-label">{name}</span></ContextMenu.Item>
{/snippet}
{#snippet over(place: (p: Point) => Point)}
	<svg class="over" class:pen aria-hidden="true">
		{#each chosen as item (item.id)}
			{#if item.kind === 'line' && item.way}
				<polyline class="chosen" points={item.way.map((p) => place(p)).map((p) => `${p.x},${p.y}`).join(' ')} />
			{:else}
				{@const b = box(item, place)}
				{@const m = middleOf(b)}
				<g transform="rotate({item.angle} {m.x} {m.y})">
					<rect class="chosen" x={b.x - 2} y={b.y - 2} width={b.width + 4} height={b.height + 4} />
					{#if item === single && can && !editing && !item.locked}
						{#if item.resizable}
							<line class="chosen" x1={m.x} y1={b.y - 2} x2={m.x} y2={b.y - 24} />
							<circle class="handle" style:cursor="grab" data-part="rotate" cx={m.x} cy={b.y - 26} r="5" />
							{#each HANDLES as h (h)}
								{@const p = spot(b, h)}
								{#if (h.length === 2 || (h === 'n' || h === 's' ? b.width : b.height) > 60) && (item.kind !== 'text' || h.length === 2)}<rect class="handle" style:cursor="{h}-resize" data-part={h} x={p.x - 4.5 + (h.includes('w') ? -2 : h.includes('e') ? 2 : 0)} y={p.y - 4.5 + (h.includes('n') ? -2 : h.includes('s') ? 2 : 0)} width="9" height="9" rx="2" />{/if}
							{/each}
						{/if}
						{#if !item.way && !item.angle}
							{#each [[b.x - 20, m.y], [b.x + b.width + 20, m.y], [m.x, b.y + b.height + 20]] as [x, y], i (i)}<circle class="dot" data-part="connect" cx={x} cy={y} r="6"><title>Drag to connect</title></circle>{/each}
						{/if}
					{/if}
				</g>
			{/if}
		{/each}
		{#if single?.kind === 'line' && single.way && can && !editing && !single.angle}
			{@const way = single.way}
			{#if single.bends}
				{@const corners = [way[0]!, ...single.bends, way.at(-1)!]}
				{#each corners.slice(1) as p, i (i)}
					{@const [a, b] = [place(corners[i]!), place(p)]}
					{#if Math.hypot(a.x - b.x, a.y - b.y) > 40}<circle class="handle corner" data-part="corner" data-at={i} cx={(a.x + b.x) / 2} cy={(a.y + b.y) / 2} r="4" />{/if}
				{/each}
				{#each single.bends as p, i (i)}{@const at = place(p)}<circle class="handle" data-part="bend" data-at={i} cx={at.x} cy={at.y} r="5" />{/each}
			{/if}
			{#each [['start', way[0]!], ['end', way.at(-1)!]] as const as [part, p] (part)}{@const at = place(p)}<circle class="handle end" data-part={part} cx={at.x} cy={at.y} r="6" />{/each}
		{/if}
		{#if target}{@const b = box(target, place)}<rect class="target" x={b.x - 3} y={b.y - 3} width={b.width + 6} height={b.height + 6} />{/if}
		{#if marquee}{@const p = place(marquee)}<rect class="marquee" x={p.x} y={p.y} width={marquee.width * zoom} height={marquee.height * zoom} />{/if}
	</svg>
	{#if editing && byId.get(editing.id)}
		<textarea class="field" aria-label="Text" style={fieldAt(byId.get(editing.id)!, place)} bind:this={input} bind:value={editing.text} onblur={written} onpointerdown={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()} onkeydown={(e) => {
			e.stopPropagation();
			if (e.key !== 'Escape' && !(e.key === 'Enter' && (e.ctrlKey || e.metaKey))) return;
			e.preventDefault();
			written();
			pane?.focus();
		}}></textarea>
	{/if}
{/snippet}

<div class="drawing">
	<ContextMenu.Root>
		<ContextMenu.Trigger class="cc-drawing-trigger" disabled={!can} oncontextmenu={(e: MouseEvent) => {
			const hit = pane && itemAt(shown.items, pane.toDrawing(e.clientX, e.clientY), near());
			if (can && !(hit && selection.includes(hit.id))) selection = hit ? diagram.whole(hit.id) : [];
		}}>
			<DiagramPane bind:this={pane} bind:zoom svg={shown.svg} background={diagram.background} {label} most={shown.items.length ? 2 : 1} onpress={can ? press : undefined} ontap={tap} ondouble={can ? (p) => void write(itemAt(shown.items, p, near())?.id) : undefined} onkey={key} {over} />
		</ContextMenu.Trigger>
		<ContextMenu.Portal>
			<ContextMenu.Content class="cc-menu-content" onCloseAutoFocus={(e) => (e.preventDefault(), editing || pane?.focus())}>
				{#if selection.length}
					{#if single?.text !== undefined}{@render entry('Edit Text', () => void setTimeout(() => write(single.id), 0))}{/if}
					{#if single?.bends?.length}{@render entry('Straighten', () => apply((d) => d.setBends(single.id, [])))}{/if}
					{@render entry('Copy', copy)}
					{@render entry('Duplicate', duplicate)}
					{@render entry('Bring to Front', () => apply((d) => d.order(selection, 'front')))}
					{@render entry('Send to Back', () => apply((d) => d.order(selection, 'back')))}
					<ContextMenu.Separator class="cc-menu-separator" />
					{@render entry('Delete', erase)}
				{:else}
					{@render entry('Paste', paste, !diagramClip.now)}
					{@render entry('Select All', () => (selection = shown.items.filter((i) => !i.locked).map((i) => i.id)))}
					{@render entry('Show the Whole Diagram', fit)}
				{/if}
			</ContextMenu.Content>
		</ContextMenu.Portal>
	</ContextMenu.Root>

	{#if can && !shown.items.length}<p class="hint">Add a shape with the buttons below.</p>{/if}
	{#if can && chosen.length && !drag}
		<div class="bar looks" role="toolbar" aria-label="Looks of what is selected">
			{@render color('fill', 'Fill')}
			{#if has('fill')}<IconButton icon={Ban} size={14} label="No Fill" active={value('fill') === 'none'} onclick={() => look({ fill: 'none' })} />{/if}
			{@render color('stroke', 'Line Colour')}
			{@render color('ink', 'Text Colour')}
			{#if has('width')}<Select small label="Line Width" value={String(value('width'))} options={widths} onchange={(w) => look({ width: Number(w) })} />{/if}
			{#if has('dash')}<Select small label="Line Style" value={value('dash')!} options={DASHES} onchange={(dash) => look({ dash })} />{/if}
			{#if has('start')}<Select small label="Start of the Line" title="Start of the line" value={value('start')!} options={heads(value('start'))} onchange={(start) => look({ start })} />{/if}
			{#if has('end')}<Select small label="End of the Line" title="End of the line" value={value('end')!} options={heads(value('end'))} onchange={(end) => look({ end })} />{/if}
			{#if has('size')}<input class="size" type="number" min="4" max="200" title="Text size" aria-label="Text size" value={Math.round(value('size')!)} onchange={(e) => e.currentTarget.valueAsNumber >= 4 && look({ size: Math.min(200, e.currentTarget.valueAsNumber) })} />{/if}
			<span class="separator"></span>
			<IconButton icon={BringToFront} size={15} label="Bring to Front" onclick={() => apply((d) => d.order(selection, 'front'))} />
			<IconButton icon={SendToBack} size={15} label="Send to Back" onclick={() => apply((d) => d.order(selection, 'back'))} />
			<IconButton icon={Copy} size={15} label="Duplicate" shortcut="Ctrl+D" onclick={duplicate} />
			<IconButton icon={Trash} size={15} label="Delete" shortcut="Delete" onclick={erase} />
		</div>
	{/if}
	{#if can}
		<div class="bar add" role="toolbar" aria-label="Add to the diagram">
			{#each diagram.shapes.filter((s) => s.id in ICONS) as s (s.id)}<IconButton icon={ICONS[s.id]!} size={17} label="Add {s.label}" onclick={() => add(s.id)} />{/each}
			<IconButton icon={ArrowRight} size={17} label="Add Line" tooltip="Add Line (between two selected shapes, or loose)" onclick={addLine} />
			{#if diagram.pen}<IconButton icon={Pencil} size={17} label="Draw by Hand" active={pen} onclick={() => ((pen = !pen), (selection = []))} />{/if}
			{#if more.length === 1}<IconButton icon={Shapes} size={17} label="Add {more[0]!.label}" onclick={() => add(more[0]!.id)} />
			{:else if more.length}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>{#snippet child({ props })}<IconButton {...props} icon={Shapes} size={17} label="More Shapes" />{/snippet}</DropdownMenu.Trigger>
					<DropdownMenu.Portal>
						<DropdownMenu.Content class="cc-menu-content" side="top" sideOffset={6} collisionPadding={8} onCloseAutoFocus={(e) => (e.preventDefault(), pane?.focus())}>
							{#each more as s (s.id)}<DropdownMenu.Item class="cc-menu-item" onSelect={() => add(s.id)}><span class="cc-menu-label">{s.label}</span></DropdownMenu.Item>{/each}
						</DropdownMenu.Content>
					</DropdownMenu.Portal>
				</DropdownMenu.Root>
			{/if}
		</div>
	{/if}
</div>

<style>
	.drawing {
		position: relative;
		height: 100%;
	}
	.drawing :global(.cc-drawing-trigger) {
		height: 100%;
	}
	.over {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
		overflow: hidden;
	}
	.over.pen {
		pointer-events: auto;
		cursor: crosshair;
	}
	.chosen {
		fill: none;
		stroke: var(--cc-accent);
		stroke-width: 1.5;
	}
	polyline.chosen {
		stroke-width: 5;
		stroke-opacity: 0.3;
	}
	.handle,
	.dot {
		fill: #ffffff;
		stroke: var(--cc-accent);
		stroke-width: 1.5;
		pointer-events: auto;
		cursor: move;
	}
	.handle.end {
		fill: var(--cc-accent);
		stroke: #ffffff;
	}
	.handle.corner,
	.dot {
		fill-opacity: 0.6;
		stroke-opacity: 0.6;
	}
	.dot {
		fill: var(--cc-accent);
		cursor: crosshair;
	}
	.dot:hover,
	.handle.corner:hover {
		fill-opacity: 1;
		stroke-opacity: 1;
	}
	.target {
		fill: none;
		stroke: var(--cc-accent);
		stroke-width: 3;
	}
	.marquee {
		fill: color-mix(in srgb, var(--cc-accent) 15%, transparent);
		stroke: var(--cc-accent);
	}
	@media (pointer: coarse) {
		.handle,
		.dot {
			/* The room around it counts too. */
			stroke-width: 14;
			stroke-opacity: 0.25;
		}
	}
	.field {
		position: absolute;
		padding: 6px;
		border: 2px solid var(--cc-accent);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated, var(--cc-bg-editor));
		color: var(--cc-fg);
		font-family: inherit;
		text-align: center;
		resize: none;
		outline: none;
	}
	.bar {
		position: absolute;
		left: 50%;
		display: flex;
		align-items: center;
		gap: 4px;
		max-width: calc(100% - 16px);
		padding: 4px;
		overflow-x: auto;
		scrollbar-width: none;
		transform: translateX(-50%);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated, var(--cc-bg-panel));
		color: var(--cc-fg-muted);
		box-shadow: var(--cc-shadow-md, 0 4px 12px rgb(0 0 0 / 0.3));
		font-size: var(--cc-font-size-xs);
	}
	.bar > :global(*) {
		flex: none;
	}
	.looks {
		top: 8px;
	}
	.add {
		bottom: 12px;
	}
	.separator {
		width: 1px;
		height: 18px;
		background: var(--cc-border);
	}
	.colour {
		position: relative;
		display: inline-flex;
		padding: 3px;
		cursor: pointer;
	}
	.colour input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.colour:focus-within {
		border-radius: var(--cc-radius-sm);
		outline: 1px solid var(--cc-accent);
	}
	.swatch {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 1px solid color-mix(in srgb, var(--cc-fg) 35%, transparent);
		border-radius: 4px;
		background: var(--colour);
	}
	.swatch.stroke {
		border: 5px solid var(--colour);
		background: transparent;
		outline: 1px solid color-mix(in srgb, var(--cc-fg) 35%, transparent);
	}
	.swatch.ink {
		background: transparent;
		border-bottom: 5px solid var(--colour);
		color: var(--cc-fg);
		font-weight: 600;
		line-height: 1;
	}
	.swatch.none {
		border: 1px solid color-mix(in srgb, var(--cc-fg) 35%, transparent);
		background: linear-gradient(135deg, transparent 46%, #e5484d 46% 54%, transparent 54%);
	}
	.size {
		width: 52px;
		height: 24px;
		padding: 0 4px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, transparent);
		color: var(--cc-fg);
	}
	.hint {
		position: absolute;
		top: 45%;
		width: 100%;
		margin: 0;
		color: #777777;
		text-align: center;
		pointer-events: none;
	}
</style>
