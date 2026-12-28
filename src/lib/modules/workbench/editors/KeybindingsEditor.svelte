<script lang="ts">
	import Pencil from '@lucide/svelte/icons/pencil';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { getApp } from '#lib/app/app-context.ts';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { commandLabel } from '#lib/core/commands/command-registry.ts';
	import { keybindingFromEvent } from '#lib/core/keybindings/keybinding.ts';
	import type { UserKeybinding } from '#lib/core/keybindings/keybinding-service.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { SingletonEditorModel } from './open.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as SingletonEditorModel);

	let recordingFor = $state<string | undefined>(undefined);

	const rows = $derived.by(() => {
		const query = (model.query ?? '').trim().toLowerCase();
		return app.commands
			.all()
			.map((command) => {
				const bindings = app.keybindings.forCommand(command.id);
				return {
					command,
					label: commandLabel(command),
					keys: bindings.map((b) => app.keybindings.format(b.key)),
					// 'ctrl' finds them too where the key is called otherwise.
					plain: bindings.map((b) => b.key),
					source: bindings.some((b) => b.source === 'user') ? 'User' : bindings.length ? 'Default' : '',
					when: command.when ?? ''
				};
			})
			.filter(
				(r) =>
					!query ||
					r.label.toLowerCase().includes(query) ||
					r.command.id.toLowerCase().includes(query) ||
					[...r.keys, ...r.plain].some((k) => k.toLowerCase().includes(query))
			)
			.sort((a, b) => a.label.localeCompare(b.label));
	});

	function userBindings(): UserKeybinding[] {
		return [...app.settings.get('workbench.keybindings')];
	}

	/** Replaces all bindings of a command with `key` (removing its defaults). */
	function assign(commandId: string, key: string) {
		const defaults = app.keybindings.forCommand(commandId).filter((b) => b.source === 'default');
		const next = userBindings().filter((b) => b.command !== commandId && b.command !== `-${commandId}`);
		for (const d of defaults) next.push({ key: d.key, command: `-${commandId}` });
		next.push({ key, command: commandId });
		app.settings.set('workbench.keybindings', next);
	}

	function reset(commandId: string) {
		app.settings.set(
			'workbench.keybindings',
			userBindings().filter((b) => b.command !== commandId && b.command !== `-${commandId}`)
		);
	}

	function hasUserEntries(commandId: string) {
		return userBindings().some((b) => b.command === commandId || b.command === `-${commandId}`);
	}

	// While recording, a capture-phase listener receives the keystroke before
	// the global dispatcher, so the shortcut being recorded does not execute.
	$effect(() => {
		const commandId = recordingFor;
		if (!commandId) return;
		const onKey = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
				recordingFor = undefined;
				return;
			}
			const key = keybindingFromEvent(event);
			if (!key) return; // modifier only: keep waiting
			assign(commandId, key);
			recordingFor = undefined;
		};
		window.addEventListener('keydown', onKey, { capture: true });
		return () => window.removeEventListener('keydown', onKey, { capture: true });
	});
</script>

<div class="keybindings">
	<div class="header">
		<SearchInput bind:value={model.query!} placeholder="Search commands or keys" label="Search keybindings" autofocus />
		{#if app.keybindings.problems().length}
			<div class="problems" role="alert">
				{#each app.keybindings.problems() as problem, i (i)}
					<div>{problem.binding.key} → {problem.binding.command}: {problem.message}</div>
				{/each}
			</div>
		{/if}
	</div>
	<div class="table" role="table" aria-label="Keyboard shortcuts">
		<div class="row head" role="row">
			<span role="columnheader">Command</span>
			<span role="columnheader">Keybinding</span>
			<span role="columnheader">When</span>
			<span role="columnheader">Source</span>
			<span></span>
		</div>
		{#each rows as row (row.command.id)}
			<div class="row" class:recording={recordingFor === row.command.id} role="row">
				<span class="command" role="cell" title={row.command.id}>
					{row.label}
					<code>{row.command.id}</code>
				</span>
				<span role="cell">
					{#if recordingFor === row.command.id}
						<em class="prompt">Press the desired key combination, Esc to cancel</em>
					{:else}
						{#each new Set(row.keys) as key (key)}<kbd>{key}</kbd>{' '}{/each}
					{/if}
				</span>
				<span class="when" role="cell"><code>{row.when}</code></span>
				<span class="source" role="cell">{row.source}</span>
				<span class="actions" role="cell">
					<IconButton icon={Pencil} size={13} label="Change keybinding" onclick={() => (recordingFor = row.command.id)} />
					{#if hasUserEntries(row.command.id)}
						<IconButton icon={RotateCcw} size={13} label="Reset to default" onclick={() => reset(row.command.id)} />
					{/if}
				</span>
			</div>
		{/each}
	</div>
</div>

<style>
	.keybindings {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	.header {
		padding: var(--cc-space-4) var(--cc-space-6) var(--cc-space-3);
	}
	.problems {
		margin-top: var(--cc-space-2);
		color: var(--cc-warning);
		font-size: var(--cc-font-size-xs);
	}
	.table {
		flex: 1;
		overflow: auto;
		padding: 0 var(--cc-space-6) var(--cc-space-6);
	}
	.row {
		display: grid;
		grid-template-columns: minmax(240px, 2fr) minmax(160px, 1fr) minmax(120px, 1fr) 70px 64px;
		align-items: center;
		gap: var(--cc-space-3);
		min-height: 28px;
		padding: 0 var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
	}
	.row:not(.head):hover {
		background: var(--cc-bg-hover);
	}
	.row.recording {
		background: var(--cc-accent-muted);
	}
	.head {
		position: sticky;
		top: 0;
		background: var(--cc-bg-editor);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: var(--cc-font-weight-semibold);
	}
	.command {
		display: flex;
		align-items: baseline;
		gap: var(--cc-space-2);
		overflow: hidden;
		white-space: nowrap;
	}
	code {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.source {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.prompt {
		color: var(--cc-accent);
		font-size: var(--cc-font-size-xs);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		visibility: hidden;
	}
	.row:hover .actions,
	.row.recording .actions {
		visibility: visible;
	}
</style>
