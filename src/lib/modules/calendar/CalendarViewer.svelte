<script lang="ts">
	import { locale, t } from '#lib/i18n/index.ts';
	import CalendarDays from '@lucide/svelte/icons/calendar-days';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileCode from '@lucide/svelte/icons/file-code';
	import ListIcon from '@lucide/svelte/icons/list';
	import ListTodo from '@lucide/svelte/icons/list-todo';
	import X from '@lucide/svelte/icons/x';
	import { untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFile } from '#lib/app/editor-resolver.ts';
	import { nativeErrorMessage, readText } from '#lib/app/native-project.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { readCalendar, type Calendar, type CalendarEvent } from './ics';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const path = untrack(() => editor.document.resource!);
	const today = new Date();
	const day = (d: Date, by = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + by);
	const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

	let calendar = $state.raw<Calendar>();
	let error = $state<string>();
	let month = $state.raw(new Date(today.getFullYear(), today.getMonth(), 1));
	let few = $state(false);
	let chosen = $state.raw<CalendarEvent>();
	let query = $state('');
	let width = $state(0);

	async function load() {
		try {
			const next = readCalendar(await readText(path));
			if (!calendar) {
				few = next.count <= 3;
				const soon = next.between(month, new Date(today.getFullYear() + 1, today.getMonth(), 1))[0];
				const at = soon?.start ?? next.first;
				if (at && !next.between(month, new Date(today.getFullYear(), today.getMonth() + 1, 1)).length) month = new Date(at.getFullYear(), at.getMonth(), 1);
			}
			[calendar, error] = [next, undefined];
		} catch (e) {
			error = nativeErrorMessage(e);
		}
	}
	void load();
	$effect(() => {
		const sub = app.project.onDidChangeFiles((folders) => {
			if (folders.some((f) => path.startsWith(f))) void load();
		});
		return () => sub.dispose();
	});

	const list = $derived(few || !!query.trim() || app.settings.get('calendar.view') === 'list');
	const weekStart = $derived.by(() => {
		const wanted = app.settings.get('calendar.weekStart');
		if (wanted !== 'system') return wanted === 'monday' ? 1 : 0;
		type Info = { firstDay: number };
		try {
			const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?(): Info; weekInfo?: Info };
			return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1) % 7;
		} catch {
			return 1;
		}
	});
	const first = $derived(day(month, -((month.getDay() - weekStart + 7) % 7)));
	const weeks = $derived(Math.ceil((((month.getDay() - weekStart + 7) % 7) + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7));
	const days = $derived(Array.from({ length: weeks * 7 }, (_, i) => day(first, i)));
	/** Events by day; those of more days are on each. */
	const byDay = $derived.by(() => {
		const map = new Map<string, CalendarEvent[]>();
		if (!calendar || list) return map;
		const last = day(first, weeks * 7);
		for (const e of calendar.between(first, last)) {
			for (let d = day(e.start < first ? first : e.start); d < last && (d < e.end || key(d) === key(e.start)); d = day(d, 1)) map.set(key(d), [...(map.get(key(d)) ?? []), e]);
		}
		return map;
	});
	/** The list runs a year on from the month; a search looks at ten years around it. */
	const groups = $derived.by(() => {
		if (!calendar || !list) return [];
		const words = query.trim().toLowerCase();
		const y = month.getFullYear();
		const all = few || words ? calendar.between(new Date(Math.min(y - 5, calendar.first?.getFullYear() ?? y), 0, 1), new Date(y + 5, 0, 1)) : calendar.between(month, new Date(y + 1, month.getMonth(), 1));
		const shown = (words ? all.filter((e) => `${e.title}\n${e.place}\n${e.text}\n${e.people.join('\n')}`.toLowerCase().includes(words)) : all).slice(0, 1000);
		const out: { at: Date; events: CalendarEvent[] }[] = [];
		for (const e of shown) {
			const last = out.at(-1);
			if (last && key(last.at) === key(e.start)) last.events.push(e);
			else out.push({ at: e.start, events: [e] });
		}
		return out;
	});

	const time = (d: Date) => d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
	const date = (d: Date) => d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
	function when(e: CalendarEvent): string {
		if (e.allDay) {
			const last = day(e.end, -1);
			return key(last) > key(e.start) ? t(`${date(e.start)} to ${date(last)}`) : date(e.start);
		}
		if (+e.end === +e.start) return `${date(e.start)}, ${time(e.start)}`;
		return key(e.start) === key(e.end) ? t(`${date(e.start)}, ${time(e.start)} to ${time(e.end)}`) : t(`${date(e.start)}, ${time(e.start)} to ${date(e.end)}, ${time(e.end)}`);
	}
	const move = (by: number) => (month = new Date(month.getFullYear(), month.getMonth() + by, 1));
	const canTask = $derived(!!app.editors.get('tasks.editor') && !!app.project.root);
	async function makeTask(e: CalendarEvent) {
		try {
			const { taskList } = await import('#lib/modules/tasks/tasks.svelte.ts');
			const text = [e.place && `Where: ${e.place}`, e.text].filter(Boolean).join('\n');
			const clean = e.title.replace(/\s+/g, ' ');
			const added = await taskList(app).add(`${clean}${e.allDay ? '' : ` (${time(e.start)})`} 📅 ${key(e.start)}${text ? `\n${text}` : ''}`);
			if (added) app.notifications.info('Added to your tasks', `${clean}, in ${added.file}`);
		} catch (error) {
			app.notifications.error('The task is not added', nativeErrorMessage(error));
		}
	}
	/** Addresses in the text of an event. */
	const pieces = (text: string) => text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '').split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g);
	const open = (url: string) => void openExternalUrl(url).catch((e: unknown) => app.notifications.warn('The link cannot be opened', nativeErrorMessage(e)));
