<script lang="ts">
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import '@xterm/xterm/css/xterm.css';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import FolderInput from '@lucide/svelte/icons/folder-input';
	import TerminalIcon from '@lucide/svelte/icons/square-terminal';
	import { getApp } from '#lib/app/app-context.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { terminalService } from './index';

	let { panel: _panel }: PanelProps = $props();
	const app = getApp();
	const service = $derived(terminalService());
	let viewport = $state<HTMLElement>();

	const active = $derived(service?.active);
	const desktop = isTauri();

	// Show the active session's view and keep it sized to the panel.
	$effect(() => {
		const session = active;
		if (!session || !viewport) return;
		session.attach(viewport);
		const observer = new ResizeObserver(() => session.layout());
		observer.observe(viewport);
		return () => observer.disconnect();
	});

	// The first time the panel is shown, a terminal starts in the active file's folder.
	$effect(() => {
		if (desktop && service && service.sessions.length === 0) void service.create();
	});
</script>

<div class="terminal-panel">
	{#if !desktop || !service}
		<EmptyState title="Terminal needs the desktop app">The browser preview cannot start processes.</EmptyState>
	{:else}
		<div class="viewport" bind:this={viewport}></div>
		<aside class="sessions" aria-label="Terminals">
			<HideableGroup group="terminal.actions" label="Terminal Buttons">
				<div class="actions">
					<Hideable id="terminal.new" label="New Terminal">
						<IconButton icon={Plus} size={14} label="New terminal" shortcut={app.keybindings.labelFor('terminal.new')} onclick={() => void service.create()} />
					</Hideable>
					<Hideable id="terminal.openInFolder" label="Open in Folder of Active File">
						<IconButton
							icon={FolderInput}
							size={14}
							label="Open in folder of active file"
							disabled={!app.editorArea.activeDocument?.resource}
							onclick={() => app.run('terminal.openActiveFileFolder')}
						/>
					</Hideable>
					<Hideable id="terminal.kill" label="Kill Terminal">
						<IconButton icon={Trash} size={14} label="Kill terminal" disabled={!active} onclick={() => void service.kill()} />
					</Hideable>
				</div>
			</HideableGroup>
			<ul>
				{#each service.sessions as session (session.id)}
					<li>
						<button
							type="button"
							class:active={session.id === active?.id}
							title={[session.shell, session.cwd, session.used ? '' : 'Unused: follows the active file'].filter(Boolean).join('\n')}
							onclick={() => (service.activeId = session.id)}
						>
							<TerminalIcon size={13} aria-hidden="true" />
							<span class="label">{session.title}</span>
							{#if session.exited}<span class="badge">ended</span>{/if}
						</button>
					</li>
				{/each}
			</ul>
		</aside>
	{/if}
</div>

<style>
	.terminal-panel {
		display: flex;
		height: 100%;
		background: var(--cc-bg-panel);
	}
	.viewport {
		flex: 1;
		min-width: 0;
		padding: var(--cc-space-1) 0 0 var(--cc-space-3);
		overflow: hidden;
	}
	.viewport :global(.cc-terminal-host) {
		height: 100%;
	}
	.viewport :global(.xterm-viewport) {
		background-color: transparent !important;
	}
	.sessions {
		display: flex;
		flex-direction: column;
		width: 180px;
		flex: none;
		border-left: var(--cc-border-width) solid var(--cc-border);
		overflow: auto;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		padding: var(--cc-space-1);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	ul {
		margin: 0;
		padding: var(--cc-space-1);
		list-style: none;
	}
	li button {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		width: 100%;
		padding: var(--cc-space-1) var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		text-align: left;
	}
	li button:hover {
		background: var(--cc-bg-hover);
	}
	li button.active {
		background: var(--cc-bg-selected);
		color: var(--cc-fg);
	}
	.label {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.badge {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>
