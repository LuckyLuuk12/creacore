<script lang="ts" module>
	import type { Component } from 'svelte';
	import Basics from './Basics.svelte';
	import Files from './Files.svelte';
	import More from './More.svelte';
	import Papers from './Papers.svelte';
	import Studio from './Studio.svelte';
	import Work from './Work.svelte';

	/** Which file draws the preview of a topic. */
	const DRAWN: [Component<{ id: string }>, string][] = [
		[Basics, 'palette explorer layout buttons theme plugins shortcuts'],
		[Files, 'files search history file-tools media converter automations'],
		[Studio, 'image compare vector icons video sound recorder model'],
		[Papers, 'notes links tasks boards diagrams pdf ebooks mail calendar'],
		[Work, 'data tables hex logs code git terminal scripts snippets templates notebooks api extensions'],
		[More, 'midi spotify nbt datapacks resource-pack sync live-share assistant accounts discord']
	];
</script>

<script lang="ts">
	import './preview.css';

	/** A small drawing of a part of CreaCore that can be played with. Nothing in it touches files or the app. */
	let { id, title }: { id: string; title: string } = $props();
	const Drawn = $derived(DRAWN.find(([, ids]) => ids.split(' ').includes(id))?.[0]);
</script>

{#if Drawn}
	<div class="pv" role="group" aria-label="Preview: {title}">
		<div class="pv-title"><img src="/favicon.png" alt="" /><span>Preview</span></div>
		{#key id}<div class="pv-body"><Drawn {id} /></div>{/key}
	</div>
{/if}
