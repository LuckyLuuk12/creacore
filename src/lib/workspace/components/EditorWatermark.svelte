<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { samePath } from '#lib/core/paths/paths.ts';
	import FolderRow from './FolderRow.svelte';

	// Shown in the editor area when no documents are open.
	const app = getApp();
	const hints = [
		{ command: 'workbench.showCommands', label: 'Show All Commands' },
		{ command: 'workbench.quickOpen', label: 'Go to File' },
		{ command: 'workspace.openFolder', label: 'Open Folder' },
		{ command: 'scratch.new', label: 'New Scratch Buffer' },
		{ command: 'preferences.openSettings', label: 'Open Settings' }
	];

	const favorites = $derived(app.project.favorites);
	// Starred folders are listed on the right, so the recent list leaves them out.
	const recent = $derived(app.project.recent.filter((r) => !favorites.some((f) => samePath(f, r))));
	const hasLists = $derived(recent.length > 0 || favorites.length > 0);
</script>

<div class="watermark" class:lists={hasLists}>
	<div class="intro">
		<div class="logo" aria-hidden="true">CreaCore</div>
		<dl>
			{#each hints.filter((h) => app.commands.isAvailable(h.command)) as hint (hint.command)}
				<dt>{hint.label}</dt>
				<dd><kbd>{app.keybindings.labelFor(hint.command) ?? 'unbound'}</kbd></dd>
			{/each}
		</dl>
	</div>

	{#if hasLists}
		<div class="columns">
			<section aria-label="Recent folders">
				<h2>Recent</h2>
				{#if recent.length}
					<ul class="list">
						{#each recent as folder (folder)}
							<FolderRow {folder} />
						{/each}
					</ul>
				{:else}
					<p class="muted">Folders you open appear here.</p>
				{/if}
			</section>
			<section aria-label="Favourite folders">
				<h2>Favourites</h2>
				{#if favorites.length}
					<ul class="list">
						{#each favorites as folder (folder)}
							<FolderRow {folder} removable={false} />
						{/each}
					</ul>
				{:else}
					<p class="muted">Star a recent folder to keep it here.</p>
				{/if}
			</section>
		</div>
	{/if}
</div>

<style>
	.watermark {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-6);
		height: 100%;
		padding: var(--cc-space-6);
		box-sizing: border-box;
		overflow: hidden;
		background: var(--cc-bg-editor);
		color: var(--cc-fg-subtle);
		container-type: size;
	}
	.watermark.lists {
		justify-content: flex-start;
	}
	.intro {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--cc-space-5);
		flex: none;
	}
	.logo {
		font-size: 42px;
		font-weight: var(--cc-font-weight-semibold);
		letter-spacing: -0.02em;
		color: var(--cc-border-strong);
	}
	dl {
		display: grid;
		grid-template-columns: auto auto;
		gap: var(--cc-space-2) var(--cc-space-5);
		margin: 0;
		font-size: var(--cc-font-size-sm);
	}
	dt {
		text-align: right;
	}
	dd {
		margin: 0;
	}
	/* Recent on the left takes the rest of the height and scrolls; favourites on the right. */
	.columns {
		display: grid;
		grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		gap: var(--cc-space-6);
		flex: 1;
		width: 100%;
		max-width: 900px;
		min-height: 0;
	}
	section {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	h2 {
		margin: 0 0 var(--cc-space-2);
		padding: 0 var(--cc-space-2);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		font-weight: var(--cc-font-weight-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.list {
		flex: 1;
		min-height: 0;
		margin: 0;
		padding: 0;
		list-style: none;
		overflow-y: auto;
	}
	.muted {
		margin: 0;
		padding: 0 var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
	}
	/* Small editor areas: the shortcuts give way to the lists, then the logo. */
	@container (max-height: 520px) {
		.watermark.lists dl {
			display: none;
		}
	}
	@container (max-height: 300px) {
		.watermark.lists .intro {
			display: none;
		}
	}
	/* Narrow: one column, favourites first. */
	@container (max-width: 560px) {
		.columns {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto minmax(0, 1fr);
		}
		.columns section:last-child {
			order: -1;
			max-height: 40%;
		}
	}
</style>
