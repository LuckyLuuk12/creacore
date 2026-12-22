<script lang="ts">
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Heart from '@lucide/svelte/icons/heart';
	import Plus from '@lucide/svelte/icons/plus';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import Pipette from '@lucide/svelte/icons/pipette';
	import Monitor from '@lucide/svelte/icons/monitor';
	import ColorPicker from './ColorPicker.svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import FileInput from '@lucide/svelte/icons/file-input';
	import FileOutput from '@lucide/svelte/icons/file-output';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { pickOpenPath, pickSavePath } from '#lib/app/native.ts';
	import { readText, writeText } from '#lib/app/native-project.ts';
	import { basename } from '#lib/core/paths/paths.ts';
	import { parsePalette, toGpl } from '../palettes';
	import { DEFAULT_COLORS, paintState } from '../paint-state.svelte';
	import { ImageModel } from '../image/image-model.svelte';
	import { cssColor, parseHex, toHex, type Palette } from '../image/raster';

	/**
	 * Colours for the image editor: the current primary and secondary colour,
	 * then collapsible palettes (default colours, favourites, colours found in
	 * the active image, custom colours). Left click picks the primary colour,
	 * right click the secondary one.
	 */
	let {}: PanelProps = $props();
	const app = getApp();
	const paint = $derived(paintState.current);
	const s = $derived(paint?.settings);

	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof ImageModel ? m : undefined;
	});

	// The palette of the active image, extracted again a moment after it changes.
	const PALETTE_SIZES = [8, 16, 32, 64];
	const paletteSize = $derived(s?.paletteSize ?? 16);
	let palette = $state.raw<Palette | undefined>(undefined);
	$effect(() => {
		const m = model;
		const size = paletteSize;
		void m?.revision;
		if (!m || !m.loaded || s?.collapsed.includes('image')) {
			palette = undefined;
			return;
		}
		const timer = setTimeout(() => (palette = m.palette(size)), 250);
		return () => clearTimeout(timer);
	});
	const found = $derived(palette?.colors ?? []);
	const shares = $derived(new Map(found.map((c) => [c.hex, c.share])));
	const percent = (share: number) => (share >= 0.1 ? `${Math.round(share * 100)}%` : share >= 0.001 ? `${(share * 100).toFixed(1)}%` : '<0.1%');
	const paletteNote = $derived.by(() => {
		if (!palette?.distinct) return '';
		const n = palette.distinct.toLocaleString();
		const about = palette.sampled ? 'about ' : '';
		return palette.merged ? `${found.length} main colours of ${about}${n}, similar shades merged` : `All ${about}${n} colours`;
	});

	function addPaletteToCustom() {
		if (!paint) return;
		const existing = s?.custom ?? [];
		const added = found.map((c) => c.hex).filter((hex) => !existing.some((e) => e.toLowerCase() === hex.toLowerCase()));
		paint.update({ custom: [...added, ...existing].slice(0, 64) });
	}

	const saved = $derived(paint?.palette);

	async function newPalette() {
		const start = found.length ? found.map((c) => c.hex) : (s?.custom ?? []);
		const name = await app.dialogs.prompt({ title: 'New Palette', message: found.length ? 'Starts with the colours of this image.' : 'Starts with your custom colours.', okLabel: 'Create', validate: (v) => (v.trim() ? undefined : 'Type a name') });
		if (name) paint?.addPalette({ name: name.trim(), colors: start.length ? start : [current] });
	}
	async function importPalette() {
		const path = await pickOpenPath({ title: 'Import Palette', filters: [{ name: 'Palettes', extensions: ['gpl', 'hex', 'pal', 'txt'] }] });
		if (!path) return;
		try {
			paint?.addPalette(parsePalette(await readText(path), basename(path).replace(/\.[^.]+$/, '')));
		} catch (error) {
			app.reportError(error, 'Could not read the palette');
		}
	}
	async function exportPalette() {
		if (!saved) return;
		const path = await pickSavePath({ title: 'Export Palette', defaultPath: `${saved.name.replace(/[\\/:*?"<>|]/g, '-')}.gpl`, filters: [{ name: 'GIMP palette', extensions: ['gpl'] }] });
		if (!path) return;
		try {
			await writeText(path, toGpl(saved));
		} catch (error) {
			app.reportError(error, 'Could not save the palette');
		}
	}
	function deletePalette() {
		if (!paint || !saved) return;
		const gone = $state.snapshot(saved);
		paint.setPalette(gone.name, undefined);
		app.notifications.notify({ severity: 'info', title: `Removed the palette "${gone.name}"`, actions: [{ label: 'Undo', run: () => paint?.addPalette(gone) }] });
	}

	/** Which colour the picker and the hex field edit. */
	let target = $state<'primary' | 'secondary'>('primary');
	const current = $derived(s ? s[target] : '#000000ff');

	let hexInput = $state('');
	$effect(() => {
		hexInput = current;
	});

	function pick(hex: string, event: MouseEvent) {
		event.preventDefault();
		paint?.update(event.button === 2 ? { secondary: hex } : { primary: hex });
	}

	function setTarget(hex: string) {
		paint?.update(target === 'primary' ? { primary: hex } : { secondary: hex });
	}

	function setHex(value: string) {
		const v = value.trim();
		if (/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) setTarget(toHex(parseHex(v)));
	}

	/** The image editor's colour picker tool; it returns to the previous tool after one pick. */
	function pickFromImage() {
		paint?.update({ tool: 'picker' });
	}

	// Chromium (and WebView2) can pick a colour anywhere on the screen.
	const screenPicker = typeof window !== 'undefined' && 'EyeDropper' in window;
	async function pickFromScreen() {
		try {
			const dropper = new (window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper();
			const { sRGBHex } = await dropper.open();
			setTarget(toHex([...parseHex(sRGBHex).slice(0, 3), 255] as [number, number, number, number]));
		} catch {
			// Cancelled with Escape.
		}
	}

	const sections = $derived([
		{ id: 'default', title: 'Default colours', colors: DEFAULT_COLORS, removable: undefined },
		{ id: 'favorites', title: 'Favourites', colors: s?.favorites ?? [], removable: 'favorites' as const },
		{ id: 'image', title: 'In this image', colors: found.map((f) => f.hex), removable: undefined },
		{ id: 'custom', title: 'Custom colours', colors: s?.custom ?? [], removable: 'custom' as const },
		{ id: 'palette', title: 'Saved palettes', colors: saved?.colors ?? [], removable: 'palette' as const }
	]);
</script>

{#if paint && s}
	<HideableGroup group="colors.panel" label="Colours Panel">
		<div class="panel">
			<div class="current">
				<div class="pair">
					<button
						type="button"
						class="big"
						class:target={target === 'primary'}
						title="Primary colour (left click). Click to edit it."
						aria-pressed={target === 'primary'}
						style:--c={cssColor(s.primary)}
						onclick={() => (target = 'primary')}
					></button>
					<Hideable id="colors.swap" label="Swap Colours">
						<button type="button" class="swap" title="Swap (X)" onclick={() => paint.swapColors()}><ArrowLeftRight size={12} /></button>
					</Hideable>
					<button
						type="button"
						class="big secondary"
						class:target={target === 'secondary'}
						title="Secondary colour (right click). Click to edit it."
						aria-pressed={target === 'secondary'}
						style:--c={cssColor(s.secondary)}
						onclick={() => (target = 'secondary')}
					></button>
				</div>
				<div class="fields">
					<div class="hex-row">
						<input class="hex" aria-label={`${target === 'primary' ? 'Primary' : 'Secondary'} colour (hex)`} bind:value={hexInput} onchange={() => setHex(hexInput)} spellcheck="false" />
						<Hideable id="colors.pickImage" label="Pick from Image">
							<button type="button" class="tool" class:on={s.tool === 'picker'} title="Pick a colour from the image (I)" aria-label="Pick from image" onclick={pickFromImage}><Pipette size={14} /></button>
						</Hideable>
						{#if screenPicker}
							<Hideable id="colors.pickScreen" label="Pick from Screen">
								<button type="button" class="tool" title="Pick a colour anywhere on the screen" aria-label="Pick from screen" onclick={pickFromScreen}><Monitor size={14} /></button>
							</Hideable>
						{/if}
					</div>
					<Hideable id="colors.addButtons" label="Favourite and Custom Buttons">
						<div class="row-actions">
							<button type="button" title="Add this colour to favourites" onclick={() => paint.addTo('favorites', current)}><Heart size={13} /> Favourite</button>
							<button type="button" title="Add this colour to custom colours" onclick={() => paint.addTo('custom', current)}><Plus size={13} /> Custom</button>
						</div>
					</Hideable>
				</div>
			</div>
			<Hideable id="colors.picker" label="Colour Picker">
				<div class="picker-wrap">
					<ColorPicker value={current} onchange={setTarget} />
				</div>
			</Hideable>

			{#each sections as section (section.id)}
				{@const collapsed = s.collapsed.includes(section.id)}
				<Hideable id="colors.section.{section.id}" label={section.title}>
					<section>
						<button type="button" class="header" aria-expanded={!collapsed} onclick={() => paint.toggleSection(section.id)}>
							<span class="chevron" class:open={!collapsed}><ChevronRight size={13} /></span>
							{section.title}
						</button>
						{#if !collapsed}
							{#if section.id === 'palette'}
								<div class="palette-bar saved">
									{#if s.palettes.length}
										<select aria-label="Palette" value={saved?.name} onchange={(e) => paint.update({ palette: e.currentTarget.value })}>
											{#each s.palettes as p (p.name)}<option>{p.name}</option>{/each}
										</select>
									{/if}
									<button type="button" class="text-button" onclick={newPalette}><Plus size={12} aria-hidden="true" /> New</button>
									<button type="button" class="tool" title="Import a palette file" aria-label="Import a palette file" onclick={importPalette}><FileInput size={14} /></button>
									{#if saved}
										<button type="button" class="tool" title="Add the current colour" aria-label="Add the current colour" onclick={() => paint.setPalette(saved.name, [...saved.colors, current])}><Plus size={14} /></button>
										<button type="button" class="tool" title="Export this palette (for Blockbench, GIMP and others)" aria-label="Export this palette" onclick={exportPalette}><FileOutput size={14} /></button>
										<button type="button" class="tool" title="Remove this palette" aria-label="Remove this palette" onclick={deletePalette}><Trash size={14} /></button>
									{/if}
								</div>
							{/if}
							{#if section.id === 'image' && model}
								<div class="palette-bar">
									<div class="sizes" role="radiogroup" aria-label="Number of colours">
										{#each PALETTE_SIZES as n (n)}
											<button type="button" role="radio" aria-checked={paletteSize === n} class:on={paletteSize === n} onclick={() => paint.update({ paletteSize: n })}>{n}</button>
										{/each}
									</div>
									<button type="button" class="text-button" disabled={!found.length} title="Add these colours to Custom colours" onclick={addPaletteToCustom}>
										<Plus size={12} aria-hidden="true" /> Custom
									</button>
								</div>
								{#if found.length}
									<div class="strip" aria-hidden="true">
										{#each found as c (c.hex)}
											<span style:--c={cssColor(c.hex)} style:flex-grow={Math.max(c.share, 0.004)}></span>
										{/each}
									</div>
								{/if}
								{#if paletteNote}<p class="note">{paletteNote}</p>{/if}
							{/if}
							{#if section.colors.length}
								<div class="swatches" data-no-hide-menu>
									{#each section.colors as color, i (`${color}-${i}`)}
										<button
											type="button"
											class="swatch"
											class:selected={color === s.primary}
											style:--c={cssColor(color)}
											title={`${color}${section.id === 'image' && shares.has(color) ? `, ${percent(shares.get(color)!)} of the image` : ''}${section.removable ? ' (middle click to remove)' : ''}`}
											aria-label={color}
											onmousedown={(e) => {
												if (e.button === 1 && section.removable) {
													e.preventDefault();
													if (section.removable === 'palette') paint.setPalette(saved!.name, saved!.colors.filter((c) => c !== color));
													else paint.removeFrom(section.removable, color);
												}
											}}
											onclick={(e) => pick(color, e)}
											oncontextmenu={(e) => pick(color, e)}
										></button>
									{/each}
								</div>
							{:else}
								<p class="empty">
									{section.id === 'image' ? (model ? 'No colours yet.' : 'Open an image.') : section.id === 'favorites' ? 'Use Favourite to keep the primary colour here.' : section.id === 'palette' ? 'Make a palette, or import one from a .gpl, .hex or .pal file.' : 'Use Custom to add the primary colour.'}
								</p>
							{/if}
						{/if}
					</section>
				</Hideable>
			{/each}
		</div>
	</HideableGroup>
{/if}

<style>
	.saved {
		flex-wrap: wrap;
	}
	.saved select {
		flex: 1 1 100px;
		min-width: 0;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	.palette-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		margin: 2px 0 6px;
	}
	.sizes {
		display: flex;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		overflow: hidden;
	}
	.sizes button {
		padding: 1px 7px;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}
	.sizes button + button {
		border-left: var(--cc-border-width) solid var(--cc-border);
	}
	.sizes button:hover {
		background: var(--cc-bg-hover);
	}
	.sizes button.on {
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
	}
	.text-button {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 1px 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}
	.text-button:hover:not(:disabled) {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.text-button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	/* How much of the image each colour covers. */
	.strip {
		display: flex;
		height: 14px;
		margin-bottom: 4px;
		border-radius: var(--cc-radius-sm);
		overflow: hidden;
		box-shadow: inset 0 0 0 1px var(--cc-border);
	}
	.strip span {
		flex-basis: 0;
		min-width: 1px;
		background: var(--c);
	}
	.note {
		margin: 0 0 4px;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.panel {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 8px 10px;
		font-size: var(--cc-font-size-sm);
		overflow-y: auto;
		height: 100%;
		box-sizing: border-box;
	}
	.current {
		display: flex;
		gap: 10px;
		padding-bottom: 4px;
	}
	.pair {
		position: relative;
		width: 56px;
		height: 56px;
		flex: none;
	}
	.big {
		position: absolute;
		left: 0;
		top: 0;
		width: 36px;
		height: 36px;
		border: 1px solid var(--cc-border);
		border-radius: 4px;
		background:
			linear-gradient(var(--c), var(--c)),
			repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 10px 10px;
		z-index: 1;
		cursor: pointer;
	}
	.big.secondary {
		left: auto;
		top: auto;
		right: 0;
		bottom: 0;
		z-index: 0;
	}
	/* The colour the picker edits is outlined and on top. */
	.big.target {
		z-index: 2;
		outline: 2px solid var(--cc-accent);
		outline-offset: 1px;
	}
	.swap {
		position: absolute;
		right: 0;
		top: 0;
		display: grid;
		place-items: center;
		width: 16px;
		height: 16px;
		padding: 0;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.fields {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		flex: 1;
	}
	.hex {
		height: 22px;
		padding: 0 6px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, transparent);
		color: var(--cc-fg);
		font-family: var(--cc-font-mono, monospace);
		font-size: var(--cc-font-size-xs);
	}
	.hex-row {
		display: flex;
		gap: 4px;
	}
	.hex-row .hex {
		flex: 1;
		min-width: 0;
	}
	.tool {
		display: grid;
		place-items: center;
		width: 24px;
		height: 22px;
		padding: 0;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.tool:hover {
		color: var(--cc-fg);
		background: var(--cc-bg-hover);
	}
	.tool.on {
		border-color: var(--cc-accent);
		color: var(--cc-accent);
	}
	.picker-wrap {
		padding: 4px 0 10px;
		border-bottom: 1px solid var(--cc-border);
	}
	.row-actions {
		display: flex;
		gap: 4px;
	}
	.row-actions button {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 2px 6px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.row-actions button:hover {
		color: var(--cc-fg);
		background: var(--cc-bg-hover);
	}
	.header {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		padding: 4px 0;
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		font-weight: 600;
		text-align: left;
	}
	.chevron {
		display: inline-flex;
		transition: transform 0.12s;
	}
	.chevron.open {
		transform: rotate(90deg);
	}
	.swatches {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(20px, 1fr));
		gap: 3px;
		padding: 2px 0 6px;
	}
	.swatch {
		aspect-ratio: 1;
		padding: 0;
		border: 1px solid var(--cc-border);
		border-radius: 3px;
		background:
			linear-gradient(var(--c), var(--c)),
			repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 8px 8px;
	}
	.swatch:hover {
		outline: 1px solid var(--cc-fg-muted);
	}
	.swatch.selected {
		outline: 2px solid var(--cc-accent);
		outline-offset: 1px;
	}
	.empty {
		margin: 0 0 6px 17px;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>
