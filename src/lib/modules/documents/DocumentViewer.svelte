<script lang="ts">
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import { onDestroy, untrack } from 'svelte';
	import type { PDFPageProxy, RenderTask } from 'pdfjs-dist';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import MoveHorizontal from '@lucide/svelte/icons/move-horizontal';
	import Maximize from '@lucide/svelte/icons/maximize';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { getApp } from '#lib/app/app-context.ts';
	import ScanText from '@lucide/svelte/icons/scan-text';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { loadPdfJs, type DocumentModel } from './document-model.svelte';
	import { openExternalUrl } from '#lib/app/native.ts';
	import { insertImage } from './pdf/insert';
	import { isBox, loadMeasurer, moved, type Measurer } from './pdf/objects';
	import PdfEditBar from './pdf/PdfEditBar.svelte';
	import PdfPageOverlay from './pdf/PdfPageOverlay.svelte';
	import { PdfSelection, pdfTools, type PdfTool } from './pdf/tools.svelte';
	import './pdf/annotation-layer.css';
	import { dirname, samePath } from '#lib/core/paths/paths.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';

	/**
	 * PDF viewer and editor (PDF.js to show, pdf-lib to write); Office files
	 * arrive here as PDFs converted by LibreOffice and are view only. Pages
	 * render lazily as they scroll into view, at the screen's pixel density,
	 * with a text layer for selecting and copying, a layer of fillable form
	 * fields, and the editor's objects on top.
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as DocumentModel);

	type Fit = 'width' | 'page' | undefined;
	const GAP = 12;
	const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

	let scroller = $state<HTMLDivElement>();
	let scale = $state(1);
	let fit = $state<Fit>('width');
	let current = $state(1);
	let pageInput = $state('1');
	/** Page sizes at scale 1, in CSS pixels. */
	let sizes = $state<{ w: number; h: number }[]>([]);
	let width = $state(0);
	let height = $state(0);

	interface PageView {
		element: HTMLElement;
		rendered: string;
		task?: RenderTask;
		visible: boolean;
	}
	const views = new Map<number, PageView>();
	let observer: IntersectionObserver | undefined;

	$effect(() => {
		void model.load();
	});

	// Page sizes as shown (turned pages swap width and height).
	$effect(() => {
		const info = model.pageInfo;
		untrack(() => (sizes = info.map((p) => (p.rotation % 180 ? { w: p.h, h: p.w } : { w: p.w, h: p.h }))));
	});

	// Pages render again when the PDF changes (page edits, undo).
	$effect(() => {
		void model.revision;
		untrack(() => {
			for (const [index, view] of views) {
				view.rendered = '';
				if (view.visible) void render(index, view);
			}
		});
	});

	const selection = new PdfSelection();
	let measurer = $state.raw<Measurer | undefined>(undefined);
	void loadMeasurer().then((m) => (measurer = m));
	const editing = $derived(model.editable);
	let notice = $state<string | undefined>(undefined);
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;
	function showNotice(message: string) {
		notice = message;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (notice = undefined), 4000);
	}

	/** Links in the PDF: web links open in the browser, links inside go to their page. */
	const linkService = {
		externalLinkEnabled: true,
		isInPresentationMode: false,
		eventBus: { dispatch() {}, on() {}, off() {} },
		get pagesCount() {
			return model.pages;
		},
		get page() {
			return current;
		},
		set page(n: number) {
			goTo(n);
		},
		rotation: 0,
		addLinkAttributes(link: HTMLAnchorElement, url: string) {
			link.href = url;
			link.rel = 'noopener noreferrer nofollow';
			link.onclick = (event) => {
				event.preventDefault();
				void openExternalUrl(url);
			};
		},
		getDestinationHash: () => '#',
		getAnchorUrl: () => '#',
		setHash() {},
		executeNamedAction(action: string) {
			if (action === 'NextPage') goTo(current + 1);
			else if (action === 'PrevPage') goTo(current - 1);
			else if (action === 'FirstPage') goTo(1);
			else if (action === 'LastPage') goTo(model.pages);
		},
		executeSetOCGState() {},
		goToPage: (n: number) => goTo(n),
		async goToDestination(dest: unknown) {
			const pdf = model.pdf;
			if (!pdf) return;
			const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
			const ref = Array.isArray(explicit) ? explicit[0] : undefined;
			if (Number.isInteger(ref)) return goTo((ref as number) + 1);
			if (ref && typeof ref === 'object') goTo((await pdf.getPageIndex(ref as never)) + 1);
		}
	};

	// Fit modes follow the viewer's size.
	$effect(() => {
		const mode = fit;
		const base = sizes[current - 1] ?? sizes[0];
		if (!mode || !base || !width) return;
		const byWidth = (width - 2 * GAP - 16) / base.w;
		const next = mode === 'width' ? byWidth : Math.min(byWidth, (height - 2 * GAP) / base.h);
		untrack(() => setScale(Math.max(0.1, next), mode));
	});

	// Re-render visible pages when the scale changes.
	const key = () => `${scale}:${model.revision}`;
	$effect(() => {
		void scale;
		untrack(() => {
			for (const [index, view] of views) if (view.visible && view.rendered !== key()) void render(index, view);
		});
	});

	function setScale(next: number, mode: Fit = undefined) {
		const clamped = Math.min(8, Math.max(0.1, next));
		if (Math.abs(clamped - scale) < 1e-4) {
			fit = mode;
			return;
		}
		// Keep the same spot of the document in view.
		const ratio = scroller ? scroller.scrollTop / Math.max(1, scroller.scrollHeight) : 0;
		scale = clamped;
		fit = mode;
		requestAnimationFrame(() => {
			if (scroller) scroller.scrollTop = ratio * scroller.scrollHeight;
		});
	}

	function step(direction: 1 | -1) {
		const next = direction > 0 ? ZOOM_STEPS.find((z) => z > scale + 1e-3) : [...ZOOM_STEPS].reverse().find((z) => z < scale - 1e-3);
		setScale(next ?? scale);
	}

	async function render(index: number, view: PageView) {
		const pdf = model.pdf;
		if (!pdf) return;
		const target = scale;
		const wanted = key();
		view.task?.cancel();
		view.rendered = wanted;
		let page: PDFPageProxy;
		try {
			page = await pdf.getPage(index + 1);
		} catch {
			return;
		}
		if (view.rendered !== wanted) return;
		const lib = await loadPdfJs();
		const viewport = page.getViewport({ scale: target });
		const ratio = window.devicePixelRatio || 1;
		const canvas = document.createElement('canvas');
		canvas.width = Math.floor(viewport.width * ratio);
		canvas.height = Math.floor(viewport.height * ratio);
		canvas.style.width = `${viewport.width}px`;
		canvas.style.height = `${viewport.height}px`;
		// Form fields are drawn by the form layer, so they can be filled in.
		const task = page.render({
			canvas,
			viewport,
			transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
			annotationMode: lib.AnnotationMode.ENABLE_FORMS
		});
		view.task = task;
		try {
			await task.promise;
		} catch {
			return; // Cancelled by a newer render.
		}
		if (view.rendered !== wanted) return;
		const text = document.createElement('div');
		text.className = 'textLayer';
		const forms = document.createElement('div');
		forms.className = 'annotationLayer';
		const layers = view.element.querySelector('.layers')!;
		layers.replaceChildren(canvas, text, forms);
		view.element.style.setProperty('--scale-factor', String(target));
		view.element.style.setProperty('--total-scale-factor', String(target));
		try {
			await new lib.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport }).render();
		} catch {
			// The page stays viewable without selectable text.
		}
		try {
			const annotations = await page.getAnnotations({ intent: 'display' });
			if (annotations.length && view.rendered === wanted) {
				const flat = viewport.clone({ dontFlip: true });
				const layer = new lib.AnnotationLayer({
					div: forms,
					page,
					viewport: flat,
					annotationStorage: pdf.annotationStorage,
					linkService,
					accessibilityManager: null,
					annotationCanvasMap: null,
					annotationEditorUIManager: null,
					structTreeLayer: null,
					commentManager: null
				});
				await layer.render({ annotations, viewport: flat, div: forms, page, linkService: linkService as never, renderForms: true, annotationStorage: pdf.annotationStorage, imageResourcesPath: '', enableScripting: false });
			}
		} catch {
			// Links and fields stay unavailable; the page still shows.
		}
	}

	function observe(element: HTMLElement, index: number) {
		observer ??= new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const i = Number((entry.target as HTMLElement).dataset.index);
					const view = views.get(i);
					if (!view) continue;
					view.visible = entry.isIntersecting;
					if (view.visible && view.rendered !== key()) void render(i, view);
				}
			},
			{ root: scroller, rootMargin: '600px 0px' }
		);
		const view: PageView = { element, rendered: '', visible: false };
		views.set(index, view);
		observer.observe(element);
		return {
			destroy() {
				view.task?.cancel();
				observer?.unobserve(element);
				views.delete(index);
			}
		};
	}

	function onScroll() {
		if (!scroller) return;
		const middle = scroller.scrollTop + scroller.clientHeight / 3;
		let top = GAP;
		for (let i = 0; i < sizes.length; i++) {
			const h = sizes[i]!.h * scale;
			if (middle < top + h + GAP) {
				if (current !== i + 1) {
					current = i + 1;
					pageInput = String(current);
				}
				return;
			}
			top += h + GAP;
		}
	}

	function goTo(page: number) {
		const target = Math.min(Math.max(1, Math.round(page)), model.pages || 1);
		views.get(target - 1)?.element.scrollIntoView({ block: 'start' });
		current = target;
		pageInput = String(target);
	}

	function onWheel(event: WheelEvent) {
		if (!event.ctrlKey && !event.metaKey) return;
		event.preventDefault();
		setScale(scale * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
	}

	const TOOL_KEYS: Record<string, PdfTool> = { v: 'select', t: 'text', e: 'edittext', p: 'ink', h: 'highlight', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', w: 'whiteout', f: 'textfield', k: 'checkbox' };

	function inField(target: EventTarget | null): boolean {
		return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
	}

	function onKey(event: KeyboardEvent) {
		const mod = event.ctrlKey || event.metaKey;
		if (mod) {
			if (event.key === '=' || event.key === '+') step(1);
			else if (event.key === '-') step(-1);
			else if (event.key === '0') fit = 'width';
			else return;
			event.preventDefault();
			return;
		}
		if (!editing || inField(event.target) || event.altKey) return;
		const selected = model.object(selection.id);
		if (event.key === 'Escape') {
			if (selection.id) selection.id = undefined;
			else pdfTools.tool = 'select';
		} else if ((event.key === 'Delete' || event.key === 'Backspace') && selected) {
			model.remove(selected.id);
			selection.id = undefined;
		} else if (event.key === 'Enter' && selected?.kind === 'text') {
			selection.editing = selected.id;
		} else if (event.key.startsWith('Arrow') && selected) {
			const by = event.shiftKey ? 10 : 1;
			const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key] ?? [0, 0];
			const next = moved(selected, dx!, dy!);
			model.update(selected.id, isBox(next) ? { cx: next.cx, cy: next.cy } : { points: next.points }, 'Move');
		} else if (TOOL_KEYS[event.key.toLowerCase()] && !event.shiftKey) {
			pdfTools.tool = TOOL_KEYS[event.key.toLowerCase()]!;
			selection.editing = undefined;
		} else return;
		event.preventDefault();
	}

	/** A pasted image lands on the page in view. */
	function onPaste(event: ClipboardEvent) {
		if (!editing || inField(event.target)) return;
		const file = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))?.getAsFile();
		if (!file) return;
		event.preventDefault();
		void insertImage(model, current - 1, file)
			.then((o) => {
				if (o) selection.id = o.id;
			})
			.catch((error) => app.reportError(error, 'Could not paste the image'));
	}

	/** Clicking the page outside objects drops the selection. */
	function onPointerDown(event: PointerEvent) {
		const target = event.target as Element;
		if (!target.closest('[data-id]') && !target.closest('.text-input')) {
			selection.id = undefined;
			selection.editing = undefined;
		}
	}

	async function reload() {
		if (model.dirty) {
			const choice = await app.dialogs.confirm({
				title: `Read "${editor.document.title}" again?`,
				message: 'Your unsaved changes are lost.',
				buttons: [
					{ id: 'reload', label: 'Reload', kind: 'danger' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice !== 'reload') return;
		}
		await model.reload();
		editor.document.dirty = model.dirty;
		await app.documents.restamp(editor.document);
	}

	// Another program wrote the PDF again: show that, unless there are changes here.
	$effect(() => {
		const { path } = model;
		const folder = dirname(path);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const look = async (tries = 0) => {
			const { document } = editor;
			if (model.dirty || !model.pdf || !app.settings.get('documents.autoReload')) return;
			const now = await app.documents.stampOf?.(path).catch(() => undefined);
			if (!now || !document.stamp || now === document.stamp) return;
			const complete = await model.refresh().catch(() => false);
			if (complete) await app.documents.restamp(document);
			else if (tries < 10) timer = setTimeout(() => void look(tries + 1), 500);
		};
		const changes = app.project.onDidChangeFiles((folders) => {
			if (!folders.some((f) => samePath(f, folder))) return;
			clearTimeout(timer);
			timer = setTimeout(() => void look(), 400);
		});
		return () => {
			clearTimeout(timer);
			changes.dispose();
		};
	});

	async function openExternally() {
		try {
			await app.commands.execute('file.openInDefaultApp', model.path);
		} catch (error) {
			app.reportError(error, 'Could not open the file');
		}
	}

	onDestroy(() => {
		observer?.disconnect();
		clearTimeout(noticeTimer);
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions: the page area scrolls and zooms with the keyboard -->
<div class="viewer" onkeydown={onKey} onpaste={onPaste} tabindex="0" role="document" aria-label={editor.document.title}>
	<HideableGroup group="documents.toolbar" label="Document Toolbar">
		<div class="toolbar">
			<Hideable id="documents.previousPage" label="Previous Page">
				<IconButton icon={ChevronUp} label="Previous Page" disabled={current <= 1} onclick={() => goTo(current - 1)} />
			</Hideable>
			<Hideable id="documents.nextPage" label="Next Page">
				<IconButton icon={ChevronDown} label="Next Page" disabled={current >= model.pages} onclick={() => goTo(current + 1)} />
			</Hideable>
			<Hideable id="documents.page" label="Page Number">
				<input
					class="page"
					aria-label="Page"
					bind:value={pageInput}
					onkeydown={(e) => e.key === 'Enter' && goTo(Number(pageInput) || current)}
					onblur={() => (pageInput = String(current))}
				/>
			</Hideable>
			<span class="muted">/ {model.pages || '…'}</span>
			<span class="sep"></span>
			<Hideable id="documents.zoomOut" label="Zoom Out">
				<IconButton icon={ZoomOut} label="Zoom Out" shortcut="Ctrl+-" onclick={() => step(-1)} />
			</Hideable>
			<Hideable id="documents.zoomLevel" label="Zoom Level">
				<span class="zoom">{Math.round(scale * 100)}%</span>
			</Hideable>
			<Hideable id="documents.zoomIn" label="Zoom In">
				<IconButton icon={ZoomIn} label="Zoom In" shortcut="Ctrl+=" onclick={() => step(1)} />
			</Hideable>
			<Hideable id="documents.fitWidth" label="Fit Width">
				<IconButton icon={MoveHorizontal} label="Fit Width" shortcut="Ctrl+0" active={fit === 'width'} onclick={() => (fit = 'width')} />
			</Hideable>
			<Hideable id="documents.fitPage" label="Fit Page">
				<IconButton icon={Maximize} label="Fit Page" active={fit === 'page'} onclick={() => (fit = 'page')} />
			</Hideable>
			{#if editing}
				<span class="sep"></span>
				<PdfEditBar {model} {selection} {current} part="pages" />
			{/if}
			<span class="spacer"></span>
			<Hideable id="documents.title" label="Document Title">
				{#if model.title}<span class="muted title" title={model.title}>{model.title}</span>{/if}
			</Hideable>
			<Hideable id="documents.reload" label="Reload">
				<IconButton icon={ScanText} label="All Text to a Text File (also scans)" disabled={!model.pages} onclick={() => app.run('documents.readText')} />
				<IconButton icon={RefreshCw} label="Reload" onclick={reload} />
			</Hideable>
			{#if isTauri()}
				<Hideable id="documents.openExternally" label="Open in Default App">
					<IconButton icon={ExternalLink} label="Open in Default App" onclick={openExternally} />
				</Hideable>
			{/if}
		</div>
	</HideableGroup>

	{#if editing}
		<PdfEditBar {model} {selection} {current} />
	{:else if model.editError && model.pdf}
		<p class="banner">{model.editError}</p>
	{/if}
	{#if notice}<p class="banner notice" role="status">{notice}</p>{/if}

	{#if model.error}
		<EmptyState title={model.converted ? 'Cannot show this Office file' : 'Cannot open this PDF'}>
			<p>{model.error}</p>
			<p><button type="button" class="link" onclick={openExternally}>Open in the default app</button></p>
		</EmptyState>
	{:else if model.converting}
		<EmptyState title="Converting with LibreOffice…">Office files are shown as PDFs. The first time takes a few seconds.</EmptyState>
	{:else if !model.pdf}
		<EmptyState title="Loading…" />
	{:else}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="pages" class:busy={model.busy} bind:this={scroller} bind:clientWidth={width} bind:clientHeight={height} onscroll={onScroll} onwheel={onWheel} onpointerdown={onPointerDown}>
			{#each sizes as size, index (index)}
				<div
					class="page-box"
					data-index={index}
					style:width="{size.w * scale}px"
					style:height="{size.h * scale}px"
					use:observe={index}
				>
					<div class="layers"></div>
					{#if editing || model.objects.length}
						<PdfPageOverlay {model} {index} {scale} {selection} {measurer} page={() => views.get(index)?.element} onnotice={showNotice} />
					{/if}
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.viewer {
		position: relative;
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		outline: none;
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
		height: 34px;
		padding: 0 8px;
		border-bottom: 1px solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.page {
		width: 40px;
		height: 22px;
		margin-left: 4px;
		padding: 0 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, transparent);
		color: inherit;
		text-align: right;
		font: inherit;
	}
	.muted {
		color: var(--cc-fg-muted);
		padding: 0 4px;
	}
	.title {
		max-width: 320px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.zoom {
		min-width: 42px;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
	.sep {
		width: 1px;
		height: 18px;
		margin: 0 6px;
		background: var(--cc-border);
	}
	.spacer {
		flex: 1;
	}
	.pages {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 12px 8px;
		background: var(--cc-bg-sunken, color-mix(in srgb, var(--cc-bg-editor) 85%, black));
	}
	.page-box {
		position: relative;
		margin: 0 auto 12px;
		background: white;
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.35);
		/* PDF.js layers size themselves with these (set by its own viewer). */
		--scale-round-x: 1px;
		--scale-round-y: 1px;
	}
	.layers {
		position: absolute;
		inset: 0;
	}
	.layers :global(canvas) {
		display: block;
	}
	.pages.busy {
		cursor: progress;
		opacity: 0.7;
	}
	.banner {
		margin: 0;
		padding: 6px 12px;
		border-bottom: 1px solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	/* Floats over the pages, so they do not move under the pointer. */
	.banner.notice {
		position: absolute;
		top: 84px;
		left: 50%;
		z-index: 10;
		transform: translateX(-50%);
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		color: var(--cc-fg);
		background: var(--cc-bg-elevated, var(--cc-bg-editor));
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.3);
		pointer-events: none;
	}
	.page-box :global(.annotationLayer) {
		z-index: 2;
	}
	/* Text layer: transparent text over the canvas for selection (PDF.js layout). */
	.page-box :global(.textLayer) {
		position: absolute;
		inset: 0;
		overflow: clip;
		line-height: 1;
		text-align: initial;
		opacity: 1;
		transform-origin: 0 0;
		caret-color: CanvasText;
		z-index: 0;
		--min-font-size: 1;
		--text-scale-factor: calc(var(--scale-factor) * var(--min-font-size));
		--min-font-size-inv: calc(1 / var(--min-font-size));
	}
	.page-box :global(.textLayer :is(span, br)) {
		position: absolute;
		color: transparent;
		white-space: pre;
		cursor: text;
		transform-origin: 0% 0%;
	}
	.page-box :global(.textLayer > :not(.markedContent)),
	.page-box :global(.textLayer .markedContent span:not(.markedContent)) {
		z-index: 1;
		--font-height: 0;
		font-size: calc(var(--text-scale-factor) * var(--font-height));
		--scale-x: 1;
		--rotate: 0deg;
		transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
	}
	.page-box :global(.textLayer .markedContent) {
		display: contents;
	}
	.page-box :global(.textLayer ::selection) {
		background: color-mix(in srgb, var(--cc-accent) 35%, transparent);
	}
	.link {
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		cursor: pointer;
		font: inherit;
	}
</style>
