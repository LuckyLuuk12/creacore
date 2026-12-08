<script lang="ts">
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import { converter, nativeErrorMessage, type ConvertFormat, type ConvertTool } from '#lib/app/native-project.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { resetFormats } from './convert';

	let {}: EditorProps = $props();

	/** Overview of the conversion tools that were found and the formats they cover. */
	let tools = $state<ConvertTool[]>([]);
	let formats = $state<ConvertFormat[]>([]);
	let error = $state<string | undefined>(undefined);
	let loading = $state(false);

	const categories = $derived.by(() => {
		const map = new Map<string, ConvertFormat[]>();
		for (const f of formats) map.set(f.category, [...(map.get(f.category) ?? []), f]);
		return [...map.entries()];
	});

	async function load(refresh = false) {
		if (!converter.available()) return;
		loading = true;
		error = undefined;
		try {
			const catalog = await converter.catalog(refresh);
			tools = catalog.tools;
			formats = catalog.formats;
			if (refresh) resetFormats();
		} catch (e) {
			error = nativeErrorMessage(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void load();
	});
</script>

<div class="tools">
	<header>
		<h1>Conversion Tools</h1>
		<IconButton icon={RefreshCw} size={14} label="Search for tools again" disabled={loading || !converter.available()} onclick={() => load(true)} />
	</header>
	{#if !converter.available()}
		<p class="message">The converter runs in the desktop app. It is not available in the browser preview.</p>
	{:else if error}
		<p class="message">{error}</p>
	{:else}
		<p class="intro">
			Files are converted through a chain of tools: the converter finds the shortest route from the source format to the target. Built-in
			converters handle common images, data files (JSON, YAML, TOML, CSV) and Markdown. Install the tools below to unlock audio, video,
			documents and more; they are found on the PATH. Use "Convert To…" in the explorer or on an editor tab, or rename a file to another
			extension.
		</p>
		<ul class="list">
			{#each tools as tool (tool.id)}
				<li class:missing={!tool.available}>
					<span class="state">
						{#if tool.available}<Check size={14} />{:else}<X size={14} />{/if}
					</span>
					<span class="name">{tool.label}</span>
					<span class="detail">{tool.available ? (tool.program ?? 'built in') : tool.hint}</span>
				</li>
			{/each}
		</ul>
		<h2>Known formats</h2>
		{#each categories as [category, list] (category)}
			<section>
				<h3>{category}</h3>
				<p class="formats">
					{#each list as f (f.id)}
						<span class="format" title={f.extensions.map((e) => `.${e}`).join(' ')}>{f.label}</span>
					{/each}
				</p>
			</section>
		{/each}
	{/if}
</div>

<style>
	.tools {
		height: 100%;
		overflow: auto;
		padding: var(--cc-space-6) var(--cc-space-8);
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
	}
	h1 {
		margin: 0;
		font-size: var(--cc-font-size-xl, 18px);
		font-weight: 600;
	}
	h2 {
		margin: var(--cc-space-6) 0 var(--cc-space-2);
		font-size: var(--cc-font-size-md, 14px);
		font-weight: 600;
	}
	h3 {
		margin: var(--cc-space-3) 0 var(--cc-space-1);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.intro,
	.message {
		max-width: 70ch;
		color: var(--cc-fg-muted);
		line-height: 1.5;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: 760px;
		margin: var(--cc-space-4) 0 0;
		padding: 0;
		list-style: none;
	}
	.list li {
		display: grid;
		grid-template-columns: 20px 180px 1fr;
		align-items: center;
		padding: var(--cc-space-1) var(--cc-space-2);
		border-radius: var(--cc-radius-sm, 4px);
	}
	.list li:hover {
		background: var(--cc-bg-hover);
	}
	.state {
		display: flex;
		color: var(--cc-git-added);
	}
	.missing .state {
		color: var(--cc-fg-subtle);
	}
	.missing .name {
		color: var(--cc-fg-muted);
	}
	.detail {
		overflow: hidden;
		color: var(--cc-fg-subtle);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.formats {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-1);
		margin: 0;
	}
	.format {
		padding: 1px var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm, 4px);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
</style>
