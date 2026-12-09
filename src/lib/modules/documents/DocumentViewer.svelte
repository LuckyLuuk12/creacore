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
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { loadPdfJs, type DocumentModel } from './document-model.svelte';

	/**
	 * PDF viewer (PDF.js); Office files arrive here as PDFs converted by
	 * LibreOffice. Pages render lazily as they scroll into view, at the
	 * screen's pixel density, with a text layer for selecting and copying.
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
		rendered: number;
		task?: RenderTask;
		visible: boolean;
	}
	const views = new Map<number, PageView>();
	let observer: IntersectionObserver | undefined;

	$effect(() => {
		void model.load();
	});

	// Page sizes: the first page right away, the rest in the background.
	$effect(() => {
		const pdf = model.pdf;
		if (!pdf) return;
		let cancelled = false;
		untrack(() => (sizes = []));
		void (async () => {
			const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
			if (cancelled) return;
			sizes = Array.from({ length: pdf.numPages }, () => ({ w: first.width, h: first.height }));
			for (let i = 2; i <= pdf.numPages && !cancelled; i++) {
				const v = (await pdf.getPage(i)).getViewport({ scale: 1 });
				if (v.width !== first.width || v.height !== first.height) sizes[i - 1] = { w: v.width, h: v.height };
			}
		})();
		return () => (cancelled = true);
	});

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
	$effect(() => {
		const s = scale;
		untrack(() => {
			for (const [index, view] of views) if (view.visible && view.rendered !== s) void render(index, view);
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
		view.task?.cancel();
		view.rendered = target;
		let page: PDFPageProxy;
		try {
			page = await pdf.getPage(index + 1);
		} catch {
			return;
		}
		if (view.rendered !== target) return;
		const viewport = page.getViewport({ scale: target });
		const ratio = window.devicePixelRatio || 1;
		const canvas = document.createElement('canvas');
		canvas.width = Math.floor(viewport.width * ratio);
		canvas.height = Math.floor(viewport.height * ratio);
		canvas.style.width = `${viewport.width}px`;
		canvas.style.height = `${viewport.height}px`;
		const task = page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
		view.task = task;
		try {
			await task.promise;
		} catch {
			return; // Cancelled by a newer render.
		}
		if (view.rendered !== target) return;
		const text = document.createElement('div');
		text.className = 'textLayer';
		const lib = await loadPdfJs();
		view.element.replaceChildren(canvas, text);
		view.element.style.setProperty('--scale-factor', String(target));
		try {
			await new lib.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport }).render();
		} catch {
			// The page stays viewable without selectable text.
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
					if (view.visible && view.rendered !== scale) void render(i, view);
				}
			},
			{ root: scroller, rootMargin: '600px 0px' }
		);
		const view: PageView = { element, rendered: 0, visible: false };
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

	function onKey(event: KeyboardEvent) {
		if (!(event.ctrlKey || event.metaKey)) return;
		if (event.key === '=' || event.key === '+') step(1);
		else if (event.key === '-') step(-1);
		else if (event.key === '0') fit = 'width';
		else return;
		event.preventDefault();
	}

	async function openExternally() {
		try {
			await app.commands.execute('file.openInDefaultApp', model.path);
		} catch (error) {
			app.reportError(error, 'Could not open the file');
		}
	}

	onDestroy(() => observer?.disconnect());
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions: the page area scrolls and zooms with the keyboard -->
<div class="viewer" onkeydown={onKey} tabindex="0" role="document" aria-label={editor.document.title}>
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
			<span class="spacer"></span>
			<Hideable id="documents.title" label="Document Title">
				{#if model.title}<span class="muted title" title={model.title}>{model.title}</span>{/if}
			</Hideable>
			<Hideable id="documents.reload" label="Reload">
				<IconButton icon={RefreshCw} label="Reload" onclick={() => model.reload()} />
			</Hideable>
			<Hideable id="documents.openExternally" label="Open in Default App">
				<IconButton icon={ExternalLink} label="Open in Default App" onclick={openExternally} />
			</Hideable>
		</div>
	</HideableGroup>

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
		<div class="pages" bind:this={scroller} bind:clientWidth={width} bind:clientHeight={height} onscroll={onScroll} onwheel={onWheel}>
			{#each sizes as size, index (index)}
				<div
					class="page-box"
					data-index={index}
					style:width="{size.w * scale}px"
					style:height="{size.h * scale}px"
					use:observe={index}
				></div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.viewer {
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
	}
	.page-box :global(canvas) {
		display: block;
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
