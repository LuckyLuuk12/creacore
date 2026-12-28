<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import CalendarDays from '@lucide/svelte/icons/calendar-days';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { addDays, addMonths, dayOrder, firstWeekday, isDay, isoDay, monthDays, readDay, showDay, today, weekday } from '#lib/core/dates/dates.ts';
	import { Popover } from 'bits-ui';
	import { tick, type Snippet } from 'svelte';
	import Select from './Select.svelte';

	/**
	 * A day: typed the way people write it ("31-12-2026", "3112", "friday",
	 * "+3") or picked in a calendar. Nothing changes until the text is a whole
	 * date, so typing a month and then a year cannot jump about.
	 */
	interface Props {
		/** "2026-12-31", or nothing. */
		value: string | undefined;
		onchange: (day: string | undefined) => void;
		label?: string;
		placeholder?: string;
		disabled?: boolean;
		/** Offers to take the date away. */
		clearable?: boolean;
		class?: string;
		/** What the button shows in place of the day. */
		children?: Snippet;
	}
	let { value, onchange, label = 'Date', placeholder = 'No date', disabled = false, clearable = true, class: className, children }: Props = $props();

	let open = $state(false);
	let now = $state(today());
	let text = $state('');
	/** The day that has the focus in the calendar; its month is shown. */
	let at = $state(today());
	let grid = $state<HTMLDivElement>();
	let input = $state<HTMLInputElement>();

	const order = dayOrder();
	const first = firstWeekday();
	const long = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
	const months = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, i, 1))) }));
	const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 1, 1 + ((first + i) % 7)))));
	const hint = { dmy: 'day-month-year', mdy: 'month/day/year', ymd: 'year-month-day' }[order];

	const year = $derived(Number(at.slice(0, 4)));
	const month = $derived(Number(at.slice(5, 7)));
	const days = $derived(monthDays(year, month, first));
	const typed = $derived(text.trim() ? readDay(text, now, order) : undefined);
	const quick = $derived([
		{ name: 'Today', day: now },
		{ name: 'Tomorrow', day: addDays(now, 1) },
		{ name: 'Weekend', day: addDays(now, (6 - weekday(now) + 7) % 7) },
		{ name: 'Next week', day: addDays(now, (1 - weekday(now) + 7) % 7 || 7) }
	]);

	const written = (day: string) => {
		const [y, m, d] = day.split('-');
		return order === 'ymd' ? day : order === 'mdy' ? `${m}/${d}/${y}` : `${d}-${m}-${y}`;
	};

	function change(next: boolean) {
		open = next;
		if (!next) return;
		now = today();
		text = value && isDay(value) ? written(value) : '';
		at = value && isDay(value) ? value : now;
	}
	function pick(day: string | undefined) {
		open = false;
		if (day !== value) onchange(day);
	}
	function type(next: string) {
		text = next;
		const day = readDay(next, now, order);
		if (day) at = day;
	}
	function enter(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			void focusDay(at);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (typed) pick(typed);
			else if (!text.trim() && clearable) pick(undefined);
		}
	}
	async function focusDay(day: string) {
		at = day;
		await tick();
		grid?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
	}
	function move(e: KeyboardEvent) {
		const step: Record<string, () => string> = {
			ArrowLeft: () => addDays(at, -1),
			ArrowRight: () => addDays(at, 1),
			ArrowUp: () => addDays(at, -7),
			ArrowDown: () => addDays(at, 7),
			PageUp: () => addMonths(at, e.shiftKey ? -12 : -1),
			PageDown: () => addMonths(at, e.shiftKey ? 12 : 1),
			Home: () => isoDay(year, month, 1),
			End: () => addDays(addMonths(isoDay(year, month, 1), 1), -1)
		};
		const next = step[e.key]?.();
		if (!next) return;
		e.preventDefault();
		void focusDay(next);
	}
	function setYear(raw: string) {
		const y = Number(raw);
		if (/^\d{4}$/.test(raw) && y >= 1) at = addMonths(at, (y - year) * 12);
	}
</script>

