<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import Camera from '@lucide/svelte/icons/camera';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Clapperboard from '@lucide/svelte/icons/clapperboard';
	import FilePlus from '@lucide/svelte/icons/file-plus-2';
	import Link from '@lucide/svelte/icons/link';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import Redo from '@lucide/svelte/icons/redo-2';
	import StickyNote from '@lucide/svelte/icons/sticky-note';
	import Undo from '@lucide/svelte/icons/undo-2';
	import { onMount, tick, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { copyInto, draggingFiles, droppedItems, localPaths, type ExternalItem } from '#lib/app/external-files.ts';
	import { listFiles, readText, writeText } from '#lib/app/native-project.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename, dirname, join, stem } from '#lib/core/paths/paths.ts';
	import { saveFile } from '#lib/modules/blockbench/files.ts';
	import { PATHS_MIME } from '#lib/modules/video/media.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { boardOf, cardKind } from './board-model.svelte';
	import {
		align,
		arrowPath,
		boundsOf,
		changeCard,
		cloneCards,
		curveBetween,
		curveBounds,
		curveOf,
		facingSide,
		groupAround,
		intersects,
		middleOf,
		moveCards,
		newId,
		parseBoard,
		pathOf,
		readingOrder,
		remove,
		resizeRect,
		setColor,
		SIDES,
		sidePoint,
		snapMove,
		TEXT_SIZE,
		withGroupContents,
		writeBoard,
		type Alignment,
		type Card,
		type Guide,
		type Line,
		type Point,
		type Rect,
		type Side
	} from './canvas';
	import CardContent from './CardContent.svelte';
	import { COLORS, cssColor } from './colors';
	import { boardPicture } from './picture';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = untrack(() => boardOf(app, editor.document));
	const file = $derived(model.file);

	$effect(() => {
		void file.text;
		if (file.loaded) untrack(() => model.sync());
	});

	// ---- view ---------------------------------------------------------------------

	const MIN_ZOOM = 0.05;
	const MAX_ZOOM = 4;
	let stage = $state<HTMLDivElement>();
	let width = $state(0);
	let height = $state(0);
	let view = $state.raw({ x: 0, y: 0, zoom: 1 });
	const seen = $derived<Rect>({ x: -view.x / view.zoom, y: -view.y / view.zoom, width: width / view.zoom, height: height / view.zoom });

	const toBoard = (clientX: number, clientY: number): Point => {
		const box = stage!.getBoundingClientRect();
		return { x: (clientX - box.left - view.x) / view.zoom, y: (clientY - box.top - view.y) / view.zoom };
	};
	const middle = (): Point => ({ x: seen.x + seen.width / 2, y: seen.y + seen.height / 2 });

	function zoomAt(px: number, py: number, zoom: number) {
		const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
		view = { zoom: next, x: px - ((px - view.x) / view.zoom) * next, y: py - ((py - view.y) / view.zoom) * next };
	}
	const zoomBy = (factor: number) => zoomAt(width / 2, height / 2, view.zoom * factor);

	function fit(cards: readonly Rect[] = model.board.nodes) {
		const box = boundsOf(cards);
		if (!box || !width) return void (view = { x: width / 2, y: height / 2, zoom: 1 });
		const zoom = Math.max(MIN_ZOOM, Math.min(1, (width - 80) / box.width, (height - 80) / box.height));
		view = { zoom, x: width / 2 - (box.x + box.width / 2) * zoom, y: height / 2 - (box.y + box.height / 2) * zoom };
	}
	let fitted = false;
	$effect(() => {
		if (fitted || !width || !height || !file.loaded || model.board.nodes === undefined) return;
		void model.board;
		fitted = true;
		untrack(() => fit());
	});

	// A full board puts new cards beside the others, maybe out of sight.
	$effect(() => {
		const { added } = model;
		if (!added.length) return;
		untrack(() => {
			const box = boundsOf(model.board.nodes.filter((n) => added.includes(n.id)));
			if (!box || !width) return;
			if (box.x >= seen.x && box.y >= seen.y && box.x + box.width <= seen.x + seen.width && box.y + box.height <= seen.y + seen.height) return;
			const zoom = Math.max(MIN_ZOOM, Math.min(view.zoom, (width - 80) / box.width, (height - 80) / box.height));
			view = { zoom, x: width / 2 - (box.x + box.width / 2) * zoom, y: height / 2 - (box.y + box.height / 2) * zoom };
		});
	});

	function wheel(event: WheelEvent) {
		// A selected card scrolls its own text.
		const scroller = (event.target as HTMLElement).closest('.selected')?.querySelector<HTMLElement>('.markdown-preview, textarea');
		if (!event.ctrlKey && scroller && scroller.scrollHeight > scroller.clientHeight + 1) return;
		event.preventDefault();
		const unit = event.deltaMode === 1 ? 30 : 1;
		const box = stage!.getBoundingClientRect();
		if (event.ctrlKey || event.metaKey) zoomAt(event.clientX - box.left, event.clientY - box.top, view.zoom * Math.exp(-event.deltaY * unit * 0.0025));
		else if (event.shiftKey && !event.deltaX) view = { ...view, x: view.x - event.deltaY * unit };
		else view = { ...view, x: view.x - event.deltaX * unit, y: view.y - event.deltaY * unit };
	}

	// ---- what is being dragged --------------------------------------------------------

	let drag = $state.raw<{ ids: Set<string>; dx: number; dy: number; guides: Guide[] }>();
	let resizing = $state.raw<{ id: string; rect: Rect }>();
	let connecting = $state.raw<{ from: string; side: Side; to: Point; over?: string }>();
	let marquee = $state.raw<Rect>();
	let panning = $state(false);
	let space = $state(false);
	let editing = $state<{ id: string; text: string; fresh: boolean }>();
	let input = $state<HTMLTextAreaElement>();

	/** Cards where they are now, half way through a drag included. */
	const live = $derived.by(() => {
		if (!drag && !resizing) return model.board.nodes;
		return model.board.nodes.map((n) => (drag?.ids.has(n.id) ? { ...n, x: n.x + drag.dx, y: n.y + drag.dy } : resizing?.id === n.id ? { ...n, ...resizing.rect } : n));
	});
	const liveMap = $derived(new Map(live.map((n) => [n.id, n])));
	const nearby = $derived<Rect>({ x: seen.x - 200, y: seen.y - 200, width: seen.width + 400, height: seen.height + 400 });
	const shown = $derived(live.filter((n) => intersects(n, nearby) || editing?.id === n.id));
	const lines = $derived(
		model.board.edges.flatMap((line) => {
			const curve = curveOf(line, liveMap);
			return curve && intersects(curveBounds(curve), nearby) ? [{ line, curve }] : [];
		})
	);
	const near = $derived(view.zoom > 0.25);
	const pending = $derived.by(() => {
		if (!connecting) return undefined;
		const from = liveMap.get(connecting.from);
		if (!from) return undefined;
		const start = sidePoint(from, connecting.side);
		const over = connecting.over ? liveMap.get(connecting.over) : undefined;
		if (over) {
			const side = facingSide(over, connecting.to);
			return curveBetween(start, connecting.side, sidePoint(over, side), side);
		}
		const opposite: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
		return curveBetween(start, connecting.side, connecting.to, opposite[connecting.side]);
	});

	const cardAt = (p: Point, except?: string) => model.board.nodes.findLast((n) => n.type !== 'group' && n.id !== except && p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height);

	function select(id: string | undefined, add = false) {
		if (!id) model.selection = new Set();
		else if (add) {
			const next = new Set(model.selection);
			if (!next.delete(id)) next.add(id);
			model.selection = next;
		} else if (!model.selection.has(id)) model.selection = new Set([id]);
	}

	/** Follows a pointer until it is let go; `cancelled` when the system or a second finger took it. */
	function follow(event: PointerEvent, move: (e: PointerEvent) => void, end: (cancelled: boolean, e: PointerEvent) => void) {
		const onmove = (e: PointerEvent) => e.pointerId === event.pointerId && move(e);
		const stop = (cancelled: boolean, e: PointerEvent) => {
			window.removeEventListener('pointermove', onmove);
			window.removeEventListener('pointerup', onup);
			window.removeEventListener('pointercancel', oncancel);
			cancelGesture = undefined;
			end(cancelled, e);
		};
		const onup = (e: PointerEvent) => e.pointerId === event.pointerId && stop(false, e);
		const oncancel = (e: PointerEvent) => e.pointerId === event.pointerId && stop(true, e);
		window.addEventListener('pointermove', onmove);
		window.addEventListener('pointerup', onup);
		window.addEventListener('pointercancel', oncancel);
		cancelGesture = () => stop(true, event);
	}
	let cancelGesture: (() => void) | undefined;

	const fingers = new Map<number, Point>();
	function pinch(event: PointerEvent): boolean {
		if (event.pointerType !== 'touch') return false;
		fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		const forget = (e: PointerEvent) => {
			if (e.pointerId !== event.pointerId) return;
			fingers.delete(e.pointerId);
			window.removeEventListener('pointerup', forget);
			window.removeEventListener('pointercancel', forget);
			window.removeEventListener('pointermove', track);
		};
		const track = (e: PointerEvent) => {
			if (e.pointerId !== event.pointerId || !fingers.has(e.pointerId)) return;
			const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
			const before = fingers.get(e.pointerId)!;
			const now = { x: e.clientX, y: e.clientY };
			fingers.set(e.pointerId, now);
			if (!other || fingers.size !== 2) return;
			const box = stage!.getBoundingClientRect();
			const ratio = Math.hypot(now.x - other.x, now.y - other.y) / Math.max(Math.hypot(before.x - other.x, before.y - other.y), 1);
			zoomAt((now.x + other.x) / 2 - box.left, (now.y + other.y) / 2 - box.top, view.zoom * ratio);
			view = { ...view, x: view.x + (now.x - before.x) / 2, y: view.y + (now.y - before.y) / 2 };
		};
		window.addEventListener('pointerup', forget);
		window.addEventListener('pointercancel', forget);
		window.addEventListener('pointermove', track);
		if (fingers.size < 2) return false;
		cancelGesture?.();
		return true;
	}

	let menuAt: Point = { x: 0, y: 0 };

	function down(event: PointerEvent) {
		const target = event.target as HTMLElement;
		if (target.closest('textarea, .bar')) return;
		if (pinch(event)) return;
		const own = target.closest('a, button, input, select, video, audio, summary');
		commitText();
		if (!own) stage!.focus({ preventScroll: true });
		const cardId = target.closest<HTMLElement>('[data-card]')?.dataset.card;
		const lineId = target.closest<HTMLElement>('[data-line]')?.dataset.line;
		const at = toBoard(event.clientX, event.clientY);
		if (event.button === 2) {
			menuAt = at;
			select(cardId ?? lineId);
			return;
		}
		const touch = event.pointerType === 'touch';
		if (event.button === 1 || space || (event.button === 0 && touch && !(cardId && model.selection.has(cardId)))) {
			if (event.button === 1) event.preventDefault();
			return pan(event, () => touch && select(cardId ?? lineId));
		}
		if (event.button !== 0 || own) return;
		const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle;
		const dot = target.closest<HTMLElement>('[data-dot]')?.dataset.dot as Side | undefined;
		if (cardId && dot) return connect(event, cardId, dot);
		if (cardId && handle) return resize(event, model.cards.get(cardId)!, handle);
		const add = event.shiftKey || event.ctrlKey || event.metaKey;
		if (lineId) return select(lineId, add);
		if (cardId) {
			const was = model.selection.has(cardId);
			select(cardId, add);
			return move(event, () => {
				// A plain click on one of several selected cards selects just that one.
				if (was && !add) model.selection = new Set([cardId]);
			});
		}
		box(event, at, add);
	}

	function pan(event: PointerEvent, tapped: () => void) {
		const start = view;
		let moved = false;
		follow(
			event,
			(e) => {
				const [dx, dy] = [e.clientX - event.clientX, e.clientY - event.clientY];
				if (!moved && Math.hypot(dx, dy) < 5) return;
				moved = panning = true;
				view = { ...start, x: start.x + dx, y: start.y + dy };
			},
			(cancelled) => {
				panning = false;
				if (!moved && !cancelled) tapped();
			}
		);
	}

	function move(event: PointerEvent, clicked: () => void) {
		if (file.readOnly) return;
		const ids = withGroupContents(model.board, [...model.selection].filter((id) => model.cards.has(id)));
		const start = boundsOf(model.board.nodes.filter((n) => ids.has(n.id)));
		if (!start) return;
		const others = model.board.nodes.filter((n) => !ids.has(n.id) && intersects(n, nearby));
		let moved = false;
		follow(
			event,
			(e) => {
				const dx = (e.clientX - event.clientX) / view.zoom;
				const dy = (e.clientY - event.clientY) / view.zoom;
				if (!moved && Math.hypot(dx, dy) * view.zoom < 4) return;
				moved = true;
				const snap = e.altKey ? { dx: 0, dy: 0, guides: [] } : snapMove({ ...start, x: start.x + dx, y: start.y + dy }, others, 6 / view.zoom);
				drag = { ids, dx: dx + snap.dx, dy: dy + snap.dy, guides: snap.guides };
			},
			(cancelled) => {
				const done = drag;
				drag = undefined;
				if (cancelled) return;
				if (done) model.apply(moveCards(model.board, done.ids, done.dx, done.dy));
				else clicked();
			}
		);
	}

	function resize(event: PointerEvent, card: Card, handle: string) {
		if (file.readOnly) return;
		const path = model.pathOf(card);
		const picture = card.type === 'file' && !!path && ['image', 'video'].includes(cardKind(path));
		follow(
			event,
			(e) => {
				const keep = picture !== e.shiftKey ? card.width / card.height : undefined;
				const snap = (v: number) => (keep || e.altKey ? v : Math.round(v / 10) * 10);
				resizing = { id: card.id, rect: resizeRect(card, handle, snap((e.clientX - event.clientX) / view.zoom), snap((e.clientY - event.clientY) / view.zoom), keep) };
			},
			(cancelled) => {
				const done = resizing;
				resizing = undefined;
				if (done && !cancelled) model.apply(changeCard(model.board, done.id, { ...done.rect }));
			}
		);
	}

	function connect(event: PointerEvent, from: string, side: Side) {
		if (file.readOnly) return;
		follow(
			event,
			(e) => {
				const to = toBoard(e.clientX, e.clientY);
				connecting = { from, side, to, over: cardAt(to, from)?.id };
			},
			(cancelled) => {
				const done = connecting;
				connecting = undefined;
				if (!done || cancelled) return;
				const line: Line = { id: newId(), fromNode: from, fromSide: side, toNode: '', toSide: 'left' };
				if (done.over) {
					line.toNode = done.over;
					line.toSide = facingSide(model.cards.get(done.over)!, done.to);
					model.apply({ ...model.board, edges: [...model.board.edges, line] });
					model.selection = new Set([line.id]);
				} else {
					// Let go on an empty place: a new card there, already connected.
					const place = { left: { x: -TEXT_SIZE.width, y: -TEXT_SIZE.height / 2 }, right: { x: 0, y: -TEXT_SIZE.height / 2 }, top: { x: -TEXT_SIZE.width / 2, y: -TEXT_SIZE.height }, bottom: { x: -TEXT_SIZE.width / 2, y: 0 } }[side];
					const card = textCard({ x: done.to.x + place.x, y: done.to.y + place.y });
					line.toNode = card.id;
					line.toSide = ({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const)[side];
					model.add([card], [line]);
					void editText(card.id, true);
				}
			}
		);
	}

	function box(event: PointerEvent, from: Point, add: boolean) {
		const before = add ? model.selection : new Set<string>();
		model.selection = before;
		follow(
			event,
			(e) => {
				const to = toBoard(e.clientX, e.clientY);
				marquee = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
				const area = marquee;
				model.selection = new Set([...before, ...model.board.nodes.filter((n) => (n.type === 'group' ? area.x <= n.x && area.y <= n.y && area.x + area.width >= n.x + n.width && area.y + area.height >= n.y + n.height : intersects(area, n))).map((n) => n.id)]);
			},
			() => (marquee = undefined)
		);
	}

	// ---- cards ----------------------------------------------------------------------

	const textCard = (at: Point, text = ''): Card => ({ id: newId(), type: 'text', text, x: Math.round(at.x), y: Math.round(at.y), ...TEXT_SIZE });
	const centered = (at: Point): Point => ({ x: at.x - TEXT_SIZE.width / 2, y: at.y - TEXT_SIZE.height / 2 });

	function addText(at = middle()) {
		if (file.readOnly) return;
		const card = textCard(centered(at));
		model.add([card]);
		void editText(card.id, true);
	}

	async function editText(id: string, fresh = false) {
		const card = model.cards.get(id);
		if (!card || file.readOnly || card.type !== 'text') return;
		editing = { id, text: card.text ?? '', fresh };
		await tick();
		input?.focus();
		input?.setSelectionRange(input.value.length, input.value.length);
	}

	function commitText() {
		if (!editing) return;
		const { id, text, fresh } = editing;
		editing = undefined;
		if (fresh && !text.trim()) model.discard();
		else if (text !== model.cards.get(id)?.text) model.apply(changeCard(model.board, id, { text }));
	}

	const webAddress = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());
	const linkCard = (url: string, at: Point): Card => ({ id: newId(), type: 'link', url: url.trim(), x: Math.round(at.x), y: Math.round(at.y), width: 320, height: 70 });

	async function addLink(at = middle()) {
		const url = await app.dialogs.prompt({ title: 'Add a Link', placeholder: 'https://example.com', okLabel: 'Add', validate: (v) => (webAddress(v) ? undefined : 'Enter an address that starts with https://') });
		if (url) model.add([linkCard(url, centered(at))]);
	}

	async function addFile(at = middle()) {
		const { root } = model;
		if (!root) return void app.notifications.warn('Save the board first', 'Files on a board are found from the place of the board.');
		const files = (await listFiles(root)).files.map((f) => join(root, ...f.split('/')));
		const picked = await app.quickInput.show({
			placeholder: 'Add a file of this folder to the board',
			items: files.filter((f) => f !== model.path).map((f) => ({ id: f, label: basename(f), description: app.project.relative(dirname(f)), fileIcon: basename(f) }))
		});
		if (picked) await model.addFiles([picked.id], at);
	}

	async function rename(card: Card) {
		const label = await app.dialogs.prompt({ title: 'Name of the Group', value: card.label ?? '' });
		if (label !== undefined) model.apply(changeCard(model.board, card.id, { label }));
	}

	async function labelLine(line: Line) {
		const label = await app.dialogs.prompt({ title: 'Label of the Line', value: line.label ?? '' });
		if (label === undefined) return;
		model.apply({
			...model.board,
			edges: model.board.edges.map((e) => {
				if (e.id !== line.id) return e;
				const next = { ...e, label };
				if (!label) delete (next as Partial<Line>).label;
				return next;
			})
		});
	}
	function turnLine(line: Line) {
		model.apply({ ...model.board, edges: model.board.edges.map((e) => (e.id === line.id ? { ...e, fromNode: e.toNode, toNode: e.fromNode, fromSide: e.toSide, toSide: e.fromSide } : e)) });
	}

	async function open(card: Card) {
		if (card.type === 'text') return editText(card.id);
		if (card.type === 'group') return rename(card);
		if (card.type === 'link') return card.url && webAddress(card.url) ? openExternalUrl(card.url).catch((e) => app.reportError(e, 'Could not open the link')) : undefined;
		const path = model.pathOf(card);
		if (path) await app.run('file.openPath', path);
	}

	function doubleClick(event: MouseEvent) {
		const target = event.target as HTMLElement;
		if (target.closest('textarea, .bar, a, button, input, video, audio, [data-dot], [data-handle]')) return;
		const card = model.cards.get(target.closest<HTMLElement>('[data-card]')?.dataset.card ?? '');
		const line = model.board.edges.find((e) => e.id === target.closest<HTMLElement>('[data-line]')?.dataset.line);
		if (line) void labelLine(line);
		// Inside a group there is room for cards; its name is what renames it.
		else if (card && (card.type !== 'group' || target.closest('.group-label'))) void open(card);
		else addText(toBoard(event.clientX, event.clientY));
	}

	function group() {
		const around = groupAround(model.selectedCards, 'Group');
		if (around) model.add([around]);
	}
	const erase = () => model.apply(remove(model.board, model.selection));
	const paint = (color: string | undefined) => model.apply(setColor(model.board, model.selection, color));

	// ---- clipboard, drops --------------------------------------------------------------

	/** The selection as a small board of its own, which is what gets copied. */
	const copied = () => {
		const ids = withGroupContents(model.board, model.selection);
		const nodes = model.board.nodes.filter((n) => ids.has(n.id));
		return nodes.length ? writeBoard({ nodes, edges: model.board.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)) }) : undefined;
	};
	function duplicate() {
		const ids = withGroupContents(model.board, model.selection);
		const copy = cloneCards(model.board.nodes.filter((n) => ids.has(n.id)), model.board.edges, 40, 40);
		if (copy.cards.length) model.add(copy.cards, copy.lines);
	}

	let pointer: Point | undefined;
	const pasteAt = () => (pointer && pointer.x >= seen.x && pointer.y >= seen.y && pointer.x <= seen.x + seen.width && pointer.y <= seen.y + seen.height ? pointer : middle());

	function pasteText(text: string, at: Point) {
		if (!text.trim()) return;
		if (text.trimStart().startsWith('{')) {
			try {
				const board = parseBoard(text);
				const area = boundsOf(board.nodes);
				if (area) {
					const copy = cloneCards(board.nodes, board.edges, at.x - area.x - area.width / 2, at.y - area.y - area.height / 2);
					return model.add(copy.cards, copy.lines);
				}
			} catch {
				// Not cards; it goes on the board as text.
			}
		}
		model.add([webAddress(text) ? linkCard(text, centered(at)) : textCard(centered(at), text)]);
	}

	/** Brings dropped or pasted files in: those with a path stay where they are when the board can name them. */
	async function receive(items: ExternalItem[], at: Point) {
		if (!model.path) return void app.notifications.warn('Save the board first', 'Files on a board are found from the place of the board.');
		const placed = items.filter((i) => 'path' in i);
		const loose = items.filter((i) => !('path' in i));
		await model.addFiles([...(await localPaths(app, placed)), ...(loose.length ? await copyInto(app, loose, dirname(model.path)) : [])], at);
	}

	onMount(() => {
		// Before the window's own handler, which opens pasted files.
		const run = (event: ClipboardEvent) => {
			if (!stage || document.activeElement !== stage) return;
			if (event.type !== 'paste') {
				const text = copied();
				if (!text) return;
				event.preventDefault();
				event.clipboardData?.setData('text/plain', text);
				if (event.type === 'cut') erase();
				return;
			}
			const files = [...(event.clipboardData?.files ?? [])];
			const text = event.clipboardData?.getData('text/plain') ?? '';
			if (!files.length && !text) return;
			event.preventDefault();
			event.stopPropagation();
			if (files.length) void receive(files.map((f) => ({ file: f })), pasteAt()).catch((e) => app.reportError(e, 'Could not paste'));
			else pasteText(text, pasteAt());
		};
		const types = ['copy', 'cut', 'paste'] as const;
		for (const type of types) window.addEventListener(type, run, true);
		const keyup = (event: KeyboardEvent) => event.code === 'Space' && (space = false);
		window.addEventListener('keyup', keyup);
		return () => {
			for (const type of types) window.removeEventListener(type, run, true);
			window.removeEventListener('keyup', keyup);
		};
	});

	function dragover(event: DragEvent) {
		if (!event.dataTransfer || (!event.dataTransfer.types.includes(PATHS_MIME) && !draggingFiles(event.dataTransfer))) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = 'copy';
	}
	function drop(event: DragEvent) {
		const at = toBoard(event.clientX, event.clientY);
		const own = event.dataTransfer?.getData(PATHS_MIME);
		if (!own && !draggingFiles(event.dataTransfer)) return;
		event.preventDefault();
		event.stopPropagation();
		const failed = (e: unknown) => app.reportError(e, 'Could not add the files');
		if (own) void model.addFiles(JSON.parse(own) as string[], at).catch(failed);
		else void droppedItems(event).then((items) => receive(items, at)).catch(failed);
	}

	// ---- keyboard ---------------------------------------------------------------------

	function key(event: KeyboardEvent) {
		if (event.target !== stage) return;
		const mod = event.ctrlKey || event.metaKey;
		const k = event.key.toLowerCase();
		const step = event.shiftKey ? 100 : 10;
		const nudge = (dx: number, dy: number) => {
			if (model.selectedCards.length) model.apply(moveCards(model.board, withGroupContents(model.board, model.selection), dx, dy));
			else view = { ...view, x: view.x - dx * 6, y: view.y - dy * 6 };
		};
		if (event.code === 'Space') space = true;
		else if (event.key === 'Delete' || event.key === 'Backspace') erase();
		else if (event.key === 'Escape') model.selection = new Set();
		else if (event.key === 'Enter' && model.selectedCards.length === 1) void open(model.selectedCards[0]!);
		else if (event.key === 'ArrowLeft') nudge(-step, 0);
		else if (event.key === 'ArrowRight') nudge(step, 0);
		else if (event.key === 'ArrowUp') nudge(0, -step);
		else if (event.key === 'ArrowDown') nudge(0, step);
		else if (mod && k === 'z') event.shiftKey ? model.redo() : model.undo();
		else if (mod && k === 'y') model.redo();
		else if (mod && k === 'a') model.selection = new Set(model.board.nodes.map((n) => n.id));
		else if (mod && k === 'd') duplicate();
		else if (mod && k === 'g') group();
		else if (!mod && (k === '+' || k === '=')) zoomBy(1.25);
		else if (!mod && k === '-') zoomBy(0.8);
		else if (!mod && k === '0') zoomBy(1 / view.zoom);
		else if (!mod && k === '1') fit();
		else return;
		event.preventDefault();
		event.stopPropagation();
	}

	// ---- to other modules ---------------------------------------------------------------

	const media = $derived(
		readingOrder((model.selectedCards.length ? model.selectedCards : model.board.nodes).filter((n) => n.type === 'file')).flatMap((n) => {
			const path = model.pathOf(n);
			return path && ['image', 'video', 'audio'].includes(cardKind(path)) ? [path] : [];
		})
	);

	async function savePicture() {
		try {
			const note = async (card: Card) => {
				const path = model.pathOf(card);
				return card.type === 'file' && path && cardKind(path) === 'note' ? readText(path) : undefined;
			};
			const blob = await app.notifications.withProgress({ title: 'Drawing the board', source: 'Boards' }, () => boardPicture(model, 2, note));
			const saved = await saveFile('Save Picture', `${stem(basename(model.path ?? 'Board.canvas'))}.png`, { name: 'PNG Image', extensions: ['png'] }, blob);
			if (saved) app.notifications.success(`Saved "${basename(saved)}"`);
		} catch (error) {
			app.reportError(error, 'Could not save the picture');
		}
	}

	async function asNote(card: Card) {
		if (!model.path) return;
		const name = await app.dialogs.prompt({ title: 'Save as Note', value: 'Note.md', okLabel: 'Save', validate: (v) => (v.trim() && !/[\\/:*?"<>|]/.test(v) ? undefined : 'Enter a file name') });
		if (!name) return;
		const path = join(dirname(model.path), /\.md$/i.test(name.trim()) ? name.trim() : `${name.trim()}.md`);
		try {
			await app.files.create(path, false);
			await writeText(path, card.text ?? '');
			const file = app.project.relative(path).replace(/\\/g, '/');
			model.apply({ ...model.board, nodes: model.board.nodes.map((n) => (n.id === card.id ? ({ ...n, type: 'file', file, text: undefined } as Card) : n)) });
		} catch (error) {
			app.reportError(error, 'Could not save the note');
		}
	}

	const single = $derived(model.selection.size === 1 ? [...model.selection][0] : undefined);
	const singleCard = $derived(single ? model.cards.get(single) : undefined);
	const singleLine = $derived(single ? model.board.edges.find((e) => e.id === single) : undefined);
	const ALIGN: [Alignment, string][] = [
		['left', 'Left Edges'],
		['center', 'Centers'],
		['right', 'Right Edges'],
		['top', 'Top Edges'],
		['middle', 'Middles'],
		['bottom', 'Bottom Edges'],
		['spread-x', 'Even Spacing Across'],
		['spread-y', 'Even Spacing Down']
	];
	const HANDLES = ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw'];
</script>

{#snippet item(label: string, run: () => void, disabled = file.readOnly)}
	<ContextMenu.Item class="cc-menu-item" {disabled} onSelect={run}><span class="cc-menu-check"></span><span class="cc-menu-label">{label}</span></ContextMenu.Item>
{/snippet}
{#snippet submenu(label: string)}
	<ContextMenu.SubTrigger class="cc-menu-item"><span class="cc-menu-check"></span><span class="cc-menu-label">{label}</span><ChevronRight size={14} class="cc-menu-chevron" /></ContextMenu.SubTrigger>
{/snippet}

{#if model.error}
	<EmptyState title="This board could not be read">
		{model.error}
		<Button size="sm" onclick={() => editor.document.resource && app.run('file.openPath', editor.document.resource, 'text.file')}>Open as Text</Button>
	</EmptyState>
{:else}
	<ContextMenu.Root>
		<ContextMenu.Trigger class="cc-board-trigger">
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
			<div
				class="stage"
				class:panning={panning || space}
				role="application"
				tabindex="0"
				aria-label="Board {editor.document.title}"
				bind:this={stage}
				bind:clientWidth={width}
				bind:clientHeight={height}
				style:background-size="{20 * view.zoom * (view.zoom < 0.4 ? 5 : 1)}px {20 * view.zoom * (view.zoom < 0.4 ? 5 : 1)}px"
				style:background-position="{view.x}px {view.y}px"
				onpointerdown={down}
				onpointermove={(e) => (pointer = toBoard(e.clientX, e.clientY))}
				onpointerleave={() => (pointer = undefined)}
				ondblclick={doubleClick}
				onwheel={wheel}
				onkeydown={key}
				ondragover={dragover}
				ondrop={drop}
			>
				<div class="world" style:transform="translate({view.x}px, {view.y}px) scale({view.zoom})" style:--px="{1 / view.zoom}px">
					{#each shown as card (card.id)}
						{@const selected = model.selection.has(card.id)}
						{@const color = cssColor(card.color)}
						<div
							class="board-card {card.type === 'group' ? 'group' : 'card'}"
							class:selected
							class:over={connecting?.over === card.id}
							class:coloured={!!color}
							data-card={card.id}
							role="group"
							aria-label={card.label ?? card.file ?? card.type}
							style:left="{card.x}px"
							style:top="{card.y}px"
							style:width="{card.width}px"
							style:height="{card.height}px"
							style:--card={color}
						>
							{#if card.type === 'group'}
								<span class="group-label">{card.label ?? ''}</span>
							{:else}
								<div class="content">
									{#if editing?.id === card.id}
										<textarea
											aria-label="Text of the card, in Markdown"
											placeholder="Write here, Markdown works"
											bind:this={input}
											bind:value={editing.text}
											onblur={commitText}
											onkeydown={(e) => {
												e.stopPropagation();
												if (e.key !== 'Escape' && !(e.key === 'Enter' && (e.ctrlKey || e.metaKey))) return;
												commitText();
												stage?.focus({ preventScroll: true });
											}}
										></textarea>
									{:else}
										<CardContent {card} {model} {near} />
									{/if}
								</div>
							{/if}
							{#if !file.readOnly && !editing}
								{#if single === card.id}{#each HANDLES as h (h)}<div class="handle {h}" data-handle={h}></div>{/each}{/if}
								{#if near}{#each SIDES as side (side)}<div class="dot {side}" data-dot={side} title="Drag to connect"></div>{/each}{/if}
							{/if}
						</div>
					{/each}
					<svg class="lines">
						{#each lines as { line, curve } (line.id)}
							{@const at = middleOf(curve)}
							<g data-line={line.id} class="line" class:selected={model.selection.has(line.id)} style:color={cssColor(line.color)}>
								<path class="hit" d={pathOf(curve)} />
								<path class="stroke" d={pathOf(curve)} />
								{#if line.toEnd !== 'none'}<path class="arrow" d={arrowPath(curve.to, curve.endSide)} />{/if}
								{#if line.fromEnd === 'arrow'}<path class="arrow" d={arrowPath(curve.from, curve.startSide)} />{/if}
								{#if line.label}<text x={at.x} y={at.y} text-anchor="middle" dominant-baseline="middle">{line.label}</text>{/if}
							</g>
						{/each}
						{#if pending}<path class="stroke pending" d={pathOf(pending)} /><path class="arrow pending" d={arrowPath(pending.to, pending.endSide)} />{/if}
						{#each drag?.guides ?? [] as g, i (i)}
							<line class="guide" x1={g.axis === 'x' ? g.at : g.from} x2={g.axis === 'x' ? g.at : g.to} y1={g.axis === 'x' ? g.from : g.at} y2={g.axis === 'x' ? g.to : g.at} />
						{/each}
					</svg>
					{#if marquee}<div class="marquee" style:left="{marquee.x}px" style:top="{marquee.y}px" style:width="{marquee.width}px" style:height="{marquee.height}px"></div>{/if}
				</div>

				{#if file.loaded && !model.board.nodes.length}
					<div class="hint"><EmptyState title="An empty board">Double-click to write a card, or drop files here.</EmptyState></div>
				{/if}

				<div class="bar tools">
					<IconButton icon={StickyNote} size={17} label="Add Text" disabled={file.readOnly} onclick={() => addText()} />
					<IconButton icon={FilePlus} size={17} label="Add File" disabled={file.readOnly} onclick={() => addFile()} />
					<IconButton icon={Link} size={17} label="Add Link" disabled={file.readOnly} onclick={() => addLink()} />
					<span class="separator"></span>
					<IconButton icon={Undo} size={17} label="Undo" disabled={!model.canUndo} onclick={() => model.undo()} />
					<IconButton icon={Redo} size={17} label="Redo" disabled={!model.canRedo} onclick={() => model.redo()} />
					<span class="separator"></span>
					<IconButton icon={Camera} size={17} label={model.selectedCards.length ? 'Save the Selection as a Picture' : 'Save as Picture'} disabled={!model.board.nodes.length} onclick={savePicture} />
					{#if app.commands.isAvailable('video.newEditFrom')}
						<IconButton icon={Clapperboard} size={17} label="Create Video Edit From the Media, in Reading Order" disabled={!media.length} onclick={() => app.run('video.newEditFrom', media)} />
					{/if}
				</div>
				<div class="bar zoom">
					<IconButton icon={Minus} size={15} label="Zoom Out" onclick={() => zoomBy(0.8)} />
					<button type="button" title="Actual size" onclick={() => zoomBy(1 / view.zoom)}>{Math.round(view.zoom * 100)}%</button>
					<IconButton icon={Plus} size={15} label="Zoom In" onclick={() => zoomBy(1.25)} />
					<IconButton icon={Maximize} size={15} label="Show Everything" onclick={() => fit()} />
				</div>
			</div>
		</ContextMenu.Trigger>
		<ContextMenu.Portal>
			<ContextMenu.Content class="cc-menu-content" onCloseAutoFocus={(e) => (e.preventDefault(), editing || stage?.focus({ preventScroll: true }))}>
				{#if model.selection.size}
					{#if singleCard && singleCard.type !== 'group'}{@render item(singleCard.type === 'text' ? 'Edit' : 'Open', () => void setTimeout(() => open(singleCard), 0), false)}{/if}
					{#if singleCard?.type === 'text' && model.path}{@render item('Save as Note…', () => void asNote(singleCard))}{/if}
					{#if singleCard?.type === 'group'}{@render item('Rename Group…', () => void rename(singleCard))}{/if}
					{#if singleLine}
						{@render item(singleLine.label ? 'Change Label…' : 'Add Label…', () => void labelLine(singleLine))}
						{@render item('Turn Around', () => turnLine(singleLine))}
					{/if}
					<ContextMenu.Sub>
						{@render submenu('Color')}
						<ContextMenu.SubContent class="cc-menu-content" sideOffset={2}>
							{#each COLORS as c (c.id)}
								<ContextMenu.Item class="cc-menu-item" disabled={file.readOnly} onSelect={() => paint(c.id)}><span class="cc-menu-check"><span class="swatch" style:background={c.value}></span></span><span class="cc-menu-label">{c.label}</span></ContextMenu.Item>
							{/each}
							{@render item('None', () => paint(undefined))}
						</ContextMenu.SubContent>
					</ContextMenu.Sub>
					{#if model.selectedCards.length > 1}
						<ContextMenu.Sub>
							{@render submenu('Align')}
							<ContextMenu.SubContent class="cc-menu-content" sideOffset={2}>
								{#each ALIGN as [how, label] (how)}{@render item(label, () => model.apply(align(model.board, model.selection, how)))}{/each}
							</ContextMenu.SubContent>
						</ContextMenu.Sub>
					{/if}
					{#if model.selectedCards.length}
						{@render item('Group', group)}
						{@render item('Duplicate', duplicate)}
						{@render item('Copy', () => void navigator.clipboard.writeText(copied() ?? '').catch((e) => app.reportError(e, 'The clipboard is not available')), false)}
					{/if}
					<ContextMenu.Separator class="cc-menu-separator" />
					{@render item('Delete', erase)}
				{:else}
					{@render item('Add Text', () => void setTimeout(() => addText(menuAt), 0))}
					{@render item('Add File…', () => void addFile(menuAt))}
					{@render item('Add Link…', () => void addLink(menuAt))}
					<ContextMenu.Separator class="cc-menu-separator" />
					{@render item('Paste', () => void navigator.clipboard.readText().then((t) => pasteText(t, menuAt)).catch((e) => app.reportError(e, 'The clipboard is not available')))}
					{@render item('Select All', () => (model.selection = new Set(model.board.nodes.map((n) => n.id))), false)}
					{@render item('Show Everything', () => fit(), false)}
				{/if}
			</ContextMenu.Content>
		</ContextMenu.Portal>
	</ContextMenu.Root>
{/if}

<style>
	:global(.cc-board-trigger) {
		display: block;
		height: 100%;
	}
	.stage {
		position: relative;
		height: 100%;
		overflow: hidden;
		outline: none;
		background-color: var(--cc-bg-editor);
		background-image: radial-gradient(circle, var(--cc-border-strong) 1px, transparent 1px);
		user-select: none;
		touch-action: none;
	}
	.stage.panning,
	.stage.panning :global(*) {
		cursor: grabbing;
	}
	.world {
		position: absolute;
		top: 0;
		left: 0;
		width: 0;
		height: 0;
		transform-origin: 0 0;
	}
	.board-card {
		position: absolute;
		box-sizing: border-box;
		border-radius: 8px;
	}
	.card {
		z-index: 2;
		background: var(--cc-bg-elevated);
		box-shadow: 0 0 0 max(1px, var(--px)) var(--card, var(--cc-border-strong));
	}
	.card.coloured {
		background: color-mix(in srgb, var(--card) 12%, var(--cc-bg-elevated));
	}
	.group {
		z-index: 0;
		background: color-mix(in srgb, var(--card, var(--cc-fg)) 6%, transparent);
		box-shadow: 0 0 0 max(1px, var(--px)) var(--card, var(--cc-border-strong));
	}
	.group-label {
		position: absolute;
		bottom: 100%;
		left: 0;
		max-width: 100%;
		padding: 3px 8px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--cc-fg);
		font-size: calc(13 * max(1px, var(--px)));
		font-weight: var(--cc-font-weight-medium);
	}
	.selected.board-card,
	.over.board-card {
		box-shadow: 0 0 0 calc(2 * var(--px)) var(--cc-accent);
	}
	.content {
		position: relative;
		height: 100%;
		border-radius: inherit;
		overflow: hidden;
	}
	textarea {
		display: block;
		box-sizing: border-box;
		width: 100%;
		height: 100%;
		padding: 12px 16px;
		border: none;
		outline: none;
		resize: none;
		background: transparent;
		color: var(--cc-fg);
		font: 15px / 1.6 var(--cc-font-ui);
		user-select: text;
	}
	.handle {
		--reach: calc(6 * var(--px));
		position: absolute;
		z-index: 1;
	}
	.handle.n,
	.handle.s {
		right: 0;
		left: 0;
		height: calc(2 * var(--reach));
		cursor: ns-resize;
	}
	.handle.e,
	.handle.w {
		top: 0;
		bottom: 0;
		width: calc(2 * var(--reach));
		cursor: ew-resize;
	}
	.handle.nw,
	.handle.ne,
	.handle.se,
	.handle.sw {
		width: calc(2.6 * var(--reach));
		height: calc(2.6 * var(--reach));
		cursor: nwse-resize;
	}
	.handle.ne,
	.handle.sw {
		cursor: nesw-resize;
	}
	.handle:is(.n, .nw, .ne) {
		top: calc(-1 * var(--reach));
	}
	.handle:is(.s, .sw, .se) {
		bottom: calc(-1 * var(--reach));
	}
	.handle:is(.w, .nw, .sw) {
		left: calc(-1 * var(--reach));
	}
	.handle:is(.e, .ne, .se) {
		right: calc(-1 * var(--reach));
	}
	.dot {
		position: absolute;
		z-index: 2;
		width: calc(12 * var(--px));
		height: calc(12 * var(--px));
		border: calc(2 * var(--px)) solid var(--cc-bg-editor);
		border-radius: 50%;
		background: var(--cc-accent);
		opacity: 0;
		cursor: crosshair;
		translate: -50% -50%;
	}
	.dot.top {
		top: 0;
		left: 50%;
	}
	.dot.bottom {
		top: 100%;
		left: 50%;
	}
	.dot.left {
		top: 50%;
		left: 0;
	}
	.dot.right {
		top: 50%;
		left: 100%;
	}
	.board-card:hover > .dot,
	.board-card.selected > .dot {
		opacity: 1;
	}
	.group > .dot {
		display: none;
	}
	.lines {
		position: absolute;
		z-index: 1;
		width: 1px;
		height: 1px;
		overflow: visible;
		pointer-events: none;
	}
	.line,
	.pending {
		color: var(--cc-fg-muted);
	}
	.line {
		pointer-events: auto;
		cursor: pointer;
	}
	.hit {
		fill: none;
		stroke: transparent;
		stroke-width: calc(14 * var(--px));
	}
	.stroke {
		fill: none;
		stroke: currentColor;
		stroke-width: max(2px, calc(1.5 * var(--px)));
	}
	.arrow {
		fill: currentColor;
	}
	.line.selected {
		color: var(--cc-accent) !important;
	}
	.line text {
		fill: var(--cc-fg);
		stroke: var(--cc-bg-editor);
		stroke-width: 6px;
		paint-order: stroke;
		font-size: 13px;
	}
	.guide {
		stroke: var(--cc-accent);
		stroke-width: var(--px);
	}
	.marquee {
		position: absolute;
		z-index: 3;
		border: var(--px) solid var(--cc-accent);
		background: color-mix(in srgb, var(--cc-accent) 12%, transparent);
	}
	.hint {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		pointer-events: none;
	}
	.bar {
		position: absolute;
		z-index: 4;
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 3px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		box-shadow: var(--cc-shadow);
		cursor: default;
	}
	.tools {
		bottom: 12px;
		left: 50%;
		translate: -50% 0;
	}
	.zoom {
		top: 12px;
		right: 12px;
	}
	.zoom button {
		min-width: 44px;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	.separator {
		width: 1px;
		height: 18px;
		margin: 0 3px;
		background: var(--cc-border);
	}
	.swatch {
		display: block;
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}
</style>