</script>

{#snippet item(e: CalendarEvent, d?: Date)}
	<button type="button" class="event" class:day={e.allDay} class:cancelled={e.cancelled} class:chosen={chosen?.id === e.id} title={e.title} onclick={() => (chosen = e)}>
		{#if !e.allDay && (!d || key(d) === key(e.start))}<time>{time(e.start)}</time>{/if}<span>{e.title}</span>
	</button>
{/snippet}

{#if error}<EmptyState title="The calendar cannot be shown">{error}</EmptyState>
{:else if calendar}
	<div class="calendar" bind:clientWidth={width}>
		<HideableGroup group="calendar.toolbar" label="Calendar Toolbar">
			<div class="bar">
				{#if !few}
					<IconButton icon={ChevronLeft} size={16} label="Previous Month" onclick={() => move(-1)} />
					<IconButton icon={ChevronRight} size={16} label="Next Month" onclick={() => move(1)} />
					<button type="button" class="today" onclick={() => (month = new Date(today.getFullYear(), today.getMonth(), 1))}>Today</button>
					<b>{month.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</b>
				{/if}
				<span class="name">{calendar.name}</span>
				<Hideable id="calendar.search" label="Find"><SearchInput bind:value={query} placeholder="Find events" label="Find events" /></Hideable>
				<span class="group">
					<IconButton icon={CalendarDays} size={15} label="Month" active={!list} onclick={() => ((few = false), (query = ''), app.settings.set('calendar.view', 'month'))} />
					<IconButton icon={ListIcon} size={15} label="List" active={list} onclick={() => app.settings.set('calendar.view', 'list')} />
				</span>
				<Hideable id="calendar.source" label="Show the Source"><IconButton icon={FileCode} size={15} label="Show the Source" onclick={() => openFile(app, path, 'text.file')} /></Hideable>
			</div>
		</HideableGroup>
		<div class="main">
			{#if list}
				<div class="list">
					{#each groups as g (g.events[0]!.id)}
						<section>
							<h2 class:now={key(g.at) === key(today)}>{date(g.at)}</h2>
							{#each g.events as e (e.id)}{@render item(e)}{/each}
						</section>
					{:else}<EmptyState title={query ? 'No events found' : 'No events in the year from here'}></EmptyState>{/each}
				</div>
			{:else}
				<div class="month" style:grid-template-rows="auto repeat({weeks}, minmax(0, 1fr))" class:small={width < 560}>
					{#each days.slice(0, 7) as d (d.getDay())}<div class="weekday">{d.toLocaleDateString(locale(), { weekday: width < 560 ? 'narrow' : 'short' })}</div>{/each}
					{#each days as d (key(d))}
						{@const events = byDay.get(key(d)) ?? []}
						<div class="date" class:other={d.getMonth() !== month.getMonth()} class:now={key(d) === key(today)}>
							<span class="number">{d.getDate()}</span>
							<div class="events">{#each events as e (e.id)}{@render item(e, d)}{/each}</div>
						</div>
					{/each}
				</div>
			{/if}
			{#if chosen}
				<aside class:over={width < 640} aria-label="Event">
					<div class="head"><h1>{chosen.title}</h1><IconButton icon={X} size={15} label="Close" onclick={() => (chosen = undefined)} /></div>
					<p>{when(chosen)}{#if chosen.repeats}<br /><small>Repeats</small>{/if}{#if chosen.cancelled}<br /><small>Cancelled</small>{/if}</p>
					{#if chosen.place}<h3>Where</h3><p>{#each pieces(chosen.place) as p, i (i)}{#if i % 2}<button type="button" class="link" onclick={() => open(p)}>{p}</button>{:else}{p}{/if}{/each}</p>{/if}
					{#if chosen.url && /^https?:/i.test(chosen.url)}<h3>Link</h3><p><button type="button" class="link" onclick={() => open(chosen!.url)}>{chosen.url}</button></p>{/if}
					{#if chosen.organizer}<h3>Organizer</h3><p>{chosen.organizer}</p>{/if}
					{#if chosen.people.length}<h3>People</h3><p>{chosen.people.join(', ')}</p>{/if}
					{#if chosen.text}<h3>About</h3><p class="text">{#each pieces(chosen.text) as p, i (i)}{#if i % 2}<button type="button" class="link" onclick={() => open(p)}>{p}</button>{:else}{p}{/if}{/each}</p>{/if}
					{#if canTask}<IconButton icon={ListTodo} size={15} label="Add to Tasks" display="both" onclick={() => makeTask(chosen!)} />{/if}
				</aside>
			{/if}
		</div>
	</div>
{/if}

<style>
	.calendar {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.bar {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		padding: 4px 8px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.group {
		display: inline-flex;
	}
	.today {
		padding: 3px 10px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: none;
		color: inherit;
		font: inherit;
	}
	.today:hover {
		background: var(--cc-bg-hover);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		color: var(--cc-fg-subtle);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.main {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.month {
		display: grid;
		flex: 1;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		min-width: 0;
	}
	.weekday {
		padding: 4px 6px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		text-align: right;
	}
	.date {
		display: flex;
		flex-direction: column;
		min-height: 0;
		border-right: var(--cc-border-width) solid var(--cc-border);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.date.other .number {
		opacity: 0.45;
	}
	.number {
		align-self: flex-end;
		min-width: 20px;
		margin: 3px;
		padding: 1px 4px;
		border-radius: 10px;
		font-size: var(--cc-font-size-xs);
		text-align: center;
	}
	.date.now .number {
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}
	.events {
		flex: 1;
		min-height: 0;
		overflow: auto;
		scrollbar-width: thin;
	}
	.event {
		display: flex;
		gap: 6px;
		width: calc(100% - 4px);
		margin: 0 2px 2px;
		padding: 2px 5px;
		overflow: hidden;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		text-align: left;
		white-space: nowrap;
	}
	.event span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.event time {
		flex: none;
		color: var(--cc-fg-subtle);
	}
	.event.day {
		background: var(--cc-accent-muted);
	}
	.event:hover,
	.event.chosen {
		background: var(--cc-bg-hover);
		box-shadow: inset 0 0 0 1px var(--cc-accent);
	}
	.event.cancelled span {
		text-decoration: line-through;
	}
	.small .event time {
		display: none;
	}
	.list {
		flex: 1;
		min-width: 0;
		padding: 8px 16px 24px;
		overflow: auto;
	}
	.list .event {
		padding: 6px 8px;
		font-size: var(--cc-font-size-sm);
	}
	.list .event time {
		min-width: 64px;
	}
	h2 {
		margin: 14px 0 4px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	h2.now {
		color: var(--cc-accent);
	}
	aside {
		flex: none;
		width: 280px;
		padding: 12px;
		overflow: auto;
		border-left: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
		overflow-wrap: anywhere;
		user-select: text;
	}
	aside.over {
		position: absolute;
		inset: auto 0 0;
		width: auto;
		max-height: 70%;
		border-top: var(--cc-border-width) solid var(--cc-border-strong);
		border-left: none;
	}
	.head {
		display: flex;
		align-items: start;
		gap: 8px;
	}
	h1 {
		flex: 1;
		min-width: 0;
		margin: 2px 0;
		font-size: var(--cc-font-size-md);
	}
	h3 {
		margin: 12px 0 2px;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		font-weight: normal;
	}
	p {
		margin: 4px 0;
	}
	.text {
		white-space: pre-wrap;
	}
	small {
		color: var(--cc-fg-subtle);
	}
	.link {
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
	}
</style>
