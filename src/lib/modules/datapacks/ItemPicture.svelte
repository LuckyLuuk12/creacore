<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { colourOf } from '#lib/modules/nbt/shapes.ts';
	import { withSpace, wordsOf } from './ids';
	import { pictures } from './pictures.svelte';

	/** An item: its picture when Minecraft's files are there, else its first letters on its colour. */
	let { id, size = 32 }: { id: string; size?: number } = $props();
	const app = getApp();
	let url = $state<string>();
	$effect(() => {
		const item = id;
		void app.settings.get('nbt.textures');
		let stale = false;
		url = undefined;
		if (item && !item.startsWith('#')) void pictures.get(app, withSpace(item)).then((u) => !stale && (url = u));
		return () => (stale = true);
	});
	const letters = $derived(
		wordsOf(id.replace('#', ''))
			.split(' ')
			.slice(0, 2)
			.map((w) => w[0]?.toUpperCase())
			.join('')
	);
	const colour = $derived(`#${colourOf(id.replace(/^#?[^:]*:/, '')).toString(16).padStart(6, '0')}`);
</script>

{#if url}<img src={url} alt="" style:width="{size}px" style:height="{size}px" draggable="false" />
{:else if id}<span class:tag={id.startsWith('#')} style:background={colour} style:width="{size}px" style:height="{size}px" style:font-size="{size * 0.42}px">{letters}</span>{/if}

<style>
	img {
		display: block;
		image-rendering: pixelated;
		/* Moving pictures have their frames below each other. */
		object-fit: cover;
		object-position: top;
	}
	span {
		display: grid;
		flex: none;
		place-items: center;
		border-radius: 4px;
		color: #fff;
		font-weight: 600;
		text-shadow: 0 0 3px #000, 0 0 2px #000;
	}
	.tag {
		border-radius: 50%;
	}
</style>
