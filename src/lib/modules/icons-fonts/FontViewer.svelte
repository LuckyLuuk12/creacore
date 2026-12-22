<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage, readBytes } from '#lib/app/native-project.ts';
	import { pickOpenPath } from '#lib/app/native.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { readFont, type FontInfo } from './font';

	/** Shows a font: a sample in several sizes, its characters, its axes, and other fonts next to it. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	interface Loaded {
		path: string;
		face: FontFace;
		info: FontInfo;
	}
	let fonts = $state.raw<Loaded[]>([]);
	let error = $state<string>();
	let sample = $state('The quick brown fox jumps over the lazy dog. 0123456789');
	let size = $state(40);
	let axes = $state<Record<string, number>>({});
	let limit = $state(600);
	const main = $derived(fonts[0]);
	const variation = $derived(Object.entries(axes).map(([t, v]) => `"${t}" ${v}`).join(', ') || 'normal');
	const AXES: Record<string, string> = { wght: 'Weight', wdth: 'Width', slnt: 'Slant', ital: 'Italic', opsz: 'Optical size' };
	/** woff2 files are packed in a way that hides their list of characters. */
	const common = [...Array(95).keys()].map((i) => i + 32).concat([...Array(96).keys()].map((i) => i + 160));
	const characters = $derived((main?.info.characters ?? common).filter((c) => c > 32 && !(c >= 0x7f && c < 0xa1)));

	async function load(path: string): Promise<Loaded> {
		const bytes = await readBytes(path);
		// A weight range, so that the axis of a variable font works.
		const info = await readFont(bytes);
		const weight = info.axes.find((a) => a.tag === 'wght');
		const face = new FontFace(`cc-font-${crypto.randomUUID()}`, bytes, weight ? { weight: `${weight.min} ${weight.max}` } : {});
		await face.load();
		document.fonts.add(face);
		return { path, face, info };
	}
	$effect(() => {
		const path = editor.document.resource;
		if (!path) return;
		let gone = false;
		error = undefined;
		load(path)
			.then((font) => {
				if (gone) return void document.fonts.delete(font.face);
				fonts = [font];
				axes = Object.fromEntries(font.info.axes.map((a) => [a.tag, a.default]));
			})
			.catch((e) => (error = nativeErrorMessage(e)));
		return () => {
			gone = true;
			for (const f of fonts) document.fonts.delete(f.face);
			fonts = [];
		};
	});
	async function compare() {
		const path = await pickOpenPath({ title: 'Compare With', filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }] });
		if (!path) return;
		try {
			fonts = [...fonts, await load(path)];
		} catch (e) {
			app.notifications.error('Could not read this font', nativeErrorMessage(e));
		}
	}
	const remove = (font: Loaded) => {
		document.fonts.delete(font.face);
		fonts = fonts.filter((f) => f !== font);
	};
	const nameOf = (f: Loaded) => (f.info.family ? `${f.info.family} ${f.info.style ?? ''}` : basename(f.path));
	async function copy(c: number) {
		await navigator.clipboard.writeText(String.fromCodePoint(c));
		app.notifications.info(`Copied ${String.fromCodePoint(c)}`);
	}
</script>

{#if error}
	<EmptyState title="Could not read this font">{error}</EmptyState>
{:else if main}
	<div class="font">
		<header>
			<input class="sample" aria-label="Sample text" bind:value={sample} />
			<label>Size <input type="range" min="10" max="160" bind:value={size} /> {size}</label>
			{#each main.info.axes as a (a.tag)}<label>{AXES[a.tag] ?? a.tag} <input type="range" min={a.min} max={a.max} step={a.max - a.min > 20 ? 1 : 0.05} bind:value={axes[a.tag]} /> {axes[a.tag]}</label>{/each}
			<Button size="sm" onclick={compare}>Compare With…</Button>
		</header>
		{#each fonts as f (f.face.family)}
			<section>
				<h3>{nameOf(f)}{#if f !== main} <button type="button" onclick={() => remove(f)}>Remove</button>{/if}</h3>
				<p class="big" style:font-family={f.face.family} style:font-size="{size}px" style:font-variation-settings={f === main ? variation : 'normal'}>{sample}</p>
			</section>
		{/each}
		<section class="steps" style:font-family={main.face.family} style:font-variation-settings={variation}>
			{#each [12, 14, 16, 20, 24, 32, 48] as s (s)}<p style:font-size="{s}px"><small>{s}</small>{sample}</p>{/each}
		</section>
		<section>
			<h3>{main.info.characters ? `${characters.length} characters` : 'Common characters'}</h3>
			<div class="glyphs" style:font-family="{main.face.family}, 'Adobe NotDef'" style:font-variation-settings={variation}>
				{#each characters.slice(0, limit) as c (c)}<button type="button" title="U+{c.toString(16).toUpperCase().padStart(4, '0')}" onclick={() => copy(c)}>{String.fromCodePoint(c)}</button>{/each}
			</div>
			{#if characters.length > limit}<Button size="sm" onclick={() => (limit += 1200)}>Show More</Button>{/if}
		</section>
		<dl>
			{#each [['Version', main.info.version], ['Made by', main.info.designer], ['Glyphs', main.info.glyphs], ['License', main.info.license]] as [k, v] (k)}{#if v}<dt>{k}</dt><dd>{v}</dd>{/if}{/each}
		</dl>
	</div>
{/if}

<style>
	.font {
		height: 100%;
		overflow: auto;
		background: var(--cc-bg-editor);
	}
	header {
		position: sticky;
		top: 0;
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2) var(--cc-space-3);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	header label {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-2);
		color: var(--cc-fg-muted);
	}
	.sample {
		flex: 1 1 220px;
		height: 28px;
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	section,
	dl {
		margin: 0;
		padding: var(--cc-space-3) var(--cc-space-4);
	}
	h3 {
		margin: 0 0 var(--cc-space-2);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		font-weight: normal;
	}
	h3 button {
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		cursor: pointer;
	}
	p {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.big {
		line-height: 1.25;
	}
	.steps p {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.steps small {
		display: inline-block;
		width: 30px;
		color: var(--cc-fg-subtle);
		font-family: var(--cc-font-ui, sans-serif);
		font-size: 11px;
	}
	.glyphs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
		margin-bottom: var(--cc-space-2);
	}
	.glyphs button {
		height: 44px;
		padding: 0;
		border: var(--cc-border-width) solid var(--cc-border);
		background: none;
		color: var(--cc-fg);
		font-family: inherit;
		font-size: 22px;
		overflow: hidden;
		cursor: pointer;
	}
	.glyphs button:hover {
		background: var(--cc-bg-hover);
	}
	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 4px var(--cc-space-3);
		font-size: var(--cc-font-size-xs);
	}
	dt {
		color: var(--cc-fg-subtle);
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
</style>
