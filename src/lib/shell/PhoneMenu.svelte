<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Menu from '@lucide/svelte/icons/menu';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import { evaluateWhen } from '#lib/core/context/when.ts';
	import { isSubmenu, type MenuEntry } from '#lib/core/menus/menu-registry.ts';
	import { BackPriority, onBack } from '#lib/core/platform/back.ts';

	/**
	 * The title bar menus on phones: one button opens them as a full-screen
	 * sheet with large rows; a menu or submenu opens in its place, and back
	 * (the arrow, the phone's back button or Escape) returns a level.
	 */
	const app = getApp();
	let open = $state(false);
	/** The menus opened, from the top level down: ids with their titles. */
	let trail = $state<{ id: string; title: string }[]>([]);

	const visible = (entry: MenuEntry): boolean =>
		evaluateWhen(entry.when, app.context) && (isSubmenu(entry) ? hasItems(entry.submenu) : app.commands.isAvailable(entry.command));
	function hasItems(menuId: string): boolean {
		return app.menus.groupedItems(menuId).some((group) => group.some(visible));
	}

	const top = $derived(app.menus.menus().filter((m) => hasItems(m.id)));
	const current = $derived(trail.at(-1));
	const groups = $derived(current ? app.menus.groupedItems(current.id).map((g) => g.filter(visible)).filter((g) => g.length) : []);

	function show() {
		trail = [];
		open = true;
	}
	function close() {
		open = false;
		trail = [];
	}
	function back() {
		if (trail.length) trail = trail.slice(0, -1);
		else close();
	}
	function run(entry: MenuEntry) {
		if (isSubmenu(entry)) {
			trail = [...trail, { id: entry.submenu, title: entry.title }];
			return;
		}
		close();
		void app.run(entry.command, ...(entry.args ?? []));
	}

	$effect(() => {
		if (!open) return;
		const stop = onBack(() => {
			back();
			return true;
		}, BackPriority.overlay);
		const key = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			back();
		};
		window.addEventListener('keydown', key);
		return () => {
			stop();
			window.removeEventListener('keydown', key);
		};
	});
</script>

<button type="button" class="trigger" aria-label="Menu" title="Menu" aria-expanded={open} onclick={show}>
	<Menu size={20} aria-hidden="true" />
</button>

{#if open}
	<div class="sheet" role="dialog" aria-modal="true" aria-label={current?.title ?? 'Menu'}>
		<header>
			<button type="button" class="icon" aria-label={current ? 'Back' : 'Close'} onclick={back}>
				{#if current}<ChevronLeft size={22} />{:else}<X size={22} />{/if}
			</button>
			<h2>{current?.title ?? 'Menu'}</h2>
		</header>
		<nav>
			{#if !current}
				<ul>
					{#each top as menu (menu.id)}
						<li>
							<button type="button" class="row" onclick={() => (trail = [{ id: menu.id, title: menu.title }])}>
								<span class="label">{menu.title}</span>
								<ChevronRight size={18} aria-hidden="true" />
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				{#each groups as group, index (index)}
					<ul class:separated={index > 0}>
						{#each group as entry (isSubmenu(entry) ? `sub:${entry.submenu}` : `cmd:${entry.command}:${entry.title ?? ''}`)}
							{@const disabled = !isSubmenu(entry) && !app.commands.isEnabled(entry.command)}
							{@const toggled = !isSubmenu(entry) && entry.toggled ? evaluateWhen(entry.toggled, app.context) : false}
							<li>
								<button type="button" class="row" {disabled} onclick={() => run(entry)}>
									<span class="label">{isSubmenu(entry) ? entry.title : (entry.title ?? app.commands.get(entry.command)?.title ?? entry.command)}</span>
									{#if isSubmenu(entry)}
										<ChevronRight size={18} aria-hidden="true" />
									{:else if toggled}
										<Check size={18} aria-label="on" />
									{/if}
								</button>
							</li>
						{/each}
					</ul>
				{/each}
			{/if}
		</nav>
	</div>
{/if}

<style>
	.trigger {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 36px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
	}
	.trigger:active {
		background: var(--cc-bg-active);
	}
	.sheet {
		position: fixed;
		inset: 0;
		z-index: var(--cc-z-overlay);
		display: flex;
		flex-direction: column;
		/* Clear of the status and navigation bars, like the app itself. */
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
		background: var(--cc-bg-panel);
		color: var(--cc-fg);
		animation: slide-in 160ms cubic-bezier(0.2, 0.9, 0.3, 1);
	}
	@keyframes slide-in {
		from {
			opacity: 0;
			transform: translateY(12px);
		}
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-height: 52px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	h2 {
		margin: 0;
		font-size: 1.1rem;
		font-weight: 600;
	}
	.icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		border: none;
		border-radius: 50%;
		background: transparent;
		color: var(--cc-fg);
	}
	.icon:active {
		background: var(--cc-bg-active);
	}
	nav {
		flex: 1;
		overflow-y: auto;
		padding: var(--cc-space-2) 0;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	ul.separated {
		margin-top: var(--cc-space-2);
		padding-top: var(--cc-space-2);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
		width: 100%;
		min-height: 52px;
		padding: 0 var(--cc-space-4, 16px);
		border: none;
		background: transparent;
		color: var(--cc-fg);
		font-size: 1rem;
		text-align: left;
	}
	.row:active:not(:disabled) {
		background: var(--cc-bg-active);
	}
	.row:disabled {
		opacity: 0.45;
	}
	.row :global(svg) {
		flex: none;
		color: var(--cc-fg-muted);
	}
	.label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
