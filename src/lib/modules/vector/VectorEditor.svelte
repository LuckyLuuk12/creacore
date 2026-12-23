<script lang="ts">
	import AlignCenterH from '@lucide/svelte/icons/align-center-horizontal';
	import AlignCenterV from '@lucide/svelte/icons/align-center-vertical';
	import AlignEndH from '@lucide/svelte/icons/align-end-horizontal';
	import AlignEndV from '@lucide/svelte/icons/align-end-vertical';
	import AlignStartH from '@lucide/svelte/icons/align-start-horizontal';
	import SpreadH from '@lucide/svelte/icons/align-horizontal-distribute-center';
	import SpreadV from '@lucide/svelte/icons/align-vertical-distribute-center';
	import AlignStartV from '@lucide/svelte/icons/align-start-vertical';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Circle from '@lucide/svelte/icons/circle';
	import Copy from '@lucide/svelte/icons/copy';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import FlipH from '@lucide/svelte/icons/flip-horizontal';
	import FlipV from '@lucide/svelte/icons/flip-vertical';
	import Group from '@lucide/svelte/icons/group';
	import Hand from '@lucide/svelte/icons/hand';
	import ImageDown from '@lucide/svelte/icons/image-down';
	import Maximize from '@lucide/svelte/icons/maximize';
	import MousePointer from '@lucide/svelte/icons/mouse-pointer-2';
	import PanelRight from '@lucide/svelte/icons/panel-right';
	import PenTool from '@lucide/svelte/icons/pen-tool';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Slash from '@lucide/svelte/icons/slash';
	import Spline from '@lucide/svelte/icons/spline';
	import Square from '@lucide/svelte/icons/square';
	import Exclude from '@lucide/svelte/icons/squares-exclude';
	import Intersect from '@lucide/svelte/icons/squares-intersect';
	import Subtract from '@lucide/svelte/icons/squares-subtract';
	import Unite from '@lucide/svelte/icons/squares-unite';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Type from '@lucide/svelte/icons/type';
	import Ungroup from '@lucide/svelte/icons/ungroup';
	import { onMount, tick, untrack, type Component } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { stem } from '#lib/core/paths/paths.ts';
	import { saveFile } from '#lib/modules/blockbench/files.ts';
	import { editText, inField, undoKey } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { combine, type Combination } from './combine';
	import {
		change,
		current,
		duplicate,
		group,
		handDown,
		inOrder,
		insert,
		isGroup,
		isObject,
		make,
		MARK,
		nameOf,
		nodesOf,
		objectsIn,
		outline,
		pageOf,
		pasted,
		readDrawing,
		removeElement,
		rename,
		reorder,
		safeDrawing,
		setLook,
		setNodes,
		setPage,
		setText,
		setTransform,
		textOf,
		transformOf,
		ungroup,
		writeDrawing,
		type Look,
		type Order,
		type Source
	} from './drawing';
	import GradientBar from './GradientBar.svelte';
	import { css, dropUnused, gradientAt, placement, readGradient, setGradient, target, type Gradient, type Paint } from './gradients';
	import { svgToPng } from './png';
	import { applyTo, around, fromNodes, IDENTITY, invert, parsePath, toNodes, transformPath, multiply, rotation, scaling, short, smooth, splitAfter, translation, writePath, writeTransform, type Box, type Matrix, type Point, type Subpath } from './path';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const locked = $derived(model.readOnly || !model.loaded);

	type Tool = 'select' | 'points' | 'rect' | 'ellipse' | 'line' | 'pen' | 'pencil' | 'text' | 'pan';
	const TOOLS: { id: Tool; label: string; key: string; icon: Component }[] = [
		{ id: 'select', label: 'Select and Move', key: 'V', icon: MousePointer },
		{ id: 'points', label: 'Edit Points', key: 'N', icon: Spline },
		{ id: 'rect', label: 'Rectangle', key: 'R', icon: Square },
		{ id: 'ellipse', label: 'Ellipse', key: 'O', icon: Circle },
		{ id: 'line', label: 'Line', key: 'L', icon: Slash },
		{ id: 'pen', label: 'Pen (click for corners, drag for curves)', key: 'P', icon: PenTool },
		{ id: 'pencil', label: 'Pencil (draw freely)', key: 'B', icon: Pencil },
		{ id: 'text', label: 'Text', key: 'T', icon: Type },
		{ id: 'pan', label: 'Pan (or hold Space)', key: 'H', icon: Hand }
	];
	let tool = $state<Tool>('select');

	// ---- the drawing ------------------------------------------------------------------

	let source = $state.raw<Source>();
	let error = $state<string>();
	/** Raised after every change, as elements are changed in place. */
	let revision = $state(0);
	let selection = $state.raw<Element[]>([]);
	/** The group whose parts are being selected. */
	let scope = $state.raw<Element>();
	let written: string | undefined;

	const plain = (text: string) => text.replace(/\r\n?/g, '\n');
	const placeOf = (el: Element): number[] => (el.parentElement ? [...placeOf(el.parentElement), [...el.parentElement.children].indexOf(el)] : []);
	const at = (root: Element, place: number[]) => place.reduce<Element | undefined>((el, i) => el?.children[i], root);

	/** A drawing that is one large group is entered right away. */
	function innermost(root: Element): Element {
		let el = root;
		for (let only = objectsIn(el); only.length === 1 && isGroup(only[0]!) && !writeTransform(transformOf(only[0]!)); only = objectsIn(el)) el = only[0]!;
		return el;
	}

	$effect(() => {
		const text = model.text;
		if (!model.loaded || plain(text) === written) return;
		untrack(() => {
			try {
				const next = readDrawing(text);
				const places = selection.map((el) => [placeOf(el), el.localName] as const);
				const inside = scope && placeOf(scope);
				source = next;
				written = plain(text);
				error = undefined;
				selection = places.map(([p, tag]) => [at(next.root, p), tag] as const).filter(([el, tag]) => el?.localName === tag).map(([el]) => el!);
				const same = inside && at(next.root, inside);
				scope = same && (isGroup(same) || same === next.root) ? same : innermost(next.root);
				revision++;
			} catch (e) {
				error = nativeErrorMessage(e);
			}
		});
	});

	/** Changes the drawing and writes it to the text. */
	function commit(work: (s: Source) => Element[] | void) {
		if (!source || locked || error) return;
		const next = work(source);
		selection = (next ?? selection).map(current).filter((el) => source!.root.contains(el));
		if (scope && !source.root.contains(scope)) scope = source.root;
		const text = writeDrawing(source);
		written = plain(text);
		editText(app, editor, text);
		revision++;
	}

	const page = $derived((void revision, source ? pageOf(source.root) : { x: 0, y: 0, width: 300, height: 150 }));

	// ---- showing it -------------------------------------------------------------------

	let stage = $state<HTMLDivElement>();
	let holder = $state<HTMLDivElement>();
	let width = $state(0);
	let height = $state(0);
	let camera = $state.raw({ x: 0, y: 0, zoom: 1 });
	let shown: SVGSVGElement | undefined;
	let drawn = new Map<Element, SVGGraphicsElement>();
	let origin = new Map<Element, Element>();
	/** Raised when what is shown changed, for the frames around it. */
	let painted = $state(0);

	$effect(() => {
		void revision;
		if (!holder || !source) return;
		const shadow = holder.shadowRoot ?? holder.attachShadow({ mode: 'open' });
		const safe = safeDrawing(source);
		shown = safe?.svg;
		drawn = new Map();
		origin = new Map();
		if (safe) {
			for (const el of [safe.svg, ...safe.svg.querySelectorAll<SVGGraphicsElement>(`[${MARK}]`)]) {
				const from = safe.elements[Number(el.getAttribute(MARK))];
				if (!from) continue;
				drawn.set(from, el);
				origin.set(el, from);
			}
			safe.svg.style.cssText = 'position:absolute;overflow:visible;display:block';
			safe.svg.setAttribute('preserveAspectRatio', 'none');
		}
		shadow.replaceChildren(...(safe ? [safe.svg] : []));
		untrack(place);
	});
	function place() {
		if (!shown) return;
		const p = page;
		shown.setAttribute('viewBox', `${p.x} ${p.y} ${p.width} ${p.height}`);
		shown.setAttribute('width', String(p.width * camera.zoom));
		shown.setAttribute('height', String(p.height * camera.zoom));
		shown.style.left = `${camera.x}px`;
		shown.style.top = `${camera.y}px`;
		painted++;
	}
	$effect(() => {
		void camera;
		void page;
		untrack(place);
	});

	const toScreen = (p: Point): Point => ({ x: (p.x - page.x) * camera.zoom + camera.x, y: (p.y - page.y) * camera.zoom + camera.y });
	const toPage = (clientX: number, clientY: number): Point => {
		const box = stage!.getBoundingClientRect();
		return { x: (clientX - box.left - camera.x) / camera.zoom + page.x, y: (clientY - box.top - camera.y) / camera.zoom + page.y };
	};
	function zoomAt(px: number, py: number, zoom: number) {
		const next = Math.min(256, Math.max(0.02, zoom));
		camera = { zoom: next, x: px - ((px - camera.x) / camera.zoom) * next, y: py - ((py - camera.y) / camera.zoom) * next };
	}
	function fit() {
		if (!width || !height) return;
		const zoom = Math.min((width - 60) / page.width, (height - 60) / page.height, 64);
		camera = { zoom, x: (width - page.width * zoom) / 2, y: (height - page.height * zoom) / 2 };
	}
	/** The whole page stays in view until the user moves or zooms. */
	let fitted: { x: number; y: number; zoom: number } | undefined;
	$effect(() => {
		if (!width || !height || !source) return;
		untrack(() => {
			if (fitted && camera !== fitted) return;
			fit();
			fitted = camera;
		});
	});

	/** From the coordinates of an element to those of the page. */
	function matrixOf(el: Element): Matrix {
		const [own, root] = [drawn.get(el)?.getScreenCTM?.(), shown?.getScreenCTM?.()];
		if (!own || !root) return IDENTITY;
		const array = (m: DOMMatrix): Matrix => [m.a, m.b, m.c, m.d, m.e, m.f];
		const back = invert(array(root));
		return back ? multiply(back, array(own)) : IDENTITY;
	}
	const parentMatrix = (el: Element) => (el.parentElement && el.parentElement !== source?.root ? matrixOf(el.parentElement) : IDENTITY);
	function boxOf(el: Element): Box | undefined {
		try {
			const b = drawn.get(el)?.getBBox();
			return b ? { x: b.x, y: b.y, width: b.width, height: b.height } : undefined;
		} catch {
			return undefined;
		}
	}
	const corners = (b: Box): Point[] => [
		{ x: b.x, y: b.y },
		{ x: b.x + b.width, y: b.y },
		{ x: b.x + b.width, y: b.y + b.height },
		{ x: b.x, y: b.y + b.height }
	];
	const pageBox = (el: Element): Box | undefined => {
		const b = boxOf(el);
		const m = matrixOf(el);
		return b && around(corners(b).map((p) => applyTo(m, p)));
	};
	const together = (els: readonly Element[]) => around(els.flatMap((el) => { const b = pageBox(el); return b ? corners(b) : []; }));

	/** Around the selection: turned with a single element, upright around several. */
	const frame = $derived.by((): { m: Matrix; box: Box } | undefined => {
		void painted;
		if (!selection.length) return undefined;
		if (selection.length === 1) {
			const box = boxOf(selection[0]!);
			return box && { m: matrixOf(selection[0]!), box };
		}
		const box = together(selection);
		return box && { m: IDENTITY, box };
	});
	const frameCorners = $derived(frame && corners(frame.box).map((p) => toScreen(applyTo(frame.m, p))));
	const bounds = $derived((void painted, selection.length ? together(selection) : undefined));

	// ---- pointer ----------------------------------------------------------------------

	let hovered = $state.raw<Element>();
	let marquee = $state.raw<Box>();
	let guides = $state.raw<{ a: Point; b: Point }[]>([]);
	let space = $state(false);
	let busy = $state(false);
	let draft = $state.raw<string>();
	let cancel: (() => void) | undefined;

	function follow(event: PointerEvent, move: (e: PointerEvent) => void, end: (cancelled: boolean, e: PointerEvent) => void) {
		busy = true;
		stage?.focus({ preventScroll: true });
		const own = (fn: (e: PointerEvent) => void) => (e: PointerEvent) => e.pointerId === event.pointerId && fn(e);
		const onmove = own(move);
		const stop = (cancelled: boolean) => (e: PointerEvent) => {
			window.removeEventListener('pointermove', onmove);
			window.removeEventListener('pointerup', onup);
			window.removeEventListener('pointercancel', oncancel);
			cancel = undefined;
			busy = false;
			end(cancelled, e);
		};
		const onup = own(stop(false));
		const oncancel = own(stop(true));
		window.addEventListener('pointermove', onmove);
		window.addEventListener('pointerup', onup);
		window.addEventListener('pointercancel', oncancel);
		cancel = () => stop(true)(event);
	}

	const fingers = new Map<number, Point>();
	function pinch(event: PointerEvent): boolean {
		if (event.pointerType !== 'touch') return false;
		fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		const track = (e: PointerEvent) => {
			const before = fingers.get(e.pointerId);
			if (e.pointerId !== event.pointerId || !before) return;
			const now = { x: e.clientX, y: e.clientY };
			fingers.set(e.pointerId, now);
			const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
			if (!other || fingers.size !== 2) return;
			const box = stage!.getBoundingClientRect();
			const middle = { x: (now.x + other.x) / 2 - box.left, y: (now.y + other.y) / 2 - box.top };
			camera = { ...camera, x: camera.x + (now.x - before.x) / 2, y: camera.y + (now.y - before.y) / 2 };
			zoomAt(middle.x, middle.y, (camera.zoom * Math.hypot(now.x - other.x, now.y - other.y)) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)));
		};
		const forget = (e: PointerEvent) => {
			if (e.pointerId !== event.pointerId) return;
			fingers.delete(e.pointerId);
			window.removeEventListener('pointermove', track);
			window.removeEventListener('pointerup', forget);
			window.removeEventListener('pointercancel', forget);
		};
		window.addEventListener('pointermove', track);
		window.addEventListener('pointerup', forget);
		window.addEventListener('pointercancel', forget);
		if (fingers.size < 2) return false;
		cancel?.();
		return true;
	}

	/** The element under the pointer, and the part of the scope it belongs to. */
	function hit(event: PointerEvent | MouseEvent, deep = false): Element | undefined {
		const found = holder?.shadowRoot?.elementsFromPoint(event.clientX, event.clientY) ?? [];
		for (const f of found) {
			let el: Element | null = f;
			while (el && !origin.has(el)) el = el.parentElement;
			let from: Element | null | undefined = el && origin.get(el);
			while (from && !isObject(from)) from = from.parentElement;
			if (!from || from === source?.root) continue;
			if (deep) return from;
			const inside = scope ?? source!.root;
			while (from && from.parentElement !== inside) from = from.parentElement;
			if (from) return from;
		}
		return undefined;
	}

	/** Shows a change while it is being made. */
	function preview(changes: ReadonlyMap<Element, Matrix>) {
		for (const [el, m] of changes) drawn.get(el)?.setAttribute('transform', `matrix(${multiply(m, transformOf(el)).join(' ')})`);
		painted++;
	}
	function unpreview(els: readonly Element[]) {
		for (const el of els) {
			const own = el.getAttribute('transform');
			if (own) drawn.get(el)?.setAttribute('transform', own);
			else drawn.get(el)?.removeAttribute('transform');
		}
		painted++;
	}
	/** The same change of the page, for each element in the coordinates of its parent. */
	const each = (els: readonly Element[], m: Matrix): Map<Element, Matrix> =>
		new Map(
			els.map((el) => {
				const parent = parentMatrix(el);
				return [el, multiply(multiply(invert(parent) ?? IDENTITY, m), parent)];
			})
		);
	const changeAll = (els: readonly Element[], m: Matrix) => {
		const changes = each(els, m);
		commit(() => {
			for (const [el, own] of changes) change(el, own);
		});
	};

	const LIMIT = 4;
	function down(event: PointerEvent) {
		if (pinch(event) || !source) return;
		if (editing) finishText();
		stage?.focus({ preventScroll: true });
		if (event.button === 1 || tool === 'pan' || space) return pan(event);
		if (event.button !== 0) return;
		event.preventDefault();
		if (locked || tool === 'select') return pick(event);
		if (tool === 'points') return pointsDown(event);
		if (tool === 'pen') return penDown(event);
		if (tool === 'pencil') return pencilDown(event);
		if (tool === 'text') return textDown(event);
		shapeDown(event);
	}
	function pan(event: PointerEvent) {
		const from = camera;
		follow(event, (e) => (camera = { ...from, x: from.x + e.clientX - event.clientX, y: from.y + e.clientY - event.clientY }), () => undefined);
	}

	function pick(event: PointerEvent) {
		const target = hit(event, event.altKey);
		const add = event.shiftKey || event.ctrlKey || event.metaKey;
		if (!target) {
			const start = toPage(event.clientX, event.clientY);
			const before = add ? selection : [];
			return follow(
				event,
				(e) => {
					marquee = around([start, toPage(e.clientX, e.clientY)]);
					const m = marquee!;
					const inside = objectsIn(scope ?? source!.root).filter((el) => {
						const b = pageBox(el);
						return b && b.x >= m.x && b.y >= m.y && b.x + b.width <= m.x + m.width && b.y + b.height <= m.y + m.height;
					});
					selection = [...new Set([...before, ...inside])];
				},
				() => {
					if (!marquee && !add) {
						// A click beside everything leaves the group.
						if (!selection.length && scope !== source?.root && source) scope = innermost(source.root);
						selection = [];
					}
					marquee = undefined;
				}
			);
		}
		const was = selection.includes(target);
		if (!was) selection = add ? [...selection, target] : [target];
		if (event.altKey && target.parentElement) scope = target.parentElement;
		if (locked) return;
		const moving = inOrder(selection);
		const start = together(moving);
		const others = snapBoxes(moving);
		let m: Matrix | undefined;
		follow(
			event,
			(e) => {
				let dx = (e.clientX - event.clientX) / camera.zoom;
				let dy = (e.clientY - event.clientY) / camera.zoom;
				if (!m && Math.hypot(dx, dy) * camera.zoom < LIMIT) return;
				if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
				if (start && !e.ctrlKey && !e.metaKey) [dx, dy] = snapped({ ...start, x: start.x + dx, y: start.y + dy }, others, dx, dy);
				m = translation(dx, dy);
				preview(each(moving, m));
			},
			(cancelled) => {
				guides = [];
				unpreview(moving);
				if (m && !cancelled) changeAll(moving, m);
				else if (was && !cancelled) selection = add ? selection.filter((el) => el !== target) : [target];
			}
		);
	}

	const snapBoxes = (moving: readonly Element[]): Box[] => [
		page,
		...objectsIn(scope ?? source!.root)
			.filter((el) => !moving.includes(el))
			.slice(0, 200)
			.map(pageBox)
			.filter((b): b is Box => !!b)
	];
	/** Onto the edges and middles of others when close. */
	function snapped(box: Box, others: readonly Box[], dx: number, dy: number): [number, number] {
		const lines: typeof guides = [];
		const axis = (a: 'x' | 'y', size: 'width' | 'height', c: 'x' | 'y', cross: 'width' | 'height') => {
			let best = 6 / camera.zoom;
			let found: { shift: number; at: number; other: Box } | undefined;
			for (const o of others)
				for (const line of [o[a], o[a] + o[size] / 2, o[a] + o[size]])
					for (const own of [box[a], box[a] + box[size] / 2, box[a] + box[size]])
						if (Math.abs(line - own) < best) {
							best = Math.abs(line - own);
							found = { shift: line - own, at: line, other: o };
						}
			if (!found) return 0;
			const [from, to] = [Math.min(box[c], found.other[c]), Math.max(box[c] + box[cross], found.other[c] + found.other[cross])];
			lines.push(a === 'x' ? { a: { x: found.at, y: from }, b: { x: found.at, y: to } } : { a: { x: from, y: found.at }, b: { x: to, y: found.at } });
			return found.shift;
		};
		const next: [number, number] = [dx + axis('x', 'width', 'y', 'height'), dy + axis('y', 'height', 'x', 'width')];
		guides = lines;
		return next;
	}

	const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
	type Handle = (typeof HANDLES)[number];
	const handlePoint = (b: Box, h: Handle): Point => ({ x: h.includes('w') ? b.x : h.includes('e') ? b.x + b.width : b.x + b.width / 2, y: h.includes('n') ? b.y : h.includes('s') ? b.y + b.height : b.y + b.height / 2 });
	const OPPOSITE: Record<Handle, Handle> = { nw: 'se', n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e' };

	function sizeDown(event: PointerEvent, handle: Handle) {
		if (event.button !== 0 || !frame || locked) return;
		event.stopPropagation();
		event.preventDefault();
		const { m, box } = frame;
		const back = invert(m);
		if (!back) return;
		const els = inOrder(selection);
		const single = els.length === 1;
		let next: Matrix | undefined;
		follow(
			event,
			(e) => {
				const p = applyTo(back, toPage(e.clientX, e.clientY));
				const fixed = e.altKey ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : handlePoint(box, OPPOSITE[handle]);
				const from = handlePoint(box, handle);
				const ratio = (now: number, was: number) => (Math.abs(was) < 1e-9 ? 1 : now / was || 0.001);
				let sx = /[ew]/.test(handle) ? ratio(p.x - fixed.x, from.x - fixed.x) : 1;
				let sy = /[ns]/.test(handle) ? ratio(p.y - fixed.y, from.y - fixed.y) : 1;
				const el = els[0]!.localName;
				if (e.shiftKey || (single && (el === 'text' || el === 'image') && handle.length === 2)) {
					const s = handle.length === 1 ? (/[ew]/.test(handle) ? sx : sy) : Math.max(Math.abs(sx), Math.abs(sy));
					sx = handle.length === 1 ? s : Math.sign(sx) * s;
					sy = handle.length === 1 ? s : Math.sign(sy) * s;
				}
				// In the coordinates of the frame, then of the page.
				next = multiply(multiply(m, scaling(sx, sy, fixed)), back);
				preview(each(els, next));
			},
			(cancelled) => {
				unpreview(els);
				if (next && !cancelled) changeAll(els, next);
			}
		);
	}

	let turned = $state<number>();
	function turnDown(event: PointerEvent) {
		if (event.button !== 0 || !frame || locked) return;
		event.stopPropagation();
		event.preventDefault();
		const { m, box } = frame;
		const center = applyTo(m, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
		const els = inOrder(selection);
		const angle = (e: PointerEvent) => {
			const p = toPage(e.clientX, e.clientY);
			return (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI;
		};
		const start = angle(event);
		let next: Matrix | undefined;
		follow(
			event,
			(e) => {
				let by = angle(e) - start;
				if (e.shiftKey) by = Math.round(by / 15) * 15;
				turned = ((((Math.round(by * 10) / 10) % 360) + 540) % 360) - 180;
				next = rotation(by, center);
				preview(each(els, next));
			},
			(cancelled) => {
				turned = undefined;
				unpreview(els);
				if (next && !cancelled) changeAll(els, next);
			}
		);
	}

	// ---- drawing new things ------------------------------------------------------------

	let look = $state({ fill: '#4c8dff', stroke: 'none', width: 2 });
	const line = () => ({ fill: 'none', stroke: look.stroke === 'none' ? '#333333' : look.stroke, 'stroke-width': look.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
	const solid = () => ({ fill: look.fill, ...(look.stroke === 'none' ? {} : { stroke: look.stroke, 'stroke-width': look.width }) });

	/** Adds an element that was made in the coordinates of the page. */
	function add(el: Element, keep = false) {
		const parent = scope ?? source!.root;
		const back = parent === source!.root ? IDENTITY : (invert(matrixOf(parent)) ?? IDENTITY);
		commit(() => {
			if (writeTransform(back)) change(el, back);
			insert(parent, el);
			return [el];
		});
		if (!keep) tool = 'select';
	}

	function shapeDown(event: PointerEvent) {
		const start = toPage(event.clientX, event.clientY);
		const kind = tool;
		let box: Box | undefined;
		let end = start;
		follow(
			event,
			(e) => {
				end = toPage(e.clientX, e.clientY);
				if (e.shiftKey) {
					const [dx, dy] = [end.x - start.x, end.y - start.y];
					if (kind === 'line') {
						const turn = (Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI) / 12;
						const l = Math.hypot(dx, dy);
						end = { x: start.x + Math.cos(turn) * l, y: start.y + Math.sin(turn) * l };
					} else {
						const l = Math.max(Math.abs(dx), Math.abs(dy));
						end = { x: start.x + Math.sign(dx) * l, y: start.y + Math.sign(dy) * l };
					}
				}
				box = around([start, end]);
				const b = box!;
				draft = kind === 'line' ? `M${start.x} ${start.y}L${end.x} ${end.y}` : kind === 'rect' ? `M${b.x} ${b.y}h${b.width}v${b.height}h${-b.width}Z` : `M${b.x} ${b.y + b.height / 2}a${b.width / 2} ${b.height / 2} 0 1 1 ${b.width} 0a${b.width / 2} ${b.height / 2} 0 1 1 ${-b.width} 0Z`;
			},
			(cancelled) => {
				draft = undefined;
				if (cancelled) return;
				const usual = Math.max(page.width, page.height) / 6;
				if (!box || Math.hypot(box.width, box.height) * camera.zoom < LIMIT) {
					box = { x: start.x, y: start.y, width: usual, height: usual };
					end = { x: start.x + usual, y: start.y };
				}
				const { document } = source!;
				if (kind === 'line') add(make(document, 'line', { x1: start.x, y1: start.y, x2: end.x, y2: end.y, ...line() }));
				else if (kind === 'rect') add(make(document, 'rect', { ...box, ...solid() }));
				else add(make(document, 'ellipse', { cx: box.x + box.width / 2, cy: box.y + box.height / 2, rx: box.width / 2, ry: box.height / 2, ...solid() }));
			}
		);
	}

	function pencilDown(event: PointerEvent) {
		const points = [toPage(event.clientX, event.clientY)];
		follow(
			event,
			(e) => {
				for (const c of e.getCoalescedEvents?.() ?? [e]) points.push(toPage(c.clientX, c.clientY));
				draft = `M${points.map((p) => `${p.x} ${p.y}`).join('L')}`;
			},
			(cancelled) => {
				draft = undefined;
				if (!cancelled && points.length > 2) add(make(source!.document, 'path', { d: writePath(fromNodes([smooth(points, 1.5 / camera.zoom)])), ...line() }), true);
			}
		);
	}

	let pen = $state.raw<Subpath>();
	let penAt = $state.raw<Point>();
	function penDown(event: PointerEvent) {
		const p = toPage(event.clientX, event.clientY);
		const first = pen?.nodes[0];
		const close = pen && pen.nodes.length > 1 && first && Math.hypot(first.x - p.x, first.y - p.y) * camera.zoom < 9;
		if (close) {
			pen = { ...pen!, closed: true };
			return finishPen();
		}
		const nodes = [...(pen?.nodes ?? []), { ...p }];
		pen = { nodes, closed: false };
		follow(
			event,
			(e) => {
				const h = toPage(e.clientX, e.clientY);
				if (Math.hypot(h.x - p.x, h.y - p.y) * camera.zoom < LIMIT) return;
				pen = { nodes: [...nodes.slice(0, -1), { ...p, after: h, before: { x: 2 * p.x - h.x, y: 2 * p.y - h.y } }], closed: false };
			},
			() => undefined
		);
	}
	function finishPen() {
		const path = pen;
		pen = undefined;
		penAt = undefined;
		if (!path || path.nodes.length < 2) return;
		add(make(source!.document, 'path', { d: writePath(fromNodes([path])), ...(path.closed ? solid() : line()) }));
	}
	const penPath = $derived.by(() => {
		if (!pen) return undefined;
		const nodes = penAt && !busy ? [...pen.nodes, { ...penAt }] : pen.nodes;
		return screenPath([{ nodes, closed: pen.closed }], IDENTITY);
	});
	const map = (p: Point | undefined, m: Matrix) => p && toScreen(applyTo(m, p));
	const screenPath = (paths: readonly Subpath[], m: Matrix) =>
		writePath(fromNodes(paths.map((s) => ({ ...s, nodes: s.nodes.map((n) => ({ ...map(n, m)!, before: map(n.before, m), after: map(n.after, m) })) }))));

	// ---- points -------------------------------------------------------------------------

	const shape = $derived(tool === 'points' && selection.length === 1 && outline(selection[0]!) !== undefined ? selection[0] : undefined);
	let moved = $state.raw<Subpath[]>();
	let chosen = $state.raw<{ path: number; node: number }>();
	const paths = $derived((void revision, moved ?? (shape ? nodesOf(shape) : [])));
	const shapeMatrix = $derived((void painted, shape ? matrixOf(shape) : IDENTITY));
	$effect(() => {
		void shape;
		chosen = undefined;
	});

	function pointsDown(event: PointerEvent) {
		const target = hit(event, true);
		if (target) selection = [target];
		else selection = [];
	}
	function writePoints(next: readonly Subpath[]) {
		if (shape) commit(() => [setNodes(shape, next)]);
	}
	function nodeDown(event: PointerEvent, path: number, node: number, part: 'point' | 'before' | 'after') {
		if (event.button !== 0 || locked) return;
		event.stopPropagation();
		event.preventDefault();
		stage?.focus({ preventScroll: true });
		chosen = { path, node };
		const back = invert(shapeMatrix);
		if (!back) return;
		const from = paths;
		const start = applyTo(back, toPage(event.clientX, event.clientY));
		follow(
			event,
			(e) => {
				const now = applyTo(back, toPage(e.clientX, e.clientY));
				const [dx, dy] = [now.x - start.x, now.y - start.y];
				const by = (p: Point | undefined) => p && { x: p.x + dx, y: p.y + dy };
				moved = from.map((s, i) =>
					i !== path
						? s
						: {
								...s,
								nodes: s.nodes.map((n, j) => {
									if (j !== node) return n;
									if (part === 'point') return { ...by(n)!, before: by(n.before), after: by(n.after) };
									const other = part === 'before' ? 'after' : 'before';
									const handle = by(n[part] ?? n)!;
									const opposite = n[other];
									// Handles in one line stay in line, unless Alt is held.
									const straight = opposite && n[part] && Math.abs((n[part]!.x - n.x) * (opposite.y - n.y) - (n[part]!.y - n.y) * (opposite.x - n.x)) < 0.02 * Math.hypot(n[part]!.x - n.x, n[part]!.y - n.y) * Math.hypot(opposite.x - n.x, opposite.y - n.y);
									if (!straight || e.altKey) return { ...n, [part]: handle };
									const k = Math.hypot(opposite.x - n.x, opposite.y - n.y) / (Math.hypot(handle.x - n.x, handle.y - n.y) || 1);
									return { ...n, [part]: handle, [other]: { x: n.x - (handle.x - n.x) * k, y: n.y - (handle.y - n.y) * k } };
								})
							}
				);
				const live = moved;
				if (shape) drawn.get(shape)?.setAttribute('d', writePath(fromNodes(live)));
			},
			(cancelled) => {
				const next = moved;
				moved = undefined;
				if (next && !cancelled) writePoints(next);
				else revision++;
			}
		);
	}
	const changeNodes = (work: (s: Subpath, node: number) => Subpath | undefined) => {
		if (!chosen) return;
		const { path, node } = chosen;
		writePoints(paths.flatMap((s, i) => (i === path ? (work(s, node) ?? []) : [s])));
	};
	const curve = () =>
		changeNodes((s, i) => {
			const n = s.nodes[i]!;
			const [a, b] = [s.nodes[i - 1] ?? (s.closed ? s.nodes.at(-1) : undefined), s.nodes[i + 1] ?? (s.closed ? s.nodes[0] : undefined)];
			const [p, q] = [a ?? n, b ?? n];
			const [dx, dy] = [(q.x - p.x) / 4, (q.y - p.y) / 4];
			return { ...s, nodes: s.nodes.map((m, j) => (j === i ? { ...n, before: a && { x: n.x - dx, y: n.y - dy }, after: b && { x: n.x + dx, y: n.y + dy } } : m)) };
		});
	const corner = () => changeNodes((s, i) => ({ ...s, nodes: s.nodes.map((n, j) => (j === i ? { x: n.x, y: n.y } : n)) }));
	const dropNode = () => {
		changeNodes((s, i) => (s.nodes.length > 2 ? { ...s, nodes: s.nodes.filter((_, j) => j !== i) } : undefined));
		chosen = undefined;
	};
	const addNode = () => changeNodes((s, i) => splitAfter(s, i));
	const toggleClosed = () => changeNodes((s) => ({ ...s, closed: !s.closed }));

	// ---- text ----------------------------------------------------------------------------

	let editing = $state.raw<{ el: Element; fresh: boolean; at: Point; size: number }>();
	let typed = $state('');
	let field = $state<HTMLTextAreaElement>();
	async function editWords(el: Element, fresh = false) {
		await tick();
		const box = pageBox(el);
		if (!box) return;
		typed = fresh ? '' : textOf(el);
		editing = { el, fresh, at: toScreen(box), size: Math.max(12, Math.min(48, parseFloat(getComputedStyle(drawn.get(el)!).fontSize) * matrixOf(el)[3] * camera.zoom || 16)) };
		await tick();
		field?.focus();
		field?.select();
	}
	function finishText(keep = true) {
		const now = editing;
		if (!now) return;
		editing = undefined;
		if (!typed.trim() && now.fresh) return commit(() => (removeElement(now.el), []));
		if (keep && typed !== textOf(now.el) && typed.trim()) commit(() => setText(now.el, typed));
		stage?.focus({ preventScroll: true });
	}
	function textDown(event: PointerEvent) {
		const target = hit(event, true)?.closest('text');
		if (target) {
			selection = [target];
			tool = 'select';
			return void editWords(target);
		}
		const p = toPage(event.clientX, event.clientY);
		const el = make(source!.document, 'text', { x: p.x, y: p.y, 'font-family': 'sans-serif', 'font-size': Number(short(Math.max(page.height, page.width) / 20, 1)), fill: look.fill === 'none' ? '#333333' : look.fill });
		el.textContent = 'Text';
		add(el);
		void editWords(el, true);
	}

	function open(event: MouseEvent) {
		if (pen) return finishPen();
		if (tool !== 'select' || !source) return;
		const target = hit(event);
		if (!target) return;
		if (isGroup(target)) {
			scope = target;
			const inner = hit(event);
			selection = inner ? [inner] : [];
		} else if (target.localName === 'text' && !locked) void editWords(target);
		else if (outline(target) !== undefined && !locked) {
			selection = [target];
			tool = 'points';
		}
	}

	// ---- commands ------------------------------------------------------------------------

	const removeAll = () => commit(() => (selection.forEach(removeElement), []));
	const duplicateAll = () =>
		commit(() =>
			inOrder(selection).map((el) => {
				const copy = duplicate(el);
				insert(el.parentElement!, copy, el.nextSibling);
				const by = 12 / camera.zoom;
				change(copy, translation(by, by));
				return current(copy);
			})
		);
	const groupAll = () => commit(() => { const g = group(selection); return g ? [g] : undefined; });
	const ungroupAll = () => commit(() => selection.flatMap((el) => (isGroup(el) ? ungroup(el) : [el])));
	const arrange = (order: Order) => commit(() => reorder(selection, order));
	const flip = (x: number, y: number) => bounds && changeAll(inOrder(selection), scaling(x, y, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }));
	const nudge = (dx: number, dy: number) => changeAll(inOrder(selection), translation(dx, dy));

	function align(side: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') {
		// Several are aligned with each other, one with the page.
		const to = selection.length > 1 ? together(selection)! : page;
		const changes = inOrder(selection).map((el) => {
			const b = pageBox(el)!;
			const dx = side === 'left' ? to.x - b.x : side === 'center' ? to.x + to.width / 2 - b.x - b.width / 2 : side === 'right' ? to.x + to.width - b.x - b.width : 0;
			const dy = side === 'top' ? to.y - b.y : side === 'middle' ? to.y + to.height / 2 - b.y - b.height / 2 : side === 'bottom' ? to.y + to.height - b.y - b.height : 0;
			return [el, each([el], translation(dx, dy)).get(el)!] as const;
		});
		commit(() => changes.forEach(([el, m]) => change(el, m)));
	}
	/** The same room between them; the outer two stay. */
	function distribute(axis: 'x' | 'y') {
		const size = axis === 'x' ? 'width' : 'height';
		const list = inOrder(selection)
			.map((el) => ({ el, box: pageBox(el)! }))
			.filter((i) => i.box)
			.sort((a, b) => a.box[axis] + a.box[size] / 2 - b.box[axis] - b.box[size] / 2);
		if (list.length < 3) return;
		const [first, last] = [list[0]!.box, list.at(-1)!.box];
		const room = (last[axis] + last[size] - first[axis] - list.reduce((n, i) => n + i.box[size], 0)) / (list.length - 1);
		let at = first[axis];
		const changes = list.map(({ el, box }) => {
			const by = at - box[axis];
			at += box[size] + room;
			return [el, each([el], translation(axis === 'x' ? by : 0, axis === 'y' ? by : 0)).get(el)!] as const;
		});
		commit(() => changes.forEach(([el, m]) => change(el, m)));
	}

	/** The filled shapes in an object; undefined when some of it has no outline (text, pictures). */
	function shapesIn(el: Element): Element[] | undefined {
		if (!isGroup(el)) return outline(el) === undefined ? undefined : [el];
		const parts = objectsIn(el).map(shapesIn);
		return parts.includes(undefined) ? undefined : parts.flatMap((p) => p!);
	}
	const combinable = $derived((void revision, selection.length > 1 && selection.every((el) => shapesIn(el)?.length)));
	const NAMES: Record<Combination, string> = { union: 'Unite', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' };
	/** Makes one shape of several, which looks like the lowest of them. */
	function combineAll(how: Combination) {
		if (!combinable) return;
		const list = inOrder(selection);
		const lowest = list[0]!;
		const like = shapesIn(lowest)![0]!;
		const home = matrixOf(like);
		const back = invert(home);
		if (!back) return;
		try {
			const parts = list.map((el) => shapesIn(el)!.map((s) => ({ path: transformPath(parsePath(outline(s)!), multiply(back, matrixOf(s))), evenOdd: !!drawn.get(s) && getComputedStyle(drawn.get(s)!).fillRule === 'evenodd' })));
			const path = combine(parts, how);
			if (!path.length) return void app.notifications.info(`${NAMES[how]} leaves nothing`, 'The shapes stay as they are.');
			const place = multiply(invert(parentMatrix(lowest)) ?? IDENTITY, home);
			commit(() => {
				if (like !== lowest) {
					for (let g = like.parentElement!; ; g = g.parentElement!) {
						handDown(g, like);
						if (g === lowest) break;
					}
					lowest.replaceWith(like);
					setTransform(like, place);
				}
				for (const el of list.slice(1)) removeElement(el);
				return [setNodes(like, toNodes(path))];
			});
		} catch (e) {
			app.notifications.warn('These shapes cannot be combined', nativeErrorMessage(e));
		}
	}
	function resizeTo(side: 'x' | 'y' | 'width' | 'height', value: number) {
		if (!bounds || !Number.isFinite(value)) return;
		if (side === 'x') return nudge(value - bounds.x, 0);
		if (side === 'y') return nudge(0, value - bounds.y);
		if (value <= 0 || !bounds[side]) return;
		const k = value / bounds[side];
		changeAll(inOrder(selection), scaling(side === 'width' ? k : 1, side === 'height' ? k : 1, bounds));
	}

	function copyOut(event: ClipboardEvent, cut: boolean) {
		if (inField(event) || !selection.length || !source) return;
		event.preventDefault();
		const xml = new XMLSerializer();
		const { width: w, height: h, x, y } = page;
		const defs = [...source.root.children].filter((c) => (c.localName === 'defs' || c.localName === 'style') && inOrder(selection).some((el) => /url\(|href|class=/.test(el.outerHTML)));
		event.clipboardData?.setData('text/plain', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}">\n${[...defs, ...inOrder(selection)].map((el) => xml.serializeToString(el)).join('\n')}\n</svg>\n`);
		if (cut && !locked) removeAll();
	}
	function pasteIn(event: ClipboardEvent) {
		const text = event.clipboardData?.getData('text/plain') ?? '';
		if (inField(event) || locked || !/<(svg|path|rect|circle|ellipse|line|poly|g|text|image)[\s>]/.test(text) || !source) return;
		event.preventDefault();
		try {
			const parts = pasted(text, source.document);
			commit((s) => {
				const have = new Set([...s.root.querySelectorAll('[id]')].map((el) => el.id));
				const out: Element[] = [];
				for (const part of parts) {
					if (!isObject(part)) {
						// What it refers to is often here already, when it was copied from this drawing.
						for (const inner of [...part.querySelectorAll('[id]')]) if (have.has(inner.id)) inner.remove();
						if (part.children.length) insert(s.root, part, s.root.firstChild);
						continue;
					}
					const copy = duplicate(part);
					insert(scope ?? s.root, copy);
					out.push(copy);
				}
				return out;
			});
		} catch (e) {
			app.notifications.warn('This drawing cannot be pasted', nativeErrorMessage(e));
		}
	}

	function key(event: KeyboardEvent) {
		if (inField(event)) return;
		if (undoKey(editor, event)) return;
		const mod = event.ctrlKey || event.metaKey;
		const k = event.key.toLowerCase();
		const done = () => {
			event.preventDefault();
			event.stopPropagation();
		};
		if (k === ' ') return done(), void (space = true);
		if (mod) {
			if (k === 'a') done(), (selection = objectsIn(scope ?? source!.root));
			else if (locked) return;
			else if (k === 'd') done(), duplicateAll();
			else if (k === 'g') done(), event.shiftKey ? ungroupAll() : groupAll();
			else if (k === ']') done(), arrange(event.shiftKey ? 'front' : 'forward');
			else if (k === '[') done(), arrange(event.shiftKey ? 'back' : 'backward');
			return;
		}
		if (event.altKey) return;
		if (k === 'escape') {
			done();
			if (busy) cancel?.();
			else if (pen) finishPen();
			else if (tool !== 'select') tool = 'select';
			else if (selection.length) selection = [];
			else if (scope && scope !== source?.root) {
				selection = [scope];
				scope = scope.parentElement ?? source?.root;
			}
		} else if (k === 'enter' && pen) done(), finishPen();
		else if ((k === 'delete' || k === 'backspace') && !locked) {
			done();
			if (tool === 'points' && chosen) dropNode();
			else if (selection.length) removeAll();
		} else if (k.startsWith('arrow') && selection.length && !locked) {
			done();
			const by = event.shiftKey ? 10 : 1;
			nudge(k === 'arrowleft' ? -by : k === 'arrowright' ? by : 0, k === 'arrowup' ? -by : k === 'arrowdown' ? by : 0);
		} else {
			const found = TOOLS.find((t) => t.key.toLowerCase() === k);
			if (found) done(), pickTool(found.id);
		}
	}
	function pickTool(next: Tool) {
		if (pen) finishPen();
		tool = next;
	}

	function wheel(event: WheelEvent) {
		event.preventDefault();
		const unit = event.deltaMode === 1 ? 30 : 1;
		const box = stage!.getBoundingClientRect();
		if (event.ctrlKey || event.metaKey) zoomAt(event.clientX - box.left, event.clientY - box.top, camera.zoom * Math.exp(-event.deltaY * unit * 0.0025));
		else if (event.shiftKey && !event.deltaX) camera = { ...camera, x: camera.x - event.deltaY * unit };
		else camera = { ...camera, x: camera.x - event.deltaX * unit, y: camera.y - event.deltaY * unit };
	}
	onMount(() => {
		const up = (e: KeyboardEvent) => e.key === ' ' && (space = false);
		window.addEventListener('keyup', up);
		return () => window.removeEventListener('keyup', up);
	});

	// ---- how it looks --------------------------------------------------------------------

	const canvas = document.createElement('canvas').getContext('2d');
	/** A colour as the colour field wants it; undefined for none, a gradient or a pattern. */
	function hex(value: string): string | undefined {
		if (!canvas || !value || value === 'none' || value.startsWith('url')) return undefined;
		canvas.fillStyle = '#000';
		canvas.fillStyle = value;
		const text = String(canvas.fillStyle);
		if (text.startsWith('#')) return text.slice(0, 7);
		const n = text.match(/[\d.]+/g)?.map(Number) ?? [];
		return `#${n.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
	}
	const styles = $derived.by(() => {
		void painted;
		void revision;
		let el = selection[0];
		// A group is shown as its first part looks.
		while (el && isGroup(el) && objectsIn(el)[0]) el = objectsIn(el)[0];
		const s = el && drawn.get(el) && getComputedStyle(drawn.get(el)!);
		if (!s) return undefined;
		return { fill: s.fill, stroke: s.stroke, width: parseFloat(s.strokeWidth) || 0, dash: s.strokeDasharray, opacity: parseFloat(getComputedStyle(drawn.get(selection[0]!) ?? drawn.get(el!)!).opacity), size: parseFloat(s.fontSize), family: s.fontFamily, weight: Number(s.fontWeight) || 400, italic: s.fontStyle === 'italic', anchor: s.textAnchor };
	});
	const words = $derived(selection.some((el) => el.localName === 'text'));
	const setAll = (name: Look, value: string | undefined) => commit(() => selection.forEach((el) => setLook(el, name, value)));
	function paint(which: 'fill' | 'stroke', value: string) {
		look[which] = value;
		if (!selection.length) return;
		commit((s) => {
			const before = painting(selection).map((el) => paintOf(el, which));
			for (const el of selection) {
				setLook(el, which, value);
				if (which === 'stroke' && value !== 'none' && !styles?.width) setLook(el, 'stroke-width', String(look.width));
			}
			for (const b of new Set(before)) if (target(b)) dropUnused(s.document, b);
		});
	}
	// ---- gradients ---------------------------------------------------------------------------

	const stopLook = (stop: Element) => {
		const s = drawn.get(stop) && getComputedStyle(drawn.get(stop)!);
		return { color: hex(s?.stopColor || stop.getAttribute('stop-color') || '#000000') ?? '#000000', opacity: Number(s?.stopOpacity || stop.getAttribute('stop-opacity') || 1) };
	};
	const gradientOf = (which: Paint): Gradient | undefined => {
		const el = source && gradientAt(source.document, styles?.[which]);
		return el && readGradient(el, page, stopLook);
	};
	const gradients = $derived((void revision, void painted, { fill: gradientOf('fill'), stroke: gradientOf('stroke') }));
	const kindOf = (which: Paint) => {
		const value = selection.length ? (styles?.[which] ?? 'none') : look[which];
		return value === 'none' ? 'none' : gradients[which]?.kind ?? (value.startsWith('url') ? 'other' : 'color');
	};
	/** The shapes that are painted: each has a gradient of its own. */
	const painting = (els: readonly Element[]): Element[] => els.flatMap((el) => (isGroup(el) ? painting(objectsIn(el)) : [el]));
	const paintOf = (el: Element, which: Paint) => (drawn.get(el) ? getComputedStyle(drawn.get(el)!)[which] : undefined);
	const paintGradient = (which: Paint, g: Gradient) =>
		commit(() => {
			for (const el of painting(selection)) {
				setGradient(el, which, paintOf(el, which), g);
				if (which === 'stroke' && !styles?.width) setLook(el, 'stroke-width', String(look.width));
			}
		});
	function setKind(which: Paint, kind: string) {
		const now = gradients[which];
		if (kind === 'none') return paint(which, 'none');
		if (kind === 'color') return paint(which, now?.stops[0]?.color ?? hex(styles?.[which] ?? '') ?? '#4c8dff');
		if (kind !== 'linear' && kind !== 'radial') return;
		const color = hex(styles?.[which] ?? '') ?? '#4c8dff';
		const stops = now?.stops.length ? now.stops : [{ at: 0, color, opacity: 1 }, { at: 1, color: color === '#ffffff' ? '#4c8dff' : '#ffffff', opacity: 1 }];
		paintGradient(which, { kind, inBox: true, transform: IDENTITY, stops, ...(kind === 'linear' ? { from: { x: 0, y: 0.25 }, to: { x: 1, y: 0.25 } } : { from: { x: 0.5, y: 0.5 }, to: { x: 0.85, y: 0.15 } }) });
	}

	/** The ends of the gradient of a single shape, to drag in the drawing. */
	let pulling = $state.raw<Gradient>();
	const ends = $derived.by(() => {
		void painted;
		const el = selection[0];
		if (selection.length !== 1 || !el || isGroup(el) || tool !== 'select' || locked) return undefined;
		const which: Paint | undefined = gradients.fill ? 'fill' : gradients.stroke ? 'stroke' : undefined;
		const box = which && boxOf(el);
		if (!box || (gradients[which!]!.inBox && (!box.width || !box.height))) return undefined;
		const g = pulling ?? gradients[which!]!;
		const m = multiply(matrixOf(el), placement(g, box));
		return { el, which: which!, g, m, from: toScreen(applyTo(m, g.from)), to: toScreen(applyTo(m, g.to)) };
	});
	function endDown(event: PointerEvent, end: 'from' | 'to') {
		if (event.button !== 0 || !ends) return;
		event.stopPropagation();
		event.preventDefault();
		const { el, which, g, m } = ends;
		const back = invert(m);
		const on = drawn.get(gradientAt(source!.document, paintOf(el, which))!);
		if (!back) return;
		const show = (now: Gradient) => {
			const set = (names: Record<string, number>) => Object.entries(names).forEach(([n, v]) => on?.setAttribute(n, String(v)));
			if (now.kind === 'linear') set({ x1: now.from.x, y1: now.from.y, x2: now.to.x, y2: now.to.y });
			else set({ cx: now.from.x, cy: now.from.y, fx: (now.focus ?? now.from).x, fy: (now.focus ?? now.from).y, r: Math.hypot(now.to.x - now.from.x, now.to.y - now.from.y) });
		};
		follow(
			event,
			(e) => {
				const p = applyTo(back, toPage(e.clientX, e.clientY));
				// Moving the middle of a round one takes its edge along.
				const edge = g.kind === 'radial' && end === 'from' ? { to: { x: g.to.x + p.x - g.from.x, y: g.to.y + p.y - g.from.y }, ...(g.focus && { focus: { x: g.focus.x + p.x - g.from.x, y: g.focus.y + p.y - g.from.y } }) } : {};
				pulling = { ...g, ...edge, [end]: p };
				show(pulling);
			},
			(cancelled) => {
				const next = pulling;
				pulling = undefined;
				if (next && !cancelled) paintGradient(which, next);
				else show(g);
			}
		);
	}

	const dash = $derived(!styles || styles.dash === 'none' ? 'solid' : styles.dash.split(/[\s,]+/).map(parseFloat)[0]! <= (styles.width || 1) * 1.5 ? 'dotted' : 'dashed');
	const setDash = (kind: string) => {
		const w = styles?.width || 1;
		setAll('stroke-dasharray', kind === 'solid' ? undefined : kind === 'dotted' ? `${short(w)} ${short(w * 2)}` : `${short(w * 4)} ${short(w * 2.5)}`);
	};

	// ---- objects ---------------------------------------------------------------------------

	let unfolded = $state.raw<ReadonlySet<Element>>(new Set());
	const rows = $derived.by(() => {
		void revision;
		const out: { el: Element; depth: number; group: boolean; open: boolean; hidden: boolean }[] = [];
		const walk = (parent: Element, depth: number) => {
			for (const el of objectsIn(parent).reverse()) {
				if (out.length >= 1500) return;
				const inside = isGroup(el) && !!objectsIn(el).length;
				const isOpen = inside && (unfolded.has(el) || (!!scope && el.contains(scope)));
				out.push({ el, depth, group: inside, open: isOpen, hidden: el.getAttribute('display') === 'none' || (el as SVGElement).style?.display === 'none' });
				if (isOpen) walk(el, depth + 1);
			}
		};
		if (source) walk(source.root, 0);
		return out;
	});
	function unfold(el: Element) {
		const next = new Set(unfolded);
		if (!next.delete(el)) next.add(el);
		unfolded = next;
	}
	function pickRow(event: MouseEvent, el: Element) {
		scope = el.parentElement ?? source?.root;
		selection = event.ctrlKey || event.metaKey || event.shiftKey ? (selection.includes(el) ? selection.filter((s) => s !== el) : [...selection.filter((s) => s.parentElement === el.parentElement), el]) : [el];
	}
	let naming = $state.raw<Element>();

	let panelChoice = $state<boolean>();
	/** With the panel: what is left beside it would change with it. */
	let room = $state(0);
	const panel = $derived(panelChoice ?? room > 600);

	async function savePng() {
		if (!source) return;
		const safe = safeDrawing(source);
		if (!safe) return;
		const scale = Math.min(4, Math.max(1, 2000 / Math.max(page.width, page.height)));
		safe.svg.setAttribute('width', String(page.width));
		safe.svg.setAttribute('height', String(page.height));
		safe.svg.setAttribute('viewBox', `${page.x} ${page.y} ${page.width} ${page.height}`);
		try {
			const blob = await svgToPng(new XMLSerializer().serializeToString(safe.svg), page.width, page.height, scale);
			const path = await saveFile('Save as PNG', `${stem(editor.document.resource ?? editor.document.title)}.png`, { name: 'PNG image', extensions: ['png'] }, blob);
			if (path) app.notifications.success('Saved the picture', path);
		} catch (e) {
			app.reportError(e, 'Could not save the picture');
		}
	}
</script>

{#snippet num(label: string, value: number | undefined, onchange: (n: number) => void, step = 1)}
	<label class="num"><span>{label}</span><input type="number" {step} value={value === undefined ? '' : Number(short(value, 2))} disabled={locked || value === undefined} onchange={(e) => e.currentTarget.value !== '' && onchange(e.currentTarget.valueAsNumber)} /></label>
{/snippet}

{#snippet colour(which: 'fill' | 'stroke', label: string)}
	{@const value = selection.length ? (styles?.[which] ?? 'none') : look[which]}
	<div class="row">
		<span class="name">{label}</span>
		<label class="swatch" class:none={value === 'none'} class:special={value.startsWith('url') && !gradients[which]} style:--c={gradients[which] && selection.length ? css(gradients[which]!.stops) : hex(value)} title={value.startsWith('url') ? 'A gradient or pattern' : value}>
			<input type="color" list="cc-palette" value={hex(value) ?? '#4c8dff'} disabled={locked} onchange={(e) => paint(which, e.currentTarget.value)} aria-label={label} />
		</label>
		<span class="grow value">{value === 'none' ? 'None' : value.startsWith('url') ? '' : hex(value)}</span>
		{#if selection.length}
			<Select small label={`${label} kind`} value={kindOf(which)} placeholder="Pattern" disabled={locked} options={[{ value: 'none', label: 'None' }, { value: 'color', label: 'Colour' }, { value: 'linear', label: 'Gradient' }, { value: 'radial', label: 'Round Gradient' }]} onchange={(k) => setKind(which, k)} />
		{:else}
			<Button size="sm" variant="ghost" disabled={locked || value === 'none'} onclick={() => paint(which, 'none')}>None</Button>
		{/if}
	</div>
	{#if selection.length && gradients[which]}
		{@const g = gradients[which]!}
		<GradientBar stops={g.stops} disabled={locked} onchange={(stops) => paintGradient(which, { ...g, stops })} />
	{/if}
{/snippet}

<SplitEditor {editor} id="vector" label="Drawing Toolbar" viewIcon={PenTool} viewLabel="Drawing" edits>
	{#snippet tools()}
		<Hideable id="vector.zoom" label="Zoom">
			<span class="tools">
				<IconButton icon={Maximize} size={15} label="Show the Whole Page" onclick={fit} />
				<button type="button" class="zoom" title="Show at 100%" onclick={() => zoomAt(width / 2, height / 2, 1)}>{Math.round(camera.zoom * 100)}%</button>
			</span>
		</Hideable>
		{#if selection.length && !locked}
			<Hideable id="vector.selection" label="Selection">
				<span class="tools">
					<IconButton icon={Copy} size={15} label="Duplicate" shortcut="Ctrl+D" onclick={duplicateAll} />
					{#if selection.length > 1}<IconButton icon={Group} size={15} label="Group" shortcut="Ctrl+G" onclick={groupAll} />{/if}
					{#if selection.some(isGroup)}<IconButton icon={Ungroup} size={15} label="Ungroup" shortcut="Ctrl+Shift+G" onclick={ungroupAll} />{/if}
					<IconButton icon={FlipH} size={15} label="Flip Left to Right" onclick={() => flip(-1, 1)} />
					<IconButton icon={FlipV} size={15} label="Flip Upside Down" onclick={() => flip(1, -1)} />
					<IconButton icon={Trash} size={15} label="Delete" shortcut="Delete" onclick={removeAll} />
				</span>
			</Hideable>
		{/if}
		<span class="fill"></span>
		<Hideable id="vector.png" label="Save as PNG">
			<IconButton icon={ImageDown} size={15} label="Save as PNG…" onclick={savePng} />
		</Hideable>
		<IconButton icon={PanelRight} size={15} label="Objects and Properties" active={panel} onclick={() => (panelChoice = !panel)} />
	{/snippet}
	{#snippet view()}
		<div class="vector" class:narrow={room > 0 && room < 460} bind:clientWidth={room}>
			{#if !locked}
				<div class="strip" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
					{#each TOOLS as t (t.id)}
						{@const Icon = t.icon}
						<button type="button" class:active={tool === t.id} aria-pressed={tool === t.id} aria-label={t.label} title={`${t.label} (${t.key})`} onclick={() => pickTool(t.id)}><Icon size={17} aria-hidden="true" /></button>
					{/each}
				</div>
			{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
			<div
				class="stage"
				class:pan={tool === 'pan' || space}
				class:cross={!['select', 'points', 'pan'].includes(tool) && !space}
				role="application"
				aria-label="Drawing"
				tabindex="0"
				bind:this={stage}
				bind:clientWidth={width}
				bind:clientHeight={height}
				onpointerdown={down}
				onpointermove={(e) => {
					if (pen) penAt = toPage(e.clientX, e.clientY);
					if (!busy) hovered = tool === 'select' ? hit(e, e.altKey) : tool === 'points' ? hit(e, true) : undefined;
				}}
				onpointerleave={() => (hovered = undefined)}
				ondblclick={open}
				onwheel={wheel}
				onkeydown={key}
				oncopy={(e) => copyOut(e, false)}
				oncut={(e) => copyOut(e, true)}
				onpaste={pasteIn}
			>
				<div class="page" style:left="{camera.x}px" style:top="{camera.y}px" style:width="{page.width * camera.zoom}px" style:height="{page.height * camera.zoom}px"></div>
				<div class="holder" bind:this={holder}></div>
				<svg class="over" {width} {height} aria-hidden="true">
					{#if hovered && !selection.includes(hovered)}
						{@const b = (void painted, boxOf(hovered))}
						{#if b}<polygon class="hover" points={corners(b).map((p) => toScreen(applyTo(matrixOf(hovered!), p))).map((p) => `${p.x},${p.y}`).join(' ')} />{/if}
					{/if}
					{#if draft}<path class="draft" d={draft} transform={`translate(${camera.x - page.x * camera.zoom} ${camera.y - page.y * camera.zoom}) scale(${camera.zoom})`} />{/if}
					{#if penPath}
						<path class="draft" d={penPath} />
						{#each pen!.nodes as n, i (i)}{@const p = toScreen(n)}<circle class="node" cx={p.x} cy={p.y} r="4" />{/each}
					{/if}
					{#each guides as g, i (i)}{@const [a, b] = [toScreen(g.a), toScreen(g.b)]}<line class="guide" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />{/each}
					{#if marquee}{@const p = toScreen(marquee)}<rect class="marquee" x={p.x} y={p.y} width={marquee.width * camera.zoom} height={marquee.height * camera.zoom} />{/if}
					{#if shape}
						<path class="outline" d={screenPath(paths, shapeMatrix)} />
						{#each paths as s, i (i)}
							{#each s.nodes as n, j (j)}
								{@const p = map(n, shapeMatrix)!}
								{@const isChosen = chosen?.path === i && chosen.node === j}
								{#if isChosen}
									{#each ['before', 'after'] as const as part (part)}
										{@const h = map(n[part], shapeMatrix)}
										{#if h}
											<line class="stem" x1={p.x} y1={p.y} x2={h.x} y2={h.y} />
											<!-- svelte-ignore a11y_no_static_element_interactions -->
											<circle class="grip" cx={h.x} cy={h.y} r="5" onpointerdown={(e) => nodeDown(e, i, j, part)} />
										{/if}
									{/each}
								{/if}
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<rect class="node" class:chosen={isChosen} x={p.x - 4.5} y={p.y - 4.5} width="9" height="9" onpointerdown={(e) => nodeDown(e, i, j, 'point')} />
							{/each}
						{/each}
					{:else if frame && frameCorners && tool === 'select' && !editing}
						<polygon class="frame" points={frameCorners.map((p) => `${p.x},${p.y}`).join(' ')} />
						{#if !locked}
							{@const top = { x: (frameCorners[0]!.x + frameCorners[1]!.x) / 2, y: (frameCorners[0]!.y + frameCorners[1]!.y) / 2 }}
							{@const bottom = { x: (frameCorners[2]!.x + frameCorners[3]!.x) / 2, y: (frameCorners[2]!.y + frameCorners[3]!.y) / 2 }}
							{@const l = Math.hypot(top.x - bottom.x, top.y - bottom.y) || 1}
							{@const knob = l > 1 ? { x: top.x + ((top.x - bottom.x) / l) * 24, y: top.y + ((top.y - bottom.y) / l) * 24 } : { x: top.x, y: top.y - 24 }}
							<line class="stem" x1={top.x} y1={top.y} x2={knob.x} y2={knob.y} />
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<circle class="turn" cx={knob.x} cy={knob.y} r="6" onpointerdown={turnDown} />
							{#each HANDLES as h (h)}
								{@const p = toScreen(applyTo(frame.m, handlePoint(frame.box, h)))}
								{#if (h.length === 2 && (frame.box.width || frame.box.height)) || (/[ew]/.test(h) ? frame.box.width * camera.zoom > 4 && l > 30 : frame.box.height * camera.zoom > 4 && Math.hypot(frameCorners[0]!.x - frameCorners[1]!.x, frameCorners[0]!.y - frameCorners[1]!.y) > 30)}
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<rect class="handle" x={p.x - 4.5} y={p.y - 4.5} width="9" height="9" style:cursor={{ n: 'ns', s: 'ns', e: 'ew', w: 'ew', nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw' }[h] + '-resize'} onpointerdown={(e) => sizeDown(e, h)} />
								{/if}
							{/each}
							{#if ends}
								<line class="stem ends" x1={ends.from.x} y1={ends.from.y} x2={ends.to.x} y2={ends.to.y} />
								{#each ['from', 'to'] as const as end (end)}
									{@const stop = ends.g.stops.at(end === 'from' ? 0 : -1)}
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<circle class="end" cx={ends[end].x} cy={ends[end].y} r="7" fill={stop?.color ?? '#000'} onpointerdown={(e) => endDown(e, end)}><title>{end === 'from' ? (ends.g.kind === 'radial' ? 'Middle of the gradient' : 'Start of the gradient') : ends.g.kind === 'radial' ? 'Edge of the gradient' : 'End of the gradient'}</title></circle>
								{/each}
							{/if}
							{#if turned !== undefined}<text class="angle" x={knob.x + 12} y={knob.y}>{turned}°</text>{/if}
						{/if}
					{/if}
				</svg>
				{#if editing}
					<textarea class="words" bind:this={field} bind:value={typed} style:left="{editing.at.x}px" style:top="{editing.at.y}px" style:font-size="{editing.size}px" rows={typed.split('\n').length} spellcheck="false" aria-label="Text" onpointerdown={(e) => e.stopPropagation()} onblur={() => finishText()} onkeydown={(e) => {
						e.stopPropagation();
						if (e.key === 'Escape') finishText(false);
						else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) finishText();
					}}></textarea>
				{/if}
				{#if error}<div class="problem"><EmptyState title="The drawing cannot be shown">{error}</EmptyState></div>{/if}
				{#if tool === 'points' && !error}
					<div class="hint">
						{#if chosen && shape}
							<Button size="sm" onclick={curve}>Curve</Button><Button size="sm" onclick={corner}>Corner</Button><Button size="sm" onclick={addNode}>Add Point</Button><Button size="sm" onclick={dropNode}>Remove</Button><Button size="sm" onclick={toggleClosed}>{paths[chosen.path]?.closed ? 'Open Path' : 'Close Path'}</Button>
						{:else}{shape ? 'Drag a point, or click one for its handles' : 'Click a shape to change its points'}{/if}
					</div>
				{:else if pen}<div class="hint">Enter finishes the line, clicking the first point closes it</div>{/if}
			</div>
			{#if panel}
				<aside class="panel">
					{#if selection.length && bounds}
						<div class="grid">
							{@render num('X', bounds.x, (n) => resizeTo('x', n))}
							{@render num('Y', bounds.y, (n) => resizeTo('y', n))}
							{@render num('W', bounds.width, (n) => resizeTo('width', n))}
							{@render num('H', bounds.height, (n) => resizeTo('height', n))}
						</div>
					{:else}
						<h3>Page</h3>
						<div class="grid">
							{@render num('W', page.width, (n) => n > 0 && commit((s) => setPage(s.root, { ...page, width: n })))}
							{@render num('H', page.height, (n) => n > 0 && commit((s) => setPage(s.root, { ...page, height: n })))}
						</div>
						<h3>New shapes</h3>
					{/if}
					{@render colour('fill', 'Fill')}
					{@render colour('stroke', 'Line')}
					<div class="grid">
						{@render num('Width', selection.length ? styles?.width : look.width, (n) => { look.width = n; if (selection.length) setAll('stroke-width', short(Math.max(0, n))); }, 0.5)}
						{#if selection.length}
							{@render num('Opacity', styles && styles.opacity * 100, (n) => setAll('opacity', n >= 100 ? undefined : short(Math.max(0, n / 100))), 5)}
							<Select small grow label="Line style" value={dash} disabled={locked} options={[{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }]} onchange={setDash} />
						{/if}
					</div>
					{#if words && styles}
						<h3>Text</h3>
						<div class="grid">
							{@render num('Size', styles.size, (n) => n > 0 && setAll('font-size', short(n)))}
							<Select small grow label="Font" value={styles.family.split(',')[0]!.replace(/["']/g, '')} placeholder={styles.family.split(',')[0]!.replace(/["']/g, '')} disabled={locked} options={['sans-serif', 'serif', 'monospace', 'Arial', 'Georgia', 'Verdana', 'Times New Roman', 'Courier New'].map((f) => ({ value: f, label: f, font: f }))} onchange={(f) => setAll('font-family', f)} />
						</div>
						<div class="row">
							<Button size="sm" variant={styles.weight >= 600 ? 'primary' : 'secondary'} disabled={locked} onclick={() => setAll('font-weight', styles!.weight >= 600 ? undefined : 'bold')}>Bold</Button>
							<Button size="sm" variant={styles.italic ? 'primary' : 'secondary'} disabled={locked} onclick={() => setAll('font-style', styles!.italic ? undefined : 'italic')}>Italic</Button>
							<Select small label="Alignment" value={styles.anchor} disabled={locked} options={[{ value: 'start', label: 'Left' }, { value: 'middle', label: 'Centre' }, { value: 'end', label: 'Right' }]} onchange={(a) => setAll('text-anchor', a)} />
						</div>
					{/if}
					{#if selection.length && !locked}
						<div class="row wrap" title={selection.length > 1 ? 'Align with each other' : 'Align with the page'}>
							<IconButton icon={AlignStartV} size={15} label="Align Left" onclick={() => align('left')} />
							<IconButton icon={AlignCenterV} size={15} label="Centre Horizontally" onclick={() => align('center')} />
							<IconButton icon={AlignEndV} size={15} label="Align Right" onclick={() => align('right')} />
							<IconButton icon={AlignStartH} size={15} label="Align Top" onclick={() => align('top')} />
							<IconButton icon={AlignCenterH} size={15} label="Centre Vertically" onclick={() => align('middle')} />
							<IconButton icon={AlignEndH} size={15} label="Align Bottom" onclick={() => align('bottom')} />
						</div>
						{#if combinable}
							<div class="row wrap">
								<IconButton icon={Unite} size={15} label="Unite: One Shape of All" onclick={() => combineAll('union')} />
								<IconButton icon={Subtract} size={15} label="Subtract the Upper from the Lowest" onclick={() => combineAll('subtract')} />
								<IconButton icon={Intersect} size={15} label="Intersect: Only Where All Overlap" onclick={() => combineAll('intersect')} />
								<IconButton icon={Exclude} size={15} label="Exclude: Only Where They Do Not Overlap" onclick={() => combineAll('exclude')} />
							</div>
						{/if}
						<div class="row wrap">
							<Button size="sm" onclick={() => arrange('front')}>To Front</Button><Button size="sm" onclick={() => arrange('back')}>To Back</Button>
							{#if selection.length > 2}
								<IconButton icon={SpreadH} size={15} label="Same Room Between, Left to Right" onclick={() => distribute('x')} />
								<IconButton icon={SpreadV} size={15} label="Same Room Between, Top to Bottom" onclick={() => distribute('y')} />
							{/if}
						</div>
					{/if}
					<h3>Objects</h3>
					<div class="objects" role="listbox" aria-label="Objects" aria-multiselectable="true">
						{#each rows as r (r.el)}
							<div class="object" class:selected={selection.includes(r.el)} class:hidden={r.hidden} style:padding-left="{4 + r.depth * 12}px" role="option" aria-selected={selection.includes(r.el)} tabindex="-1" onclick={(e) => pickRow(e, r.el)} ondblclick={() => !locked && (naming = r.el)} onkeydown={(e) => e.key === 'Enter' && (selection = [r.el])}>
								{#if r.group}<button type="button" aria-label={r.open ? 'Fold' : 'Unfold'} onclick={(e) => (e.stopPropagation(), unfold(r.el))}>{#if r.open}<ChevronDown size={12} />{:else}<ChevronRight size={12} />{/if}</button>{:else}<span class="gap"></span>{/if}
								{#if naming === r.el}
									<!-- svelte-ignore a11y_autofocus -->
									<input {@attach (el) => (el.focus(), el.select())} value={nameOf(r.el)} aria-label="Name" onclick={(e) => e.stopPropagation()} onblur={(e) => { const name = e.currentTarget.value.trim(); naming = undefined; if (name && name !== nameOf(r.el)) commit(() => rename(r.el, name)); }} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') naming = undefined; }} />
								{:else}<span class="title">{nameOf(r.el)}</span>{/if}
								<button type="button" class="eye" disabled={locked} aria-label={r.hidden ? 'Show' : 'Hide'} onclick={(e) => (e.stopPropagation(), commit(() => setLook(r.el, 'display', r.hidden ? undefined : 'none')))}>{#if r.hidden}<EyeOff size={12} />{:else}<Eye size={12} />{/if}</button>
							</div>
						{:else}<p class="empty">Nothing drawn yet. Pick a tool on the left.</p>{/each}
					</div>
				</aside>
			{/if}
		</div>
	{/snippet}
</SplitEditor>

<style>
	.tools {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.fill {
		flex: 1 !important;
	}
	.zoom {
		min-width: 44px;
		padding: 2px 4px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: inherit;
		font: inherit;
		font-variant-numeric: tabular-nums;
	}
	.zoom:hover {
		background: var(--cc-bg-hover);
	}
	.vector {
		display: flex;
		position: relative;
		height: 100%;
		min-height: 0;
	}
	.strip {
		display: flex;
		flex: none;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		width: 40px;
		padding: 6px 0;
		overflow-y: auto;
		border-right: var(--cc-border-width) solid var(--cc-border);
	}
	.strip button {
		display: grid;
		flex: none;
		place-items: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.strip button:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.strip button.active {
		background: color-mix(in srgb, var(--cc-accent) 22%, transparent);
		color: var(--cc-accent);
	}
	.stage {
		position: relative;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		outline: none;
		background: color-mix(in srgb, var(--cc-bg-editor) 82%, var(--cc-fg) 18%);
		touch-action: none;
		user-select: none;
	}
	.stage.pan {
		cursor: grab;
	}
	.stage.cross {
		cursor: crosshair;
	}
	.page {
		position: absolute;
		background: repeating-conic-gradient(#e9e9ec 0 25%, #fff 0 50%) 0 0 / 16px 16px;
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
	}
	.holder,
	.over {
		position: absolute;
		inset: 0;
	}
	.holder {
		color: #000;
		font: 16px sans-serif;
	}
	.over {
		overflow: visible;
		pointer-events: none;
	}
	.frame,
	.hover,
	.outline {
		fill: none;
		stroke: var(--cc-accent);
		stroke-width: 1.25;
	}
	.hover {
		opacity: 0.6;
	}
	.handle,
	.node,
	.turn,
	.grip {
		fill: #fff;
		stroke: var(--cc-accent);
		stroke-width: 1.5;
		pointer-events: auto;
	}
	.node.chosen,
	.grip {
		fill: var(--cc-accent);
	}
	.turn {
		cursor: grab;
	}
	.stem {
		stroke: var(--cc-accent);
	}
	.ends {
		stroke-dasharray: 4 3;
		pointer-events: none;
	}
	.end {
		stroke: #fff;
		stroke-width: 2;
		filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.8));
		pointer-events: auto;
		cursor: move;
	}
	.draft {
		fill: color-mix(in srgb, var(--cc-accent) 15%, transparent);
		stroke: var(--cc-accent);
		stroke-width: 1.5;
		vector-effect: non-scaling-stroke;
	}
	.marquee {
		fill: color-mix(in srgb, var(--cc-accent) 12%, transparent);
		stroke: var(--cc-accent);
	}
	.guide {
		stroke: #e0457b;
	}
	.angle {
		fill: var(--cc-accent);
		font-size: 12px;
	}
	.words {
		position: absolute;
		min-width: 140px;
		padding: 0 4px;
		border: 1px solid var(--cc-accent);
		border-radius: 3px;
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		line-height: 1.2;
		resize: none;
		user-select: text;
	}
	.hint {
		position: absolute;
		bottom: 10px;
		left: 50%;
		display: flex;
		gap: 4px;
		max-width: calc(100% - 20px);
		padding: 5px 10px;
		overflow-x: auto;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		transform: translateX(-50%);
		white-space: nowrap;
	}
	.problem {
		position: absolute;
		inset: 0;
		background: var(--cc-bg-editor);
	}
	.panel {
		display: flex;
		flex: none;
		flex-direction: column;
		gap: 8px;
		width: 220px;
		padding: 10px;
		overflow-y: auto;
		border-left: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-xs);
	}
	.narrow .panel {
		position: absolute;
		inset: 0 0 0 auto;
		z-index: 2;
		background: var(--cc-bg-panel, var(--cc-bg-elevated));
		box-shadow: var(--cc-shadow);
	}
	.panel h3 {
		margin: 4px 0 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
	}
	.grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}
	.num {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		color: var(--cc-fg-subtle);
	}
	.num input,
	.object input {
		flex: 1;
		width: 0;
		min-width: 0;
		height: 24px;
		padding: 0 5px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, var(--cc-bg-editor));
		color: var(--cc-fg);
		font: inherit;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.wrap {
		flex-wrap: wrap;
		gap: 2px;
	}
	.name {
		width: 28px;
		color: var(--cc-fg-subtle);
	}
	.grow {
		flex: 1;
	}
	.value {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.swatch {
		position: relative;
		width: 26px;
		height: 20px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 3px;
		background: var(--c, transparent);
	}
	.swatch.none {
		background: linear-gradient(to top right, transparent 46%, var(--cc-danger) 47% 53%, transparent 54%);
	}
	.swatch.special {
		background: linear-gradient(90deg, #4c8dff, #d9468f);
	}
	.swatch input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.objects {
		display: flex;
		flex-direction: column;
	}
	.object {
		display: flex;
		align-items: center;
		gap: 3px;
		height: 24px;
		flex: none;
		border-radius: var(--cc-radius-sm);
		cursor: default;
	}
	.object:hover {
		background: var(--cc-bg-hover);
	}
	.object.selected {
		background: color-mix(in srgb, var(--cc-accent) 25%, transparent);
	}
	.object.hidden .title {
		opacity: 0.5;
	}
	.object button {
		display: grid;
		flex: none;
		place-items: center;
		width: 18px;
		height: 20px;
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-fg-subtle);
	}
	.object .eye {
		visibility: hidden;
	}
	.object:hover .eye,
	.object.hidden .eye {
		visibility: visible;
	}
	.gap {
		width: 18px;
	}
	.title {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.empty {
		color: var(--cc-fg-subtle);
	}
</style>
