<script lang="ts">
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import { showDay } from '#lib/core/dates/dates.ts';
	import { basename } from '#lib/core/paths/paths.ts';
	import AlignLeft from '@lucide/svelte/icons/align-left';
	import CalendarDays from '@lucide/svelte/icons/calendar-days';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import { tagHue } from './columns';
	import type { Task } from './tasks.svelte.ts';

	/** What a task has besides its text: tags, date, steps, files. */
	interface Props {
		task: Task;
		now: string;
		done: boolean;
		note: boolean;
		onplan: (day: string | undefined) => void;
		ontag: (tag: string) => void;
		onfile: (file: string) => void;
	}
	let { task: t, now, done, note, onplan, ontag, onfile }: Props = $props();
	const late = $derived(!!t.due && t.due < now && !done);
</script>

{#each t.tags as tag (tag)}<button type="button" class="tag" style:--hue={tagHue(tag)} title="Show only #{tag}" onclick={(e) => (e.stopPropagation(), ontag(tag))}>{tag}</button>{/each}
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<span class="due" class:late class:none={!t.due} class:soon={t.due === now && !done} onclick={(e) => e.stopPropagation()}>
	<DatePicker value={t.due} onchange={onplan} label={t.due ? `Due ${showDay(t.due, now)}` : 'Set a date'} class="cc-task-due"><CalendarDays size={12} />{#if t.due}{showDay(t.due, now)}{/if}</DatePicker>
</span>
{#if t.subs.all}<span class="info" class:full={t.subs.done === t.subs.all} title="{t.subs.done} of {t.subs.all} steps done"><ListChecks size={12} />{t.subs.done}/{t.subs.all}</span>{/if}
{#if t.body}<span class="info" title="Has a description"><AlignLeft size={12} /></span>{/if}
{#each t.links.slice(0, 3) as link, i (i)}
	<button type="button" class="file" class:missing={!link.exists} title={link.exists ? `Open ${link.to}` : `${link.to} does not exist`} onclick={(e) => (e.stopPropagation(), onfile(link.to))}><FileIcon name={link.to} size={12} /><span>{basename(link.to).replace(/\.md$/i, '')}</span></button>
{/each}
{#if t.links.length > 3}<span class="info">+{t.links.length - 3}</span>{/if}
{#if note}<span class="note" title={t.file}>{basename(t.file).replace(/\.\w+$/, '')}</span>{/if}

<style>
	button {
		border: none;
		font: inherit;
		cursor: pointer;
	}
	.tag {
		padding: 1px 7px;
		border-radius: 9px;
		background: hsl(var(--hue) 65% 50% / 0.2);
		color: color-mix(in srgb, hsl(var(--hue) 75% 55%) 62%, var(--cc-fg));
		font-weight: var(--cc-font-weight-medium);
	}
	.tag:hover {
		background: hsl(var(--hue) 65% 50% / 0.34);
	}
	.info,
	.file {
		display: inline-flex;
		align-items: center;
		gap: 3px;
	}
	.info.full {
		color: var(--cc-success);
	}
	.file {
		max-width: 130px;
		padding: 1px 5px;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-hover);
		color: var(--cc-fg-muted);
	}
	.file span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.file:hover {
		color: var(--cc-fg);
	}
	.file.missing {
		opacity: 0.6;
		text-decoration: line-through;
	}
	.note {
		overflow: hidden;
		color: var(--cc-fg-subtle);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.due :global(.cc-task-due) {
		gap: 3px;
		height: 18px;
		min-height: 0;
		padding: 0 4px;
		border-color: transparent;
		background: transparent;
		color: inherit;
	}
	.due :global(.cc-task-due:hover) {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.due.late {
		color: var(--cc-danger);
	}
	.due.soon {
		color: var(--cc-warning);
	}
</style>
