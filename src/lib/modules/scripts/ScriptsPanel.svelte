<script lang="ts">
	import Play from '@lucide/svelte/icons/play';
	import { getApp } from '#lib/app/app-context.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { join } from '#lib/core/paths/paths.ts';
	import { scriptsState } from './scripts.svelte';

	/** The scripts of the project, each with a button to run it in the terminal. */
	let {}: PanelProps = $props();
	const app = getApp();
	const model = $derived(scriptsState.model);
	$effect(() => void scriptsState.open?.());
</script>

{#if !app.project.root}
	<EmptyState title="No folder open">Open a project to see its scripts.</EmptyState>
{:else if !model?.groups.length}
	<EmptyState title={model?.loading ? 'Looking…' : 'No scripts'}>{model?.loading ? '' : 'Scripts come from package.json, deno.json, composer.json, Cargo.toml, a Makefile or a justfile.'}</EmptyState>
{:else}
	<div class="scripts">
		{#each model.groups as g (g.file)}
			<section>
				<h4><button type="button" onclick={() => app.run('file.openPath', join(app.project.root!, g.file))}>{g.file}</button></h4>
				{#if g.error}<p>{g.error}</p>{/if}
				{#each g.scripts as s (s.name)}
					<button type="button" class="script" title={`${s.command}${s.detail ? `\n${s.detail}` : ''}`} onclick={() => model.start(g, s)}><Play size={13} aria-hidden="true" /><span>{s.name}</span><small>{s.detail ?? s.command}</small></button>
				{/each}
			</section>
		{/each}
	</div>
{/if}

<style>
	.scripts {
		height: 100%;
		overflow: auto;
		font-size: var(--cc-font-size-sm);
	}
	section {
		padding: var(--cc-space-2) 0;
	}
	h4 {
		margin: 0;
		padding: 0 var(--cc-space-3) var(--cc-space-1);
		font-weight: normal;
	}
	button {
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	h4 button {
		padding: 0;
		color: var(--cc-fg-muted);
		overflow-wrap: anywhere;
	}
	.script {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		width: 100%;
		padding: 5px var(--cc-space-3);
	}
	.script:hover {
		background: var(--cc-bg-hover);
	}
	.script :global(svg) {
		flex: none;
		color: var(--cc-success, #3fb950);
	}
	.script span {
		flex: none;
	}
	small {
		overflow: hidden;
		color: var(--cc-fg-subtle);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	p {
		margin: 0;
		padding: 0 var(--cc-space-3);
		color: var(--cc-danger);
		overflow-wrap: anywhere;
	}
</style>
