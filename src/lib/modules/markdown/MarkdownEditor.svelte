<script lang="ts" module>
	export type ViewMode = 'source' | 'split' | 'preview';
	/** Each open document remembers its mode while the app runs. */
	const modes = new Map<string, ViewMode>();
</script>

<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { openInDefaultApp } from '#lib/app/native-project.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import { codeView } from '#lib/modules/text-files/code/views.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import TextFileEditor from '#lib/modules/text-files/TextFileEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import Code from '@lucide/svelte/icons/code';
	import Columns from '@lucide/svelte/icons/columns-2';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { onDestroy, untrack } from 'svelte';
	import HtmlPreview from './HtmlPreview.svelte';
	import MarkdownPreview from './MarkdownPreview.svelte';

	/**
	 * Markdown and HTML files: the code editor (Source), a rendered view
	 * (Preview), or both side by side with the preview following the source
	 * as it is typed and scrolled (Split).
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const html = $derived(editor.document.typeId === 'markdown.html');

	const defaultMode = () => (app.settings.get(html ? 'markdown.htmlDefaultView' : 'markdown.defaultView') as ViewMode | undefined) ?? (html ? 'split' : 'preview');
	let mode = $state<ViewMode>(untrack(() => modes.get(editor.document.id) ?? defaultMode()));
	$effect(() => {
		modes.set(editor.document.id, mode);
	});

	// Something wants to show a line of the source (a search result, a definition).
	$effect(() => {
		if (!model.showSource) return;
		model.showSource = false;
		if (mode === 'preview') mode = 'source';
	});

	const breaks = $derived(app.settings.get('markdown.lineBreaks') !== false);
	const showProperties = $derived(app.settings.get('markdown.showProperties') !== false);
	let reloadKey = $state(0);
	let sourceLine = $state<number>();

	// ---- writing from the preview (checkboxes, Meta Bind) -------------------------

	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	function write(next: string) {
		if (model.readOnly || next === model.text) return;
		model.text = next;
		editor.document.dirty = true;
		app.documents.notifyContentChanged(editor.document);
		// Obsidian saves these changes by itself; so does CreaCore unless turned off.
		if (editor.document.resource && app.settings.get('markdown.saveInputChanges') !== false) {
			clearTimeout(saveTimer);
			saveTimer = setTimeout(() => {
				app.documents.save(editor.document.id).catch((error) => app.reportError(error, `Could not save "${editor.document.title}"`));
			}, 700);
		}
	}
	onDestroy(() => clearTimeout(saveTimer));

	// ---- the preview follows the source in split mode -----------------------------

	$effect(() => {
		if (mode !== 'split' || html) return;
		let detach: (() => void) | undefined;
		let tries = 0;
		// The code view appears once the editor has mounted.
		const attach = () => {
			const view = codeView(editor.viewId);
			if (!view) {
				if (tries++ < 40) timer = setTimeout(attach, 50);
				return;
			}
			const onscroll = () => {
				const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
				sourceLine = view.state.doc.lineAt(block.from).number - 1;
			};
			view.scrollDOM.addEventListener('scroll', onscroll, { passive: true });
			detach = () => view.scrollDOM.removeEventListener('scroll', onscroll);
		};
		let timer = setTimeout(attach, 0);
		return () => {
			clearTimeout(timer);
			detach?.();
		};
	});

	// ---- split size ---------------------------------------------------------------

	let body = $state<HTMLDivElement>();
	let split = $state(0.5);
	function resize(event: PointerEvent) {
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const box = body!.getBoundingClientRect();
		const move = (e: PointerEvent) => (split = Math.min(0.85, Math.max(0.15, (e.clientX - box.left) / box.width)));
		const up = () => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', up);
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', up);
	}

	const MODES: { id: ViewMode; label: string; icon: typeof Code }[] = [
		{ id: 'source', label: 'Source', icon: Code },
		{ id: 'split', label: 'Source and Preview', icon: Columns },
		{ id: 'preview', label: 'Preview', icon: BookOpen }
	];
</script>

<div class="markdown-editor">
	<HideableGroup group="markdown.toolbar" label="Markdown Toolbar">
		<div class="toolbar">
			<Hideable id="markdown.modes" label="View Modes">
				<span class="modes">
					{#each MODES as m (m.id)}
						<IconButton icon={m.icon} size={15} label={m.label} active={mode === m.id} onclick={() => (mode = m.id)} />
					{/each}
				</span>
			</Hideable>
			{#if html}
				<Hideable id="markdown.reload" label="Reload">
					<IconButton icon={RotateCw} size={15} label="Reload Page" onclick={() => reloadKey++} />
				</Hideable>
				{#if editor.document.resource}
					<Hideable id="markdown.openInBrowser" label="Open in Browser">
						<IconButton
							icon={ExternalLink}
							size={15}
							label="Open Saved File in Browser"
							onclick={() => openInDefaultApp(editor.document.resource!).catch((e) => app.reportError(e, 'Could not open the browser'))}
						/>
					</Hideable>
				{/if}
			{/if}
			<span class="grow"></span>
			<Hideable id="markdown.hint" label="Hint">
				<span class="hint">{mode === 'preview' ? (html ? 'Page preview' : 'Reading view') : mode === 'split' ? 'Preview updates as you type' : 'Source'}</span>
			</Hideable>
		</div>
	</HideableGroup>

	<div class="body" bind:this={body} style:--split="{split * 100}%">
		<div class="source" class:hidden={mode === 'preview'} class:half={mode === 'split'}>
			<TextFileEditor {editor} />
		</div>
		{#if mode === 'split'}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="divider" onpointerdown={resize}></div>
		{/if}
		{#if mode !== 'source'}
			<div class="preview">
				{#if html}
					<HtmlPreview text={model.text} path={editor.document.resource} {reloadKey} />
				{:else}
					<MarkdownPreview
						text={model.text}
						path={editor.document.resource}
						readOnly={model.readOnly}
						onwrite={write}
						line={mode === 'split' ? sourceLine : undefined}
						{breaks}
						{showProperties}
					/>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.markdown-editor {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--cc-bg-editor);
	}

	.toolbar {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 32px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-muted);
	}

	.modes {
		display: inline-flex;
		gap: 2px;
	}

	.grow {
		flex: 1;
	}

	.hint {
		color: var(--cc-fg-subtle);
	}

	.body {
		flex: 1;
		min-height: 0;
		display: flex;
	}

	.source {
		flex: 1;
		min-width: 0;
		min-height: 0;
	}

	.source.half {
		flex: none;
		width: var(--split);
	}

	.source.hidden {
		display: none;
	}

	.divider {
		width: 5px;
		margin-left: -2px;
		flex: none;
		cursor: ew-resize;
		border-left: var(--cc-border-width) solid var(--cc-border);
	}

	.divider:hover {
		background: color-mix(in srgb, var(--cc-accent) 40%, transparent);
	}

	.preview {
		flex: 1;
		min-width: 0;
		min-height: 0;
	}
</style>
