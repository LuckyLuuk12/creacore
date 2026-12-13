<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { Component } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { basename, stem } from '#lib/core/paths/paths.ts';
	import Box from '@lucide/svelte/icons/box';
	import Camera from '@lucide/svelte/icons/camera';
	import Copy from '@lucide/svelte/icons/copy';
	import Crosshair from '@lucide/svelte/icons/crosshair';
	import FileOutput from '@lucide/svelte/icons/file-output';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import Grid from '@lucide/svelte/icons/grid-3x3';
	import Image from '@lucide/svelte/icons/image';
	import Magnet from '@lucide/svelte/icons/magnet';
	import Maximize from '@lucide/svelte/icons/maximize';
	import MousePointer from '@lucide/svelte/icons/mouse-pointer-2';
	import Move from '@lucide/svelte/icons/move';
	import PanelLeft from '@lucide/svelte/icons/panel-left';
	import PanelRight from '@lucide/svelte/icons/panel-right';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Plus from '@lucide/svelte/icons/plus';
	import Redo from '@lucide/svelte/icons/redo-2';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import Scaling from '@lucide/svelte/icons/scaling';
	import SkipBack from '@lucide/svelte/icons/skip-back';
	import Sun from '@lucide/svelte/icons/sun';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Undo from '@lucide/svelte/icons/undo-2';
	import View from '@lucide/svelte/icons/view';
	import { animationLength, animationTime } from './format/animation';
	import type { ModelFormat } from './format/types';
	import { saveFile } from './files';
	import type { BlockModel } from './model.svelte';
	import Outliner from './panels/Outliner.svelte';
	import Properties from './panels/Properties.svelte';
	import Textures from './panels/Textures.svelte';
	import UvEditor from './panels/UvEditor.svelte';
	import Viewport, { type Tool, type ViewName, type ViewportApi } from './scene/Viewport.svelte';
	import { blockbenchView } from './view.svelte';

	/** Blockbench-style model editor: outliner and textures on the left, the 3D view, settings and UV on the right. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as BlockModel);
	const view = blockbenchView;

	let tool = $state<Tool>('move');
	let api = $state<ViewportApi>();
	let texture = $state<string>();
	let left = $state(true);
	let right = $state(true);
	let exporting = $state(false);
	let exportMenu = $state(false);

	onMount(() => void model.load());

	// Animations
	let animationId = $state<string>();
	let playing = $state(false);
	let time = $state(0);
	let speed = $state(1);
	const animations = $derived(model.data?.animations ?? []);
	const animation = $derived(animations.find((a) => a.uuid === animationId));
	const length = $derived(animation ? animationLength(animation) : 0);
	const shownTime = $derived(animation ? animationTime(animation, time) : 0);
	let raf = 0;
	let last = 0;
	function tick(now: number) {
		const dt = last ? (now - last) / 1000 : 0;
		last = now;
		time += dt * speed;
		if (animation && animation.loop !== 'loop' && time >= length) {
			time = length;
			playing = false;
		}
		if (playing) raf = requestAnimationFrame(tick);
	}
	function togglePlay() {
		if (!animation) animationId = animations[0]?.uuid;
		playing = !playing;
		if (playing) {
			if (animation && animation.loop !== 'loop' && time >= length) time = 0;
			last = 0;
			raf = requestAnimationFrame(tick);
		} else cancelAnimationFrame(raf);
	}
	onDestroy(() => cancelAnimationFrame(raf));

	const TOOLS: { id: Tool; label: string; icon: Component; key: string }[] = [
		{ id: 'select', label: 'Select', icon: MousePointer, key: 'Q' },
		{ id: 'move', label: 'Move', icon: Move, key: 'V' },
		{ id: 'resize', label: 'Resize', icon: Scaling, key: 'S' },
		{ id: 'rotate', label: 'Rotate', icon: RotateCw, key: 'R' },
		{ id: 'pivot', label: 'Move Pivot', icon: Crosshair, key: 'P' }
	];
	const VIEWS: { id: ViewName; label: string; key: string }[] = [
		{ id: 'front', label: 'Front', key: '1' },
		{ id: 'back', label: 'Back', key: '2' },
		{ id: 'left', label: 'Left', key: '3' },
		{ id: 'right', label: 'Right', key: '4' },
		{ id: 'top', label: 'Top', key: '5' },
		{ id: 'bottom', label: 'Bottom', key: '6' },
		{ id: 'iso', label: 'Angled', key: '0' }
	];

	function inField(target: EventTarget | null) {
		return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
	}

	function onKey(event: KeyboardEvent) {
		if (inField(event.target) || !model.data) return;
		const mod = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		if (mod && key === 'd') model.duplicate();
		else if (mod && key === 'g') model.groupSelection();
		else if (mod && key === 'a') model.selection = [...Object.keys(model.data.elements)];
		else if (mod) return;
		else if (event.key === 'Delete' || event.key === 'Backspace') model.remove();
		else if (event.key === 'Escape') model.selection = [];
		else if (key === 'f') api?.frame();
		else if (key === 'o') view.orthographic = !view.orthographic;
		else if (key === 'z' && !event.shiftKey) view.wireframe = !view.wireframe;
		else if (key === ' ' && animations.length) togglePlay();
		else if (TOOLS.some((t) => t.key.toLowerCase() === key)) tool = TOOLS.find((t) => t.key.toLowerCase() === key)!.id;
		else if (VIEWS.some((v) => v.key === key)) api?.setView(VIEWS.find((v) => v.key === key)!.id);
		else return;
		event.preventDefault();
	}

	// Exports
	const FORMATS: { id: ModelFormat | 'gltf' | 'jpm'; label: string; ext: string }[] = [
		{ id: 'bbmodel', label: 'Blockbench Project (.bbmodel)', ext: 'bbmodel' },
		{ id: 'java', label: 'Java Block/Item Model (.json)', ext: 'json' },
		{ id: 'bedrock', label: 'Bedrock Geometry (.geo.json)', ext: 'geo.json' },
		{ id: 'optifine', label: 'OptiFine Entity Model (.jem)', ext: 'jem' },
		{ id: 'jpm', label: 'OptiFine Part Model (.jpm)', ext: 'jpm' },
		{ id: 'gltf', label: 'glTF Binary (.glb)', ext: 'glb' }
	];

	async function exportModel(format: (typeof FORMATS)[number]) {
		exportMenu = false;
		const name = `${stem(basename(model.path)).replace(/\.geo$/, '')}.${format.ext}`;
		try {
			let path: string | undefined;
			let warnings: string[] = [];
			if (format.id === 'gltf') {
				const bytes = await api!.exportGltf();
				path = await saveFile('Export glTF', name, { name: 'glTF Binary', extensions: ['glb'] }, new Blob([bytes], { type: 'model/gltf-binary' }));
			} else {
				const encoded = format.id === 'jpm' ? model.encode('optifine', true) : model.encode(format.id, false);
				warnings = encoded.warnings;
				path = await saveFile('Export Model', name, { name: format.label, extensions: [format.ext.split('.').pop()!] }, `${encoded.text}\n`);
			}
			if (path) app.notifications.info(`Exported "${basename(path)}"${warnings.length ? `. ${warnings.join(' ')}` : ''}`);
		} catch (error) {
			app.reportError(error, 'Could not export the model');
		}
	}

	// Image export
	let imgWidth = $state(1024);
	let imgHeight = $state(1024);
	let crop = $state(true);
	let padding = $state(8);
	let preview = $state<string>();
	let lockRatio = $state(true);

	function openExport() {
		exporting = !exporting;
		exportMenu = false;
		if (exporting && api) {
			const { width, height } = api.size();
			imgWidth = Math.round(width * 2);
			imgHeight = Math.round(height * 2);
			void renderPreview();
		}
	}

	function setSize(w: number, h: number) {
		imgWidth = Math.max(16, Math.min(8192, Math.round(w)));
		imgHeight = Math.max(16, Math.min(8192, Math.round(h)));
		void renderPreview();
	}

	async function renderPreview() {
		if (!api) return;
		const s = Math.min(1, 320 / Math.max(imgWidth, imgHeight));
		const blob = await api.renderImage(Math.max(1, Math.round(imgWidth * s)), Math.max(1, Math.round(imgHeight * s)), crop, Math.round(padding * s));
		if (preview) URL.revokeObjectURL(preview);
		preview = URL.createObjectURL(blob);
	}

	async function saveImage() {
		try {
			const blob = await api!.renderImage(imgWidth, imgHeight, crop, padding);
			const path = await saveFile('Save Image', `${stem(basename(model.path)).replace(/\.geo$/, '')}.png`, { name: 'PNG Image', extensions: ['png'] }, blob);
			if (path) app.notifications.info(`Saved "${basename(path)}"`);
		} catch (error) {
			app.reportError(error, 'Could not save the image');
		}
	}

	async function copyImage() {
		try {
			const blob = await api!.renderImage(imgWidth, imgHeight, crop, padding);
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
			app.notifications.info('Image copied');
		} catch (error) {
			app.reportError(error, 'Could not copy the image');
		}
	}
	onDestroy(() => preview && URL.revokeObjectURL(preview));
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="model-editor" tabindex="0" role="application" aria-label={editor.document.title} onkeydown={onKey}>
	<HideableGroup group="blockbench.toolbar" label="Model Toolbar">
		<div class="toolbar" role="toolbar" aria-label="Model tools">
			<IconButton icon={PanelLeft} label="Outliner and Textures" size={15} active={left} onclick={() => (left = !left)} />
			<span class="sep"></span>
			<Hideable id="blockbench.undo" label="Undo and Redo">
				<IconButton icon={Undo} label={model.undoLabel ? `Undo ${model.undoLabel}` : 'Undo'} shortcut="Ctrl+Z" size={15} disabled={!model.canUndo} onclick={() => model.undo()} />
				<IconButton icon={Redo} label={model.redoLabel ? `Redo ${model.redoLabel}` : 'Redo'} shortcut="Ctrl+Y" size={15} disabled={!model.canRedo} onclick={() => model.redo()} />
			</Hideable>
			<span class="sep"></span>
			<Hideable id="blockbench.tools" label="Tools">
				{#each TOOLS as t (t.id)}
					<IconButton icon={t.icon} label={t.label} shortcut={t.key} size={15} active={tool === t.id} onclick={() => (tool = t.id)} />
				{/each}
				<IconButton icon={Magnet} label="Snap to Grid" size={15} active={view.snap} onclick={() => (view.snap = !view.snap)} />
			</Hideable>
			<span class="sep"></span>
			<Hideable id="blockbench.edit" label="Add and Delete">
				<IconButton icon={Plus} label="Add Cube" size={15} onclick={() => model.addCube()} />
				<IconButton icon={FolderPlus} label="Add Group" shortcut="Ctrl+G groups the selection" size={15} onclick={() => (model.selection.length > 1 ? model.groupSelection() : model.addGroup())} />
				<IconButton icon={Copy} label="Duplicate" shortcut="Ctrl+D" size={15} disabled={!model.selection.length} onclick={() => model.duplicate()} />
				<IconButton icon={Trash} label="Delete" shortcut="Del" size={15} disabled={!model.selection.length} onclick={() => model.remove()} />
			</Hideable>
			<span class="sep"></span>
			<Hideable id="blockbench.view" label="View Options">
				<select class="views" aria-label="View from" onchange={(e) => (api?.setView(e.currentTarget.value as ViewName), (e.currentTarget.value = ''))}>
					<option value="">View…</option>
					{#each VIEWS as v (v.id)}<option value={v.id}>{v.label} ({v.key})</option>{/each}
				</select>
				<IconButton icon={Maximize} label="Fit Model in View" shortcut="F" size={15} onclick={() => api?.frame()} />
				<IconButton icon={View} label="Orthographic (no perspective)" shortcut="O" size={15} active={view.orthographic} onclick={() => (view.orthographic = !view.orthographic)} />
				<IconButton icon={Grid} label="Grid" size={15} active={view.grid} onclick={() => (view.grid = !view.grid)} />
				<IconButton icon={Image} label="Textures" size={15} active={view.textures} onclick={() => (view.textures = !view.textures)} />
				<IconButton icon={Sun} label="Shading" size={15} active={view.shading} onclick={() => (view.shading = !view.shading)} />
				<IconButton icon={Box} label="Wireframe" shortcut="Z" size={15} active={view.wireframe} onclick={() => (view.wireframe = !view.wireframe)} />
			</Hideable>
			<span class="spacer"></span>
			<Hideable id="blockbench.export" label="Export">
				<IconButton icon={Camera} label="Export as Image…" size={15} active={exporting} disabled={!model.data} onclick={openExport} />
				<span class="menu-anchor">
					<IconButton icon={FileOutput} label="Export Model As…" size={15} active={exportMenu} disabled={!model.data} onclick={() => ((exportMenu = !exportMenu), (exporting = false))} />
					{#if exportMenu}
						<div class="menu" role="menu">
							{#each FORMATS as f (f.id)}
								<button type="button" role="menuitem" onclick={() => exportModel(f)}>{f.label}</button>
							{/each}
						</div>
					{/if}
				</span>
			</Hideable>
			<span class="sep"></span>
			<IconButton icon={PanelRight} label="Properties and UV" size={15} active={right} onclick={() => (right = !right)} />
		</div>
	</HideableGroup>

	{#if model.error}
		<div class="message error">
			<p>This model could not be opened.</p>
			<p class="detail">{model.error}</p>
		</div>
	{:else if !model.data}
		<div class="message">Loading model…</div>
	{:else}
		<div class="body">
			{#if left}
				<aside class="side left">
					<Outliner {model} />
					<Textures {model} bind:selected={texture} />
				</aside>
			{/if}
			<div class="center">
				<div class="stage">
					<Viewport {model} {view} {tool} {animation} time={shownTime} bind:api />
					<span class="badge">{model.data.format === 'java' ? 'Java' : model.data.format === 'bedrock' ? 'Bedrock' : model.data.format === 'optifine' ? (model.data.modelFormat === 'optifine_part' ? 'OptiFine part' : 'OptiFine') : model.data.modelFormat.replace(/_/g, ' ')} · {tool === 'select' ? 'Select' : TOOLS.find((t) => t.id === tool)?.label}{view.orthographic ? ' · Orthographic' : ''}</span>
					{#if exporting}
						<div class="export" role="dialog" aria-label="Export as image">
							<div class="export-head">
								<strong>Export as Image</strong>
								<span class="muted">Transparent background, from the current view</span>
							</div>
							<div class="preview">
								{#if preview}<img src={preview} alt="Preview" />{/if}
							</div>
							<div class="row">
								<label>W <input type="number" min="16" max="8192" value={imgWidth} onchange={(e) => setSize(+e.currentTarget.value, lockRatio ? (+e.currentTarget.value * imgHeight) / imgWidth : imgHeight)} /></label>
								<label>H <input type="number" min="16" max="8192" value={imgHeight} onchange={(e) => setSize(lockRatio ? (+e.currentTarget.value * imgWidth) / imgHeight : imgWidth, +e.currentTarget.value)} /></label>
								<label class="check"><input type="checkbox" bind:checked={lockRatio} /> Keep ratio</label>
							</div>
							<div class="row presets">
								{#each [512, 1024, 2048, 4096] as s (s)}
									<button type="button" onclick={() => setSize(s, s)}>{s}²</button>
								{/each}
								<button type="button" onclick={() => api && setSize(api.size().width, api.size().height)}>View</button>
								<button type="button" onclick={() => api && setSize(api.size().width * 4, api.size().height * 4)}>View ×4</button>
							</div>
							<div class="row">
								<label class="check"><input type="checkbox" bind:checked={crop} onchange={renderPreview} /> Crop to the model</label>
								{#if crop}<label>Margin <input type="number" min="0" max="512" bind:value={padding} onchange={renderPreview} /> px</label>{/if}
							</div>
							<div class="row end">
								<button type="button" onclick={renderPreview}>Refresh Preview</button>
								<button type="button" onclick={copyImage}>Copy</button>
								<button type="button" class="primary" onclick={saveImage}>Save PNG…</button>
								<button type="button" onclick={() => (exporting = false)}>Close</button>
							</div>
						</div>
					{/if}
				</div>
				{#if animations.length}
					<div class="animation" role="group" aria-label="Animation">
						<select aria-label="Animation" value={animationId ?? ''} onchange={(e) => ((animationId = e.currentTarget.value || undefined), (time = 0))}>
							<option value="">Rest pose</option>
							{#each animations as a (a.uuid)}<option value={a.uuid}>{a.name}</option>{/each}
						</select>
						<IconButton icon={playing ? Pause : Play} label={playing ? 'Pause' : 'Play'} shortcut="Space" size={15} onclick={togglePlay} />
						<IconButton icon={SkipBack} label="Back to Start" size={15} onclick={() => (time = 0)} />
						<input
							class="timeline"
							type="range"
							min="0"
							max={length || 1}
							step="0.01"
							value={shownTime}
							disabled={!animation}
							aria-label="Time"
							oninput={(e) => {
								time = +e.currentTarget.value;
								playing = false;
								cancelAnimationFrame(raf);
							}}
						/>
						<span class="time">{shownTime.toFixed(2)} / {length.toFixed(2)} s{animation ? ` · ${animation.loop}` : ''}</span>
						<select aria-label="Speed" bind:value={speed}>
							{#each [0.25, 0.5, 1, 2] as s (s)}<option value={s}>{s}×</option>{/each}
						</select>
					</div>
				{/if}
			</div>
			{#if right}
				<aside class="side right">
					<Properties {model} />
					<UvEditor {model} {texture} />
				</aside>
			{/if}
		</div>
	{/if}
</div>

<style>
	.model-editor {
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
		min-height: 34px;
		padding: 2px 6px;
		border-bottom: 1px solid var(--cc-border);
		overflow-x: auto;
		white-space: nowrap;
	}
	.sep {
		width: 1px;
		height: 18px;
		margin: 0 5px;
		background: var(--cc-border);
		flex: none;
	}
	.spacer {
		flex: 1;
	}
	.views,
	.animation select {
		height: 24px;
		padding: 0 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, var(--cc-bg-editor));
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-sm);
	}
	.menu-anchor {
		position: relative;
		display: inline-flex;
	}
	.menu {
		position: fixed;
		z-index: 50;
		display: flex;
		flex-direction: column;
		min-width: 240px;
		margin-top: 30px;
		transform: translateX(-210px);
		padding: 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-md, 6px);
		background: var(--cc-bg-elevated, var(--cc-bg-editor));
		box-shadow: 0 6px 20px rgb(0 0 0 / 0.35);
	}
	.menu button {
		padding: 6px 10px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.menu button:hover {
		background: var(--cc-bg-hover);
	}
	.body {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.side {
		display: flex;
		flex-direction: column;
		width: 250px;
		flex: none;
		min-height: 0;
		background: var(--cc-bg-panel);
	}
	.side.left {
		border-right: 1px solid var(--cc-border);
	}
	.side.right {
		width: 270px;
		border-left: 1px solid var(--cc-border);
		overflow: auto;
	}
	.center {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
	}
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		background: radial-gradient(circle at 50% 40%, color-mix(in srgb, var(--cc-bg-editor) 85%, #fff 15%), var(--cc-bg-editor));
	}
	.badge {
		position: absolute;
		left: 8px;
		bottom: 6px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		text-transform: capitalize;
		pointer-events: none;
	}
	.animation {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 8px;
		border-top: 1px solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.timeline {
		flex: 1;
		accent-color: var(--cc-accent);
	}
	.time {
		color: var(--cc-fg-muted);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.message {
		display: grid;
		place-content: center;
		flex: 1;
		gap: 4px;
		padding: 24px;
		color: var(--cc-fg-muted);
		text-align: center;
	}
	.message p {
		margin: 0;
	}
	.message.error p:first-child {
		color: var(--cc-fg);
	}
	.export {
		position: absolute;
		top: 10px;
		right: 10px;
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 8px;
		width: 340px;
		padding: 12px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-md, 6px);
		background: var(--cc-bg-elevated, var(--cc-bg-editor));
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.35);
		font-size: var(--cc-font-size-sm);
	}
	.export-head {
		display: flex;
		flex-direction: column;
	}
	.muted {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.preview {
		height: 180px;
		overflow: hidden;
		border: 1px solid var(--cc-border);
		background: repeating-conic-gradient(#8883 0 25%, transparent 0 50%) 0 0 / 14px 14px;
	}
	.preview img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.row.end {
		justify-content: flex-end;
	}
	.row label {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--cc-fg-muted);
	}
	.row input[type='number'] {
		width: 70px;
		height: 22px;
		padding: 0 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, var(--cc-bg-editor));
		color: var(--cc-fg);
		font: inherit;
	}
	.row button {
		height: 24px;
		padding: 0 10px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	.row button:hover {
		background: var(--cc-bg-hover);
	}
	.row button.primary {
		background: var(--cc-accent);
		border-color: var(--cc-accent);
		color: var(--cc-accent-fg, #fff);
	}
	.presets button {
		padding: 0 6px;
	}
	:global(.model-editor .check) {
		gap: 4px;
	}
</style>
