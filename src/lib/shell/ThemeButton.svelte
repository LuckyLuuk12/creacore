<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import SunMoon from '@lucide/svelte/icons/sun-moon';
	import { getApp } from '#lib/app/app-context.ts';
	import { SYSTEM_THEME } from '#lib/core/theme/theme-service.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { getToolbarOrientation } from './toolbar-context';

	/**
	 * Toolbar theme button: toggles light and dark, or, once custom themes
	 * exist, opens a list of every theme to pick from.
	 */
	const app = getApp();
	const orientation = getToolbarOrientation();
	const vertical = $derived(orientation() === 'vertical');
	const themes = $derived(app.theme.themes());
	const hasCustom = $derived(themes.some((t) => t.custom));
	const selected = $derived(app.settings.get('workbench.colorTheme') ?? SYSTEM_THEME);
	const side = $derived.by(() => {
		const position = app.settings.get('workbench.toolbar.position');
		return position === 'right' ? 'left' : position === 'top' ? 'bottom' : 'right';
	});
	const size = $derived(vertical ? 20 : 16);
	const choices = $derived([{ id: SYSTEM_THEME, label: 'System', custom: false }, ...themes]);
</script>

{#if !hasCustom}
	<IconButton icon={SunMoon} label="Toggle Light/Dark" {size} onclick={() => app.run('preferences.toggleTheme')} />
{:else}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<IconButton {...props} icon={SunMoon} label="Color Theme: {app.theme.current.label}" {size} />
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Portal>
			<DropdownMenu.Content class="cc-menu-content" {side} align={vertical ? 'end' : 'center'} sideOffset={4}>
				<DropdownMenu.RadioGroup value={selected} onValueChange={(id) => app.settings.set('workbench.colorTheme', id)}>
					{#each choices as theme, i (theme.id)}
						{#if i > 0 && theme.custom && !choices[i - 1]!.custom}<DropdownMenu.Separator class="cc-menu-separator" />{/if}
						<DropdownMenu.RadioItem class="cc-menu-item" value={theme.id}>
							{#snippet children({ checked })}
								<span class="cc-menu-check">{#if checked}&#8226;{/if}</span>
								<span class="cc-menu-label">{theme.label}</span>
							{/snippet}
						</DropdownMenu.RadioItem>
					{/each}
				</DropdownMenu.RadioGroup>
				<DropdownMenu.Separator class="cc-menu-separator" />
				<DropdownMenu.Item class="cc-menu-item" onSelect={() => app.run('preferences.toggleTheme')}>
					<span class="cc-menu-check"></span>
					<span class="cc-menu-label">Toggle Light/Dark</span>
				</DropdownMenu.Item>
				{#if app.commands.isAvailable('preferences.openThemeEditor')}
					<DropdownMenu.Item class="cc-menu-item" onSelect={() => app.run('preferences.openThemeEditor')}>
						<span class="cc-menu-check"></span>
						<span class="cc-menu-label">Theme Editor…</span>
					</DropdownMenu.Item>
				{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Portal>
	</DropdownMenu.Root>
{/if}
