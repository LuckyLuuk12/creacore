<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import ArrowDownToLine from '@lucide/svelte/icons/arrow-down-to-line';
	import { tick } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { LogLevel } from '#lib/core/logging/log-service.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	let {}: PanelProps = $props();
	const app = getApp();

	const levels = ['debug', 'info', 'warn', 'error'] as const;
	const rank: Record<LogLevel, number> = { trace: 0, debug: 1, info: 2, warn: 3, error: 4 };

	const minLevel = $derived(app.settings.get('output.level'));
	let follow = $state(true);
	let filter = $state('');
	let scroller: HTMLElement | undefined = $state();

	const entries = $derived(
		app.logs
			.entries()
			.filter((e) => rank[e.level] >= rank[minLevel])
			.filter((e) => !filter || `${e.source} ${e.message}`.toLowerCase().includes(filter.toLowerCase()))
			.slice(-500)
	);

	$effect(() => {
		void entries.length;
		if (follow && scroller) {
			const el = scroller;
			void tick().then(() => (el.scrollTop = el.scrollHeight));
		}
	});

	const time = (t: number) => new Date(t).toLocaleTimeString(locale(), { hour12: false });
</script>

<div class="output">
	<div class="toolbar">
		<label>
			<span class="cc-sr-only">Minimum level</span>
			<Select small label="Lowest level" value={minLevel} onchange={(v) => app.settings.set('output.level', v)} options={choices(levels)} />
		</label>
		<input class="filter" bind:value={filter} placeholder="Filter" aria-label="Filter log" spellcheck="false" />
		<span class="spacer"></span>
		<IconButton icon={ArrowDownToLine} label="Follow output" active={follow} onclick={() => (follow = !follow)} />
		<IconButton icon={Trash2} label="Clear output" onclick={() => app.logs.clear()} />
	</div>
	<div class="log" bind:this={scroller} role="log" aria-live="off">
		{#each entries as entry (entry.id)}
			<div class="line level-{entry.level}">
				<span class="time">{time(entry.time)}</span>
				<span class="level">{entry.level}</span>
				<span class="source">[{entry.source}]</span>
				<span class="message">{entry.message}</span>
			</div>
		{/each}
	</div>
</div>

<style>
	.output {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-1) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.spacer {
		flex: 1;
	}
	.filter {
		height: 22px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		font-size: var(--cc-font-size-xs);
	}
	.filter {
		width: 180px;
		padding: 0 var(--cc-space-2);
	}
	.log {
		flex: 1;
		overflow: auto;
		padding: var(--cc-space-1) var(--cc-space-3);
		font-family: var(--cc-font-mono);
		font-size: var(--cc-font-size-xs);
		user-select: text;
		-webkit-user-select: text;
	}
	.line {
		display: flex;
		gap: var(--cc-space-2);
		white-space: pre-wrap;
		word-break: break-word;
		line-height: 1.6;
	}
	.time,
	.source {
		color: var(--cc-fg-subtle);
		flex: none;
	}
	.level {
		width: 3.5em;
		flex: none;
		color: var(--cc-fg-muted);
	}
	.level-warn .level {
		color: var(--cc-warning);
	}
	.level-error .level,
	.level-error .message {
		color: var(--cc-danger);
	}
</style>
