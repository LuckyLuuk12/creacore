<script lang="ts">
	import { Dialog } from 'bits-ui';
	import { tick } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import FileIcon from '#lib/components/ui/FileIcon.svelte';
	import { ContextKeys } from '#lib/core/context/context-key-service.ts';
	import type { FilteredItem, QuickPickItem } from '#lib/core/quickinput/quick-input-service.ts';

	const app = getApp();
	const qi = app.quickInput;

	let selected = $state(0);
	let list: HTMLElement | undefined = $state();

	const result = $derived(qi.isOpen ? qi.filtered() : { items: [] as FilteredItem<QuickPickItem>[] });
	const items = $derived(result.items);

	// Reset selection when the result set changes.
	$effect(() => {
		void qi.value;
		const first = items.findIndex((i) => !i.item.disabled);
		selected = first < 0 ? 0 : first;
	});

	$effect(() => {
		app.context.set(ContextKeys.paletteOpen, qi.isOpen);
	});

	async function reveal() {
		await tick();
		list?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
	}

	function move(delta: number) {
		if (!items.length) return;
		selected = (selected + delta + items.length) % items.length;
		void reveal();
	}

	function onKeydown(event: KeyboardEvent) {
		switch (event.key) {
			case 'ArrowDown':
				move(1);
				break;
			case 'ArrowUp':
				move(-1);
				break;
			case 'PageDown':
				move(10);
				break;
			case 'PageUp':
				move(-10);
				break;
			case 'Enter': {
				const item = items[selected]?.item;
				if (item) qi.accept(item);
				break;
			}
			default:
				return;
		}
		event.preventDefault();
		event.stopPropagation();
	}

	/** Splits a label into highlighted / plain segments. */
	function segments(label: string, highlights: number[]) {
		const set = new Set(highlights);
		const out: { text: string; match: boolean }[] = [];
		for (let i = 0; i < label.length; i++) {
			const match = set.has(i);
			const last = out[out.length - 1];
			if (last && last.match === match) last.text += label[i];
			else out.push({ text: label[i]!, match });
		}
		return out;
	}
</script>

<Dialog.Root open={qi.isOpen} onOpenChange={(open) => !open && qi.cancel()}>
	<Dialog.Portal>
		<Dialog.Content class="palette" aria-label="Command palette">
			<Dialog.Title class="cc-sr-only">Command palette</Dialog.Title>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				class="palette-input"
				value={qi.value}
				oninput={(e) => qi.setValue(e.currentTarget.value)}
				onkeydown={onKeydown}
				placeholder={qi.placeholder}
				aria-label={qi.placeholder ?? 'Search'}
				aria-controls="palette-list"
				aria-activedescendant={items.length ? `palette-item-${selected}` : undefined}
				spellcheck="false"
				autocomplete="off"
				autofocus
			/>
			<div class="palette-list" id="palette-list" role="listbox" bind:this={list}>
				{#each items as { item, highlights }, index (`${item.id}:${index}`)}
					{@const Icon = item.icon}
					{#if item.group}<div class="palette-group" role="presentation">{item.group}</div>{/if}
					<div
						id="palette-item-{index}"
						class="palette-item"
						class:selected={index === selected}
						class:disabled={item.disabled}
						data-index={index}
						role="option"
						aria-selected={index === selected}
						aria-disabled={item.disabled}
						tabindex="-1"
						onpointermove={() => (selected = index)}
						onclick={() => qi.accept(item)}
						onkeydown={() => {}}
					>
						<span class="palette-icon">{#if item.fileIcon}<FileIcon name={item.fileIcon} size={16} />{:else if Icon}<Icon size={14} aria-hidden="true" />{/if}</span>
						<span class="palette-label">
							{#each segments(item.label, highlights) as segment, i (i)}{#if segment.match}<mark>{segment.text}</mark
									>{:else}{segment.text}{/if}{/each}
						</span>
						{#if item.description}<span class="palette-description">{item.description}</span>{/if}
						{#if item.hint}<kbd>{item.hint}</kbd>{/if}
					</div>
				{:else}
					<div class="palette-empty">{result.emptyMessage ?? 'No results'}</div>
				{/each}
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	:global(.palette) {
		position: fixed;
		top: 64px;
		left: 50%;
		z-index: var(--cc-z-overlay);
		width: min(640px, calc(100vw - 32px));
		transform: translateX(-50%);
		display: flex;
		flex-direction: column;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		box-shadow: var(--cc-shadow);
		outline: none;
		overflow: hidden;
	}
	.palette-input {
		height: 34px;
		margin: var(--cc-space-2);
		padding: 0 var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-focus-ring);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		font-size: var(--cc-font-size-md);
		outline: none;
	}
	.palette-list {
		max-height: min(420px, 60vh);
		overflow-y: auto;
		padding: 0 var(--cc-space-1) var(--cc-space-1);
	}
	.palette-group {
		padding: var(--cc-space-2) var(--cc-space-3) var(--cc-space-1);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.palette-item {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		height: 26px;
		padding: 0 var(--cc-space-3) 0 var(--cc-space-2);
		border-radius: var(--cc-radius-sm);
		font-size: var(--cc-font-size-sm);
		white-space: nowrap;
	}
	.palette-item.selected {
		background: var(--cc-bg-selected);
	}
	.palette-item.disabled {
		opacity: 0.45;
	}
	.palette-icon {
		display: grid;
		place-items: center;
		width: 16px;
		flex: none;
		color: var(--cc-fg-muted);
	}
	.palette-label {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.palette-label mark {
		background: none;
		color: var(--cc-accent);
		font-weight: var(--cc-font-weight-semibold);
	}
	.palette-description {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.palette-item kbd {
		margin-left: auto;
	}
	.palette-empty {
		padding: var(--cc-space-3);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-sm);
	}
</style>
