<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { pickFolder, createPath, nativeErrorMessage, statPath, writeBytes } from '#lib/app/native-project.ts';
	import { mediaUrl } from '#lib/app/media-url.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import { basename, dirname, join } from '#lib/core/paths/paths.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { FAVICON_SIZES, ICNS_BLOCKS, ICO_SIZES, iconImages, iconTexts, writeIcns, writeIco, type IconImage, type IconTarget } from './icon-set';

	/** Makes the icon files for apps and websites from one picture. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const path = $derived((editor.document.model as { path: string }).path);
	let picture = $state.raw<HTMLImageElement>();
	let error = $state<string>();
	let padding = $state(0);
	let rounding = $state(0);
	let background = $state('#ffffff');
	let filled = $state(false);
	let sharp = $state(false);
	let targets = $state<Record<IconTarget, boolean>>({ windows: true, web: true, android: false, macos: false });
	const LABELS: [IconTarget, string, string][] = [
		['windows', 'Windows', 'icon.ico, 16 to 256 pixels'],
		['web', 'Website', 'favicon.ico, touch icon, manifest'],
		['android', 'Android', 'res folder with adaptive icon, and the Play Store picture'],
		['macos', 'macOS', 'icon.icns, 16 to 1024 pixels']
	];
	const small = $derived(!!picture && Math.max(picture.naturalWidth, picture.naturalHeight) < 512);

	$effect(() => {
		const file = path;
		picture = undefined;
		void (async () => {
			try {
				const image = new Image();
				image.crossOrigin = 'anonymous';
				image.src = await mediaUrl(file);
				await image.decode();
				picture = image;
				// Pixel art stays sharp.
				sharp = Math.max(image.naturalWidth, image.naturalHeight) <= 64 && !file.toLowerCase().endsWith('.svg');
			} catch (e) {
				error = nativeErrorMessage(e);
			}
		})();
	});

	function draw({ size, shape }: Omit<IconImage, 'file'>): HTMLCanvasElement {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = size;
		const ctx = canvas.getContext('2d')!;
		if (shape === 'round') {
			ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
			ctx.clip();
		} else if (shape === 'square' && rounding) {
			ctx.roundRect(0, 0, size, size, (size * rounding) / 100);
			ctx.clip();
		}
		// Stores, phones and touch icons cut the shape out themselves, so these are filled to the edge.
		if (shape !== 'layer' && (filled || shape === 'full')) {
			ctx.fillStyle = background;
			ctx.fillRect(0, 0, size, size);
		}
		// Of an adaptive layer only the middle circle (66 of 108) is sure to be seen.
		const room = shape === 'layer' ? 66 / 108 : shape === 'round' || shape === 'full' ? 0.8 : 1;
		const box = size * room * (1 - padding / 50);
		const scale = box / Math.max(picture!.naturalWidth || 1, picture!.naturalHeight || 1);
		const [w, h] = [(picture!.naturalWidth || 1) * scale, (picture!.naturalHeight || 1) * scale];
		ctx.imageSmoothingEnabled = !sharp;
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(picture!, (size - w) / 2, (size - h) / 2, w, h);
		return canvas;
	}
	const png = async (image: Omit<IconImage, 'file'>) => {
		const blob = await new Promise<Blob | null>((r) => draw(image).toBlob(r, 'image/png'));
		if (!blob) throw new Error('The picture could not be drawn');
		return new Uint8Array(await blob.arrayBuffer());
	};
	const show = (size: number, shape: IconImage['shape']) => (node: HTMLElement) => {
		if (picture) node.replaceChildren(draw({ size, shape }));
	};

	async function files(): Promise<Map<string, Uint8Array>> {
		const out = new Map<string, Uint8Array>();
		const ico = async (sizes: number[]) => writeIco(await Promise.all(sizes.map(async (size) => ({ size, png: await png({ size, shape: 'square' }) }))));
		for (const [target] of LABELS) {
			if (!targets[target]) continue;
			if (target === 'windows') out.set('windows/icon.ico', await ico(ICO_SIZES));
			if (target === 'web') out.set('web/favicon.ico', await ico(FAVICON_SIZES));
			if (target === 'macos') out.set('macos/icon.icns', writeIcns(await Promise.all(ICNS_BLOCKS.map(async ([type, size]) => ({ type, png: await png({ size, shape: 'square' }) })))));
			for (const image of iconImages(target)) out.set(image.file, await png(image));
			const name = app.project.root ? basename(app.project.root) : basename(path).replace(/\.[^.]+$/, '');
			for (const [file, text] of Object.entries(iconTexts(target, { name, background }))) out.set(file, new TextEncoder().encode(text));
		}
		return out;
	}
	async function save() {
		const parent = await pickFolder('Where should the icons go?');
		if (!parent) return;
		try {
			await app.notifications.withProgress({ title: 'Making icons' }, async (progress) => {
				const made = await files();
				const base = `${basename(path).replace(/\.[^.]+$/, '')} icons`;
				let root = join(parent, base);
				for (let i = 2; await statPath(root); i++) root = join(parent, `${base} ${i}`);
				const folders = new Set<string>();
				let n = 0;
				for (const [file, bytes] of made) {
					const target = join(root, file);
					if (!folders.has(dirname(target))) {
						await createPath(dirname(target), true);
						folders.add(dirname(target));
					}
					await writeBytes(target, bytes);
					progress.report({ fraction: ++n / made.size });
				}
				app.project.notifyChanged([parent]);
				app.notifications.success(`Saved ${made.size} icon files`, root);
			});
		} catch (e) {
			app.notifications.error('Could not make the icons', nativeErrorMessage(e));
		}
	}
</script>

<div class="icons">
	{#if error}<p class="note">{error}</p>{/if}
	<section class="settings">
		<label>Space around it <input type="range" min="0" max="30" bind:value={padding} /></label>
		<label>Round corners <input type="range" min="0" max="50" bind:value={rounding} /></label>
		<label><input type="checkbox" bind:checked={filled} /> Fill the background</label>
		<label>Background <input type="color" list="cc-palette" bind:value={background} /></label>
		<label><input type="checkbox" bind:checked={sharp} /> Sharp pixels</label>
	</section>
	{#if small && !path.toLowerCase().endsWith('.svg') && !sharp}<p class="note">This picture is smaller than 512 pixels, so the large icons will look soft.</p>{/if}
	{#if picture}
		<div class="preview" aria-label="Preview">
			{#each [256, 128, 64, 48, 32, 16] as size (size)}<figure><span {@attach show(size, 'square')}></span><figcaption>{size}</figcaption></figure>{/each}
			<figure><span {@attach show(96, 'round')}></span><figcaption>Android, round</figcaption></figure>
			<figure><span class="touch" {@attach show(96, 'full')}></span><figcaption>iPhone, filled</figcaption></figure>
		</div>
	{/if}
	<fieldset>
		<legend>Make</legend>
		{#each LABELS as [id, label, text] (id)}<label><input type="checkbox" bind:checked={targets[id]} /> {label} <small>{text}</small></label>{/each}
	</fieldset>
	<Button variant="primary" disabled={!picture || !Object.values(targets).some(Boolean)} onclick={save}>Save Icons…</Button>
</div>

<style>
	.icons {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--cc-space-4);
		height: 100%;
		padding: var(--cc-space-4);
		overflow: auto;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.settings {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-3) var(--cc-space-4);
	}
	label {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	.preview {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: var(--cc-space-4);
	}
	figure {
		margin: 0;
		text-align: center;
	}
	figure span {
		display: inline-block;
		background: repeating-conic-gradient(rgb(128 128 128 / 0.18) 0 25%, transparent 0 50%) 0 0 / 16px 16px;
		line-height: 0;
	}
	.touch {
		border-radius: 22%;
		overflow: hidden;
	}
	figcaption,
	small,
	.note {
		margin: 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	fieldset {
		display: grid;
		gap: var(--cc-space-2);
		margin: 0;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
	}
</style>
