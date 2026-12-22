<script lang="ts" generics="T extends Choice = string">
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { Select } from 'bits-ui';
	import { groupOptions, type Choice, type Option } from './options';

	/**
	 * A dropdown that looks the same on every system. Use it in place of
	 * `<select>`. Its size comes from the text around it; `class` or `style`
	 * set the width (the class must be `:global` in the parent).
	 */
	interface Props {
		value: T;
		options: readonly Option<T>[];
		/** Called when a person picks another option. Then `value` is the caller's to change; without it, bind `value`. */
		onchange?: (value: T) => void;
		/** Name for screen readers when there is no label around it. */
		label?: string;
		title?: string;
		/** Shown when no option has the value. */
		placeholder?: string;
		disabled?: boolean;
		/** Lower, for bars full of small controls. */
		small?: boolean;
		/** Takes the room that is left. */
		grow?: boolean;
		class?: string;
		style?: string;
	}
	let { value = $bindable(), options, onchange, label, title, placeholder = '', disabled = false, small = false, grow = false, class: className, style }: Props = $props();

	const groups = $derived(groupOptions(options));
	const at = $derived(options.findIndex((o) => o.value === value));
	const current = $derived(options[at]);
	const key = $derived(at < 0 ? '' : String(at));

	function pick(key: string) {
		const next = options[Number(key)];
		if (!key || !next || next.value === value) return;
		if (onchange) onchange(next.value);
		else value = next.value;
	}
	/** Letters search in the list; they are no shortcuts of the editor around it. */
	const own = (e: KeyboardEvent) => {
		if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key !== 'Escape' && !/^F\d+$/.test(e.key)) e.stopPropagation();
	};
</script>

<Select.Root type="single" bind:value={() => key, pick} {disabled} items={options.map((o, i) => ({ value: String(i), label: o.label, disabled: o.disabled }))}>
	<Select.Trigger class={['cc-select', small && 'cc-select--small', grow && 'cc-select--grow', className]} {style} aria-label={label} title={title ?? undefined} onkeydown={own}>
		{#if current?.color}<span class="cc-select-dot" style:background={current.color}></span>{/if}
		<span class="cc-select-text" class:cc-select-empty={!current} style:font-family={current?.font}>{current?.label ?? placeholder}</span>
		<ChevronDown size={12} class="cc-select-arrow" aria-hidden="true" />
	</Select.Trigger>
	<Select.Portal>
		<Select.Content class="cc-menu-content cc-select-list" sideOffset={3} align="start" collisionPadding={8} onkeydown={own}>
			<Select.Viewport>
				{#each groups as group, g (g)}
					<Select.Group>
						{#if group.name}<Select.GroupHeading class="cc-select-heading">{group.name}</Select.GroupHeading>{/if}
						{#each group.options as { option, key } (key)}
							<Select.Item value={key} label={option.label} disabled={option.disabled} class="cc-menu-item cc-select-item">
								{#snippet children({ selected })}
									<span class="cc-menu-check">{#if selected}<Check size={13} />{/if}</span>
									{#if option.color}<span class="cc-select-dot" style:background={option.color}></span>{/if}
									<span class="cc-menu-label" style:font-family={option.font}>{option.label}</span>
								{/snippet}
							</Select.Item>
						{/each}
					</Select.Group>
				{/each}
			</Select.Viewport>
		</Select.Content>
	</Select.Portal>
</Select.Root>

<style>
	:global {
		.cc-select {
			display: inline-flex;
			align-items: center;
			gap: 6px;
			box-sizing: border-box;
			min-width: 0;
			max-width: 100%;
			height: 26px;
			padding: 0 6px 0 8px;
			border: var(--cc-border-width) solid var(--cc-border);
			border-radius: var(--cc-radius-sm);
			background: var(--cc-bg-input);
			color: var(--cc-fg);
			font: inherit;
			font-weight: var(--cc-font-weight-normal);
			text-align: left;
			white-space: nowrap;
		}
		.cc-select:hover:not(:disabled),
		.cc-select[data-state='open'] {
			border-color: var(--cc-border-strong);
			background: color-mix(in srgb, var(--cc-fg) 5%, var(--cc-bg-input));
		}
		.cc-select:disabled {
			opacity: 0.5;
		}
		.cc-select--small {
			height: 22px;
			padding: 0 4px 0 6px;
			font-size: var(--cc-font-size-sm);
		}
		.cc-select--grow {
			flex: 1 1 0;
		}
		:root.cc-touch .cc-select {
			min-height: 34px;
		}
		.cc-select-text {
			flex: 1;
			overflow: hidden;
			text-overflow: ellipsis;
		}
		.cc-select-empty {
			color: var(--cc-fg-subtle);
		}
		.cc-select-arrow {
			flex: none;
			color: var(--cc-fg-muted);
			transition: transform var(--cc-duration-fast);
		}
		.cc-select[data-state='open'] .cc-select-arrow {
			transform: rotate(180deg);
		}
		.cc-select-dot {
			flex: none;
			width: 9px;
			height: 9px;
			border-radius: 50%;
		}
		.cc-menu-content.cc-select-list {
			z-index: calc(var(--cc-z-dialog) + 10);
			min-width: max(var(--bits-select-anchor-width), 80px);
			max-width: min(420px, calc(100vw - 16px));
			max-height: min(360px, var(--bits-select-content-available-height));
		}
		.cc-menu-item.cc-select-item {
			min-height: 26px;
		}
		.cc-select-item .cc-menu-label {
			overflow: hidden;
			text-overflow: ellipsis;
		}
		:root.cc-touch .cc-menu-item.cc-select-item {
			height: 38px;
		}
		.cc-select-heading {
			padding: 6px 8px 3px;
			color: var(--cc-fg-subtle);
			font-size: var(--cc-font-size-xs);
			font-weight: var(--cc-font-weight-semibold);
		}
	}
</style>
