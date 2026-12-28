<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import FilePlus from '@lucide/svelte/icons/file-plus-2';
	import { getApp } from '#lib/app/app-context.ts';
	import { samePath } from '#lib/core/paths/paths.ts';
	import FolderRow from './FolderRow.svelte';

	// Shown in the editor area when no documents are open: the two quickest
	// starts (a new image, a new text file) either side of a few shortcuts.
	const app = getApp();
	const hints = [
		{ command: 'workbench.showCommands', label: 'Show All Commands' },
		{ command: 'workbench.quickOpen', label: 'Go to File' },
		{ command: 'workspace.openFolder', label: 'Open Folder' },
		{ command: 'preferences.openSettings', label: 'Open Settings' }
	];
	const starts = [
		{ command: 'graphics.newImage', label: 'NEW IMG', kind: 'image', icon: ImagePlus, detail: 'Transparent PNG' },
		{ command: 'file.newTextFile', label: 'NEW TXT', kind: 'text', icon: FilePlus, detail: 'Empty text file' }
	] as const;
	const where = $derived(app.project.root ? t(`in ${app.project.name}`) : t('choose where on save'));

	const favorites = $derived(app.project.favorites);
	// Starred folders are listed on the right, so the recent list leaves them out.
	const recent = $derived(app.project.recent.filter((r) => !favorites.some((f) => samePath(f, r))));
	const hasLists = $derived(recent.length > 0 || favorites.length > 0);
</script>

{#snippet start(item: (typeof starts)[number])}
	{#if app.commands.isAvailable(item.command)}
		{@const Icon = item.icon}
		<button type="button" class="start {item.kind}" title="{item.detail}, {where}" onclick={() => app.run(item.command)}>
			<Icon size={64} strokeWidth={1.6} aria-hidden="true" />
			<span class="start-label">{item.label}</span>
			<span class="start-detail">{item.detail}<br />{where}</span>
		</button>
	{/if}
{/snippet}

<div class="watermark" class:lists={hasLists}>
	<HideableGroup group="watermark.hero" label="Empty Tab">
		<div class="hero">
			<Hideable id="watermark.newImage" label="NEW IMG">
				{@render start(starts[0])}
			</Hideable>
			<div class="intro">
				<div class="brand">
					<img src="/favicon.png" alt="" width="56" height="56" />
					<div class="logo" aria-hidden="true">CreaCore</div>
				</div>
				{#if !app.context.get('isMobile')}<Hideable id="watermark.shortcuts" label="Shortcuts">
					<dl>
						{#each hints.filter((h) => app.commands.isAvailable(h.command)) as hint (hint.command)}
							<dt>{hint.label}</dt>
							<dd><kbd>{app.keybindings.labelFor(hint.command) ?? 'unbound'}</kbd></dd>
						{/each}
					</dl>
				</Hideable>{/if}
			</div>
			<Hideable id="watermark.newText" label="NEW TXT">
				{@render start(starts[1])}
			</Hideable>
		</div>
	</HideableGroup>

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
	/* Three equal columns, as wide as the lists below: each start is as wide as the space between them. */
	.hero {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		align-items: center;
		gap: var(--cc-space-6);
		flex: none;
		width: 100%;
		max-width: 900px;
	}
	.intro {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--cc-space-5);
		flex: none;
	}
	.brand {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--cc-space-2);
	}
	.brand img {
		opacity: 0.9;
	}
	.logo {
		font-size: 42px;
		font-weight: var(--cc-font-weight-semibold);
		letter-spacing: -0.02em;
		background: var(--cc-brand-gradient);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	/* The two big starts: a colour each, so they are told apart at a glance. */
	.start {
		--from: var(--cc-new-image);
		--to: var(--cc-new-image-to);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-3);
		width: 100%;
		height: clamp(150px, 30cqh, 230px);
		padding: var(--cc-space-5);
		box-sizing: border-box;
		border: none;
		border-radius: 20px;
		background: linear-gradient(145deg, var(--from), var(--to));
		color: #fff;
		box-shadow: 0 10px 30px color-mix(in srgb, var(--to) 30%, transparent);
		cursor: pointer;
		transition:
			transform 120ms ease,
			box-shadow 120ms ease,
			filter 120ms ease;
	}
	.start.text {
		--from: var(--cc-new-text);
		--to: var(--cc-new-text-to);
	}
	.start:hover {
		transform: translateY(-3px);
		filter: brightness(1.08);
		box-shadow: 0 14px 36px color-mix(in srgb, var(--to) 45%, transparent);
	}
	.start:active {
		transform: translateY(0);
	}
	.start:focus-visible {
		outline: 3px solid var(--cc-focus-ring);
		outline-offset: 3px;
	}
	.start-label {
		font-size: clamp(20px, 2.6cqw, 30px);
		white-space: nowrap;
		font-weight: 800;
		letter-spacing: 0.04em;
	}
	.start-detail {
		font-size: var(--cc-font-size-sm);
		line-height: 1.35;
		text-align: center;
		opacity: 0.9;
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
		/* Same grid as the starts: favourites sit under NEW TXT, recent spans the rest. */
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
		gap: var(--cc-space-6);
		flex: none;
		width: 100%;
		max-width: 900px;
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
	/*
	 * The lists stop well above the bottom of the editor area (so the whole
	 * page stays centred), scroll, and fade out at their end. The padding
	 * under the last row lets it scroll clear of the fade.
	 */
	.list {
		--fade: 56px;
		max-height: clamp(96px, 32cqh, 360px);
		margin: 0;
		padding: 0 0 var(--fade);
		list-style: none;
		overflow-y: auto;
		-webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - var(--fade)), transparent);
		mask-image: linear-gradient(to bottom, #000 calc(100% - var(--fade)), transparent);
	}
	.muted {
		margin: 0;
		padding: 0 var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
	}
	/* Small editor areas: the shortcuts give way to the lists, then the logo. */
	@container (max-height: 620px) {
		.watermark.lists dl {
			display: none;
		}
	}
	@container (max-height: 420px) {
		.watermark.lists .intro {
			display: none;
		}
		.start {
			height: 120px;
		}
		.start-detail {
			display: none;
		}
	}
	/* Narrow: the starts sit side by side above the logo. */
	@container (max-width: 620px) {
		.hero {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: var(--cc-space-4);
		}
		.intro {
			order: -1;
			grid-column: 1 / -1;
		}
	}
	/* Narrow: one column, favourites first. */
	@container (max-width: 560px) {
		.columns {
			grid-template-columns: minmax(0, 1fr);
		}
		.columns section:last-child {
			order: -1;
		}
		.list {
			max-height: clamp(72px, 18cqh, 200px);
		}
	}
</style>
