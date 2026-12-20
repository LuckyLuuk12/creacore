<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import { mediaUrl } from '#lib/app/media-url.ts';
	import DocumentIcon from '#lib/components/ui/DocumentIcon.svelte';
	import { basename, dirname, extname } from '#lib/core/paths/paths.ts';
	import { BackPriority, onBack } from '#lib/core/platform/back.ts';
	import { VIEWER_IMAGES } from '#lib/modules/files/media.ts';

	/**
	 * Open files on phones, as in a phone browser: the title bar names the
	 * open file and shows how many are open; the number opens them all as a
	 * grid of cards. With the "pages" setting the tab bar is hidden and back
	 * closes the open file and returns to the one before it.
	 */
	const app = getApp();
	const area = app.editorArea;
	const pages = $derived(app.settings.get('workbench.phoneTabs') !== 'tabs');
	const views = $derived(area.recentViewIds);
	const active = $derived(area.activeDocument);
	let open = $state(false);

	const documentOf = (viewId: string) => area.documentOfView(viewId);

	function show(viewId: string) {
		area.activate(viewId);
		app.workbench.showEditors();
		open = false;
	}

	function newTab() {
		open = false;
		app.workbench.showEditors();
		void app.run('workbench.newTab');
	}

	async function closeAll() {
		if (await area.closeAll()) open = false;
	}

	// Picture thumbnails, loaded once per file while the grid is open.
	let thumbs = $state<Record<string, string>>({});
	$effect(() => {
		if (!open) return;
		for (const id of views) {
			const path = documentOf(id)?.resource;
			if (!path || thumbs[path] || !VIEWER_IMAGES.includes(extname(path))) continue;
			mediaUrl(path).then(
				(url) => (thumbs = { ...thumbs, [path]: url }),
				() => {}
			);
		}
	});

	// Back: closes the grid; in pages mode, closes the open file and shows the one before it.
	$effect(() =>
		onBack(() => {
			if (open) {
				open = false;
				return true;
			}
			return pages && app.context.get('editorsShown') === true && area.goBack();
		}, BackPriority.view - 1)
	);
</script>

<button
	type="button"
	class="current"
	title={active?.resource ?? active?.title}
	onclick={() => (views.length ? app.workbench.showEditors() : undefined)}
>
	{#if active}
		<DocumentIcon document={active} size={18} />
		<span class="name">{active.title}{active.dirty ? ' •' : ''}</span>
	{:else}
		<span class="name muted">No open files</span>
	{/if}
</button>
<button type="button" class="count" aria-label="{views.length} open files, show all" title="Open files" onclick={() => (open = true)}>
	<span>{views.length > 99 ? '99+' : views.length}</span>
</button>

{#if open}
	<div class="sheet" role="dialog" aria-modal="true" aria-label="Open files">
		<header>
			<button type="button" class="icon" aria-label="Close" onclick={() => (open = false)}><X size={22} /></button>
			<h2>{views.length} open</h2>
			<button type="button" class="text" disabled={!views.length} onclick={closeAll}>Close All</button>
		</header>
		<div class="grid">
			{#each views as id (id)}
				{@const doc = documentOf(id)}
				{#if doc}
					<div class="card" class:active={id === area.activeViewId}>
						<button type="button" class="open" onclick={() => show(id)}>
							<span class="preview">
								{#if doc.resource && thumbs[doc.resource]}
									<img src={thumbs[doc.resource]} alt="" />
								{:else}
									<DocumentIcon document={doc} size={40} />
								{/if}
							</span>
							<span class="title">{doc.title}{doc.dirty ? ' •' : ''}</span>
							{#if doc.resource}<span class="where">{basename(dirname(doc.resource)) || dirname(doc.resource)}</span>{/if}
						</button>
						<button type="button" class="close" aria-label="Close {doc.title}" onclick={() => void area.closeView(id)}><X size={16} /></button>
					</div>
				{/if}
			{/each}
		</div>
		<footer>
			<button type="button" class="new" onclick={newTab}><Plus size={18} aria-hidden="true" /> New Tab</button>
		</footer>
	</div>
{/if}

<style>
	.current {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
		height: 40px;
		padding: 0 var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: 20px;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-md);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.count {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 40px;
		border: none;
		background: transparent;
		color: var(--cc-fg);
	}
	.count span {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 22px;
		height: 22px;
		padding: 0 3px;
		border: 2px solid currentColor;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 700;
	}
	.count:active,
	.current:active {
		background: var(--cc-bg-active);
	}

	.sheet {
		position: fixed;
		inset: 0;
		z-index: var(--cc-z-overlay);
		display: flex;
		flex-direction: column;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
		background: var(--cc-bg-app);
		color: var(--cc-fg);
		animation: rise 160ms cubic-bezier(0.2, 0.9, 0.3, 1);
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(12px);
		}
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-height: 52px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	h2 {
		flex: 1;
		margin: 0;
		font-size: 1.1rem;
		font-weight: 600;
	}
	.icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		border: none;
		border-radius: 50%;
		background: transparent;
		color: var(--cc-fg);
	}
	.text {
		height: 40px;
		padding: 0 var(--cc-space-3);
		border: none;
		border-radius: var(--cc-radius-md);
		background: transparent;
		color: var(--cc-accent);
		font-size: var(--cc-font-size-md);
		font-weight: 600;
	}
	.text:disabled {
		opacity: 0.4;
	}
	.grid {
		display: grid;
		flex: 1;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		grid-auto-rows: max-content;
		gap: 12px;
		overflow-y: auto;
		padding: 12px;
	}
	.card {
		position: relative;
		border: 2px solid var(--cc-border);
		border-radius: 12px;
		background: var(--cc-bg-panel);
		overflow: hidden;
	}
	.card.active {
		border-color: var(--cc-accent);
	}
	.open {
		display: flex;
		flex-direction: column;
		width: 100%;
		padding: 0 0 10px;
		border: none;
		background: transparent;
		color: var(--cc-fg);
		text-align: left;
	}
	.preview {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		aspect-ratio: 4 / 3;
		margin-bottom: 8px;
		background: var(--cc-bg-editor);
		overflow: hidden;
	}
	.preview img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.title,
	.where {
		padding: 0 10px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title {
		font-weight: 600;
	}
	.where {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.close {
		position: absolute;
		top: 6px;
		right: 6px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border: none;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.55);
		color: #fff;
	}
	footer {
		display: flex;
		justify-content: center;
		padding: 10px;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.new {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 44px;
		padding: 0 20px;
		border: none;
		border-radius: 22px;
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent, #fff);
		font-size: var(--cc-font-size-md);
		font-weight: 600;
	}
</style>