<Popover.Root bind:open={() => open, change}>
	<Popover.Trigger class={['cc-date', className]} {disabled} aria-label={children ? label : `${label}: ${value ? showDay(value, now) : placeholder}`} title={value && isDay(value) ? long.format(new Date(Date.parse(value))) : label}>
		{#if children}{@render children()}{:else}<CalendarDays size={13} /><span class:cc-date-empty={!value}>{value ? (isDay(value) ? showDay(value, now) : value) : placeholder}</span>{/if}
	</Popover.Trigger>
	<Popover.Portal>
		<Popover.Content
			class="cc-menu-content cc-date-card"
			align="start"
			sideOffset={4}
			collisionPadding={8}
			aria-label={label}
			onOpenAutoFocus={(e) => {
				e.preventDefault();
				input?.focus();
				input?.select();
			}}
			onkeydown={(e) => e.key !== 'Escape' && e.stopPropagation()}
		>
			<input
				bind:this={input}
				class="cc-date-input"
				class:bad={!!text.trim() && !typed}
				value={text}
				oninput={(e) => type(e.currentTarget.value)}
				onkeydown={enter}
				placeholder={`${written(now)}, friday, +3`}
				aria-label={`Type a date, ${hint}`}
				spellcheck="false"
				autocomplete="off"
			/>
			<p class="cc-date-read" aria-live="polite">
				{#if typed}{long.format(new Date(Date.parse(typed)))}{:else if text.trim()}Not a date yet ({hint}){:else}Type a date or pick one{/if}
			</p>
			<div class="cc-date-quick">
				{#each quick as q (q.name)}<button type="button" onclick={() => pick(q.day)}>{q.name}</button>{/each}
			</div>
			<div class="cc-date-head">
				<button type="button" aria-label="Previous month" title="Previous month" onclick={() => (at = addMonths(at, -1))}><ChevronLeft size={14} /></button>
				<Select value={month} options={months} label="Month" grow onchange={(m) => (at = addMonths(at, m - month))} />
				<input type="text" inputmode="numeric" maxlength="4" aria-label="Year" value={year} oninput={(e) => setYear(e.currentTarget.value)} onblur={(e) => (e.currentTarget.value = String(year))} />
				<button type="button" aria-label="Next month" title="Next month" onclick={() => (at = addMonths(at, 1))}><ChevronRight size={14} /></button>
			</div>
			<!-- svelte-ignore a11y_interactive_supports_focus -->
			<div class="cc-date-grid" role="grid" bind:this={grid} onkeydown={move}>
				{#each weekdays as name, i (i)}<span class="cc-date-week">{name}</span>{/each}
				{#each days as day (day)}
					<button
						type="button"
						class:other={day.slice(0, 7) !== at.slice(0, 7)}
						class:now={day === now}
						class:chosen={day === (typed ?? value)}
						tabindex={day === at ? 0 : -1}
						aria-label={long.format(new Date(Date.parse(day)))}
						aria-pressed={day === value}
						onclick={() => pick(day)}>{Number(day.slice(8))}</button
					>
				{/each}
			</div>
			{#if clearable && value}<button type="button" class="cc-date-clear" onclick={() => pick(undefined)}>Remove the date</button>{/if}
		</Popover.Content>
	</Popover.Portal>
</Popover.Root>

<style>
	:global {
		.cc-date {
			display: inline-flex;
			align-items: center;
			gap: 6px;
			box-sizing: border-box;
			height: 26px;
			padding: 0 8px;
			border: var(--cc-border-width) solid var(--cc-border);
			border-radius: var(--cc-radius-sm);
			background: var(--cc-bg-input);
			color: var(--cc-fg);
			font: inherit;
			white-space: nowrap;
		}
		.cc-date:hover:not(:disabled),
		.cc-date[data-state='open'] {
			border-color: var(--cc-border-strong);
		}
		.cc-date-empty {
			color: var(--cc-fg-subtle);
		}
		.cc-menu-content.cc-date-card {
			z-index: calc(var(--cc-z-dialog) + 5);
			width: 252px;
			min-width: 0;
			padding: var(--cc-space-3);
		}
		.cc-date-card input {
			box-sizing: border-box;
			height: 26px;
			padding: 0 8px;
			border: var(--cc-border-width) solid var(--cc-border-strong);
			border-radius: var(--cc-radius-sm);
			background: var(--cc-bg-input);
		}
		.cc-date-card .cc-date-input {
			width: 100%;
		}
		.cc-date-card .cc-date-input.bad {
			border-color: var(--cc-warning);
			outline-color: var(--cc-warning);
		}
		.cc-date-read {
			margin: 3px 0 var(--cc-space-2);
			color: var(--cc-fg-muted);
			font-size: var(--cc-font-size-xs);
		}
		.cc-date-card button:not(.cc-select) {
			border: none;
			border-radius: var(--cc-radius-sm);
			background: transparent;
			color: inherit;
		}
		.cc-date-card button:not(.cc-select):hover {
			background: var(--cc-bg-hover);
		}
		.cc-date-quick {
			display: flex;
			gap: 3px;
			margin-bottom: var(--cc-space-2);
			font-size: var(--cc-font-size-xs);
		}
		.cc-date-card .cc-date-quick button {
			flex: auto;
			height: 22px;
			padding: 0 5px;
			background: var(--cc-bg-hover);
			white-space: nowrap;
		}
		.cc-date-head {
			display: flex;
			align-items: center;
			gap: 3px;
			margin-bottom: 4px;
		}
		.cc-date-head > button:not(.cc-select) {
			display: grid;
			place-items: center;
			width: 24px;
			height: 26px;
		}
		.cc-date-head > input {
			width: 52px;
			text-align: center;
		}
		.cc-date-grid {
			display: grid;
			grid-template-columns: repeat(7, 1fr);
			gap: 1px;
			text-align: center;
			font-variant-numeric: tabular-nums;
		}
		.cc-date-week {
			padding: 3px 0;
			color: var(--cc-fg-subtle);
			font-size: 10px;
		}
		.cc-date-grid button {
			height: 28px;
			padding: 0;
		}
		.cc-date-grid button.other {
			color: var(--cc-fg-subtle);
		}
		.cc-date-card .cc-date-grid button.now {
			box-shadow: inset 0 0 0 1px var(--cc-accent);
		}
		.cc-date-card .cc-date-grid button.chosen {
			background: var(--cc-accent);
			color: var(--cc-fg-on-accent);
		}
		.cc-date-card .cc-date-clear {
			width: 100%;
			height: 26px;
			margin-top: 4px;
			color: var(--cc-fg-muted);
		}
	}
</style>
