<script lang="ts">
	import Camera from '@lucide/svelte/icons/camera';
	import Disc from '@lucide/svelte/icons/disc';
	import Download from '@lucide/svelte/icons/download';
	import FileText from '@lucide/svelte/icons/file-text';
	import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import Headphones from '@lucide/svelte/icons/headphones';
	import House from '@lucide/svelte/icons/house';
	import Image from '@lucide/svelte/icons/image';
	import Lock from '@lucide/svelte/icons/lock';
	import Monitor from '@lucide/svelte/icons/monitor';
	import Network from '@lucide/svelte/icons/network';
	import Usb from '@lucide/svelte/icons/usb';
	import Video from '@lucide/svelte/icons/video';
	import type { Component } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { canPickFolders, pickWebFolder } from '#lib/app/web-fs.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { isUnder, samePath } from '#lib/core/paths/paths.ts';
	import { openFolderWindow } from './index';
	import { formatSize } from './folder-path';
	import { androidStorage, loadPlaces, type Drive, type PlaceKind, type Places } from './places';
	import { filesState } from './state.svelte';

	let { panel: _panel }: PanelProps = $props();
	const app = getApp();
	let places = $state<Places>({ places: [], drives: [] });
	const storage = androidStorage();
	let granted = $state(storage?.granted() ?? true);

	const placeIcons: Record<PlaceKind, Component> = {
		home: House,
		desktop: Monitor,
		documents: FileText,
		downloads: Download,
		pictures: Image,
		music: Headphones,
		videos: Video,
		camera: Camera
	};
	const driveIcons: Record<Drive['kind'], Component> = { fixed: HardDrive, removable: Usb, network: Network, optical: Disc, other: HardDrive };

	async function reload() {
		places = await loadPlaces().catch(() => ({ places: [], drives: [] }));
	}

	/** Back from the system settings (Android): access may have been granted. */
	function recheck() {
		if (document.visibilityState !== 'visible') return;
		const now = storage?.granted() ?? true;
		if (now !== granted) {
			granted = now;
			void filesState.active?.refresh();
		}
		void reload();
	}

	$effect(() => {
		void reload();
		document.addEventListener('visibilitychange', recheck);
		window.addEventListener('focus', recheck);
		return () => {
			document.removeEventListener('visibilitychange', recheck);
			window.removeEventListener('focus', recheck);
		};
	});

	const current = $derived(filesState.active?.path);
	/** The place or drive that contains the shown folder most closely. */
	const activePath = $derived.by(() => {
		if (!current) return undefined;
		const all = [...places.places.map((p) => p.path), ...places.drives.map((d) => d.path), app.project.root ?? ''].filter(Boolean);
		return all
			.filter((p) => samePath(p, current) || isUnder(current, p))
			.sort((a, b) => b.length - a.length)[0];
	});

	const web = !isTauri();

	/** Web version: picks a real folder (Chrome and Edge) and shows it. */
	async function addFolder() {
		try {
			const path = await pickWebFolder();
			if (!path) return;
			await reload();
			openFolderWindow(app, path, false);
		} catch (error) {
			app.notifications.error('Could not open the folder', nativeErrorMessage(error));
		}
	}

	function open(path: string, event: MouseEvent) {
		openFolderWindow(app, path, event.ctrlKey || event.metaKey || event.button === 1);
	}
</script>

{#snippet entry(Icon: Component, name: string, path: string, detail?: string, used?: number)}
	<button
		type="button"
		class="place"
		class:active={activePath && samePath(activePath, path)}
		title={path}
		onclick={(e) => open(path, e)}
		onauxclick={(e) => e.button === 1 && open(path, e)}
	>
		<Icon size={16} aria-hidden="true" />
		<span class="text">
			<span class="name">{name}</span>
			{#if used !== undefined}
				<span class="bar" aria-hidden="true"><span class:full={used > 0.9} style:width="{Math.round(used * 100)}%"></span></span>
			{/if}
			{#if detail}<span class="detail">{detail}</span>{/if}
		</span>
	</button>
{/snippet}

<div class="places" aria-label="Places">
	{#if !granted}
		<div class="access">
			<Lock size={16} aria-hidden="true" />
			<p>CreaCore needs access to your files to show Download, Pictures and your other folders.</p>
			<button type="button" class="allow" onclick={() => storage?.request()}>Allow access</button>
		</div>
	{/if}

	{#if places.places.length}
		<section>
			<h3>Quick access</h3>
			{#each places.places as p (p.path)}
				{@render entry(placeIcons[p.kind] ?? House, p.name, p.path)}
			{/each}
		</section>
	{/if}

	{#if app.project.root}
		<section>
			<h3>Project</h3>
			{@render entry(FolderGit2, app.project.name ?? app.project.root, app.project.root)}
		</section>
	{/if}

	{#if places.drives.length}
		<section>
			<h3>{web ? 'Storage' : 'Drives'}</h3>
			{#each places.drives as d (d.path)}
				{@const used = d.total ? 1 - (d.free ?? 0) / d.total : undefined}
				{@render entry(d.kind === 'other' && web ? FolderOpen : (driveIcons[d.kind] ?? HardDrive), d.name, d.path, d.total ? `${formatSize(d.free ?? 0)} free of ${formatSize(d.total)}` : undefined, used)}
			{/each}
		</section>
	{/if}

	{#if web && canPickFolders()}
		<button type="button" class="place add" onclick={addFolder}>
			<FolderOpen size={16} aria-hidden="true" />
			<span class="text"><span class="name">Open a Folder...</span></span>
		</button>
	{/if}
</div>

<style>
	.places {
		height: 100%;
		overflow-y: auto;
		padding: var(--cc-space-2) 0;
		font-size: var(--cc-font-size-md);
	}
	section + section {
		margin-top: var(--cc-space-3);
	}
	h3 {
		margin: 0;
		padding: var(--cc-space-1) var(--cc-space-3);
		font-size: var(--cc-font-size-sm);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--cc-fg-muted);
	}
	.place {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		width: 100%;
		min-height: 28px;
		padding: 4px var(--cc-space-3);
		border: none;
		background: none;
		color: var(--cc-fg);
		text-align: left;
		cursor: pointer;
	}
	.place.add {
		margin-top: var(--cc-space-2);
		color: var(--cc-fg-muted);
	}
	.place:hover {
		background: var(--cc-bg-hover);
	}
	.place.active {
		background: var(--cc-bg-selected);
		color: var(--cc-fg);
	}
	.place :global(svg) {
		flex: none;
		color: var(--cc-fg-muted);
	}
	.place.active :global(svg) {
		color: var(--cc-accent);
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
		flex: 1;
	}
	.name,
	.detail {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.detail {
		font-size: var(--cc-font-size-sm);
		color: var(--cc-fg-muted);
	}
	.bar {
		display: block;
		height: 5px;
		border-radius: 3px;
		background: color-mix(in srgb, var(--cc-fg) 12%, transparent);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--cc-accent);
	}
	.bar span.full {
		background: var(--cc-danger);
	}
	.access {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: var(--cc-space-2);
		margin: 0 var(--cc-space-2) var(--cc-space-3);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-radius: var(--cc-radius-md);
		background: color-mix(in srgb, var(--cc-accent) 12%, transparent);
	}
	.access p {
		margin: 0;
		font-size: var(--cc-font-size-sm);
	}
	.allow {
		grid-column: 1 / -1;
		padding: 6px 10px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
		cursor: pointer;
	}
	/* Touch: bigger targets. */
	@media (pointer: coarse) {
		.place {
			min-height: 44px;
		}
	}
</style>
