<script lang="ts">
	import { onMount } from 'svelte';
	import { parseLink } from '#lib/modules/live-share/link.ts';
	import { backToApp } from '#lib/site/bridge.ts';

	/** Where a Live Share link leads. What is after its "#" stays in the browser. */
	let link = $state<string | undefined>(undefined);
	let read = $state(false);
	let copied = $state(false);

	onMount(() => {
		if (parseLink(location.hash)) link = location.href;
		read = true;
		// Not kept in the address bar and the history of the browser.
		if (link) history.replaceState(history.state, '', location.pathname);
	});

	async function copy() {
		await navigator.clipboard.writeText(link!);
		copied = true;
	}
</script>

<svelte:head>
	<title>Join Live Share · CreaCore</title>
	<meta name="robots" content="noindex" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<section class="page-hero">
	<div class="container">
		<span class="eyebrow">Live Share</span>
		{#if link}
			<h1>Somebody wants to work with you</h1>
			<p class="lead">Only join if you know who sent you this link. They have to let you in: you both see a code of six digits, which has to be the same.</p>
			<div class="ways">
				<button type="button" class="btn primary" onclick={() => backToApp('liveShare.join', link)}>Join in this browser</button>
				<button type="button" class="btn" onclick={copy}>{copied ? 'Link copied' : 'Copy link for the app'}</button>
			</div>
			<p class="muted">In the CreaCore app, choose File, Join Live Share, and paste the link. In the browser nothing is installed. The link works for a few minutes.</p>
		{:else if read}
			<h1>This link is not complete</h1>
			<p class="lead">Copy the whole link, also what is after the # sign, or ask for a new one.</p>
		{/if}
	</div>
</section>

<style>
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin: 24px 0;
	}
</style>
