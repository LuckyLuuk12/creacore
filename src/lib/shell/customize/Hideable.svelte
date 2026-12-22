<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import ButtonPlace from './ButtonPlace.svelte';
	import { getHideableGroup } from './hideable-context';

	/**
	 * A button or control the user can hide from the right-click menu of the
	 * surrounding {@link HideableGroup}. Hidden controls render nothing.
	 * Ids are global, such as `graphics.tool.fill`.
	 */
	let { id, label, hiddenByDefault = false, children }: { id: string; label: string; hiddenByDefault?: boolean; children: Snippet } = $props();

	const app = getApp();
	const group = getHideableGroup();

	$effect(() => {
		if (!group) return;
		const registration = app.customization.registerHideable(group, { id, label, hiddenByDefault });
		return () => registration.dispose();
	});

	const hidden = $derived(!!group && app.customization.isHidden(id, hiddenByDefault));
</script>

{#if !hidden}
	<span class="cc-hideable" data-hide-id={id}><ButtonPlace {id} {label}>{@render children()}</ButtonPlace></span>
{/if}

<style>
	.cc-hideable {
		display: contents;
	}
</style>
