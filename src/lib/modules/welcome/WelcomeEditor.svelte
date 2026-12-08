<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import FolderRow from '#lib/workspace/components/FolderRow.svelte';
	import { commandLabel } from '#lib/core/commands/command-registry.ts';
		import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';

	let {}: EditorProps = $props();
	const app = getApp();

	const startCommands = ['workspace.openFolder', 'workbench.newWindow', 'scratch.new', 'workbench.showCommands', 'workbench.quickOpen'];

	/** Height of one recent row; the list shows as many as fit, never in two columns. */
	const ROW = 30;
	let listHeight = $state(0);
	const fit = $derived(Math.max(3, Math.floor(listHeight / ROW)));
	const recent = $derived(app.project.recent);
	const overflow = $derived(recent.length > fit);
	const shown = $derived(recent.slice(0, overflow ? fit - 1 : fit));

	const configureCommands = ['preferences.openSettings', 'preferences.openKeybindings', 'preferences.selectTheme'];

	const available = (ids: string[]) =>
		ids.map((id) => app.commands.get(id)).filter((c) => c && app.commands.isAvailable(c.id)) as NonNullable<
			ReturnType<typeof app.commands.get>
		>[];
</script>

<div class="welcome">
	<header>
		<h1>CreaCore</h1>
		<p>A modular desktop environment for creative work. {app.info?.version ? `Version ${app.info.version}.` : ''}</p>
	</header>

	<div class="columns">
		<section class="primary">
			<h2>Start</h2>
			<ul>
				{#each available(startCommands) as command (command.id)}
					{@const Icon = command.icon}
					<li>
						<button type="button" class="link" onclick={() => app.run(command.id)}>
							{#if Icon}<Icon size={15} aria-hidden="true" />{/if}
							{command.title}
						</button>
						{#if app.keybindings.labelFor(command.id)}<kbd>{app.keybindings.labelFor(command.id)}</kbd>{/if}
					</li>
				{/each}
			</ul>

			<h2>Recent</h2>
			<div class="recent" bind:clientHeight={listHeight}>
				{#if recent.length === 0}
					<p class="muted">Folders you open appear here.</p>
				{:else}
					<ul>
						{#each shown as folder (folder)}
							<FolderRow {folder} height={ROW} />
						{/each}
						{#if overflow}
							<li class="recent-row" style:height="{ROW}px">
								<button type="button" class="link" onclick={() => app.run('workspace.openRecent')}>More… ({recent.length - shown.length})</button>
							</li>
						{/if}
					</ul>
				{/if}
			</div>
		</section>

		<section>
			<h2>Configure</h2>
			<ul>
				{#each available(configureCommands) as command (command.id)}
					<li>
						<button type="button" class="link" onclick={() => app.run(command.id)}>{commandLabel(command)}</button>
						{#if app.keybindings.labelFor(command.id)}<kbd>{app.keybindings.labelFor(command.id)}</kbd>{/if}
					</li>
				{/each}
			</ul>

			<h2>Layouts</h2>
			<ul>
				{#each app.workspaces.all() as workspace (workspace.id)}
					<li>
						<button type="button" class="link" onclick={() => app.workbench.switchWorkspace(workspace.id)}>
							{workspace.label}
						</button>
						<span class="muted">
							{workspace.id === app.workbench.activeWorkspaceId ? 'current' : (workspace.description ?? '')}
						</span>
					</li>
				{/each}
			</ul>

			<h2>Modules</h2>
			<ul>
				{#each app.modules.list() as module (module.id)}
					<li><span>{module.name}</span><span class="muted">{module.state}</span></li>
				{/each}
			</ul>
		</section>
	</div>
</div>

<style>
	.welcome {
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
		height: 100%;
		overflow: auto;
		padding: 40px 48px;
		background: var(--cc-bg-editor);
	}
	header h1 {
		margin: 0;
		font-size: 28px;
		font-weight: var(--cc-font-weight-normal);
	}
	header p {
		margin: var(--cc-space-2) 0 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-lg);
	}
	.columns {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
		max-width: 980px;
		/* Side by side, the row fills the page so Recent can grow; stacked, rows keep their content height. */
		grid-auto-rows: minmax(min-content, 1fr);
		gap: 48px;
		flex: 1 0 auto;
		margin-top: 40px;
	}
	.primary {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	/* Takes the rest of the column's height; rows that do not fit go behind "More…". */
	.recent {
		flex: 1;
		min-height: 150px;
		overflow: hidden;
	}
	.recent ul {
		margin: 0;
	}
	h2 {
		margin: 0 0 var(--cc-space-3);
		font-size: var(--cc-font-size-lg);
		font-weight: var(--cc-font-weight-normal);
	}
	ul {
		list-style: none;
		margin: 0 0 32px;
		padding: 0;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--cc-space-4);
		height: 28px;
	}
	.link {
		display: inline-flex;
		align-items: center;
		gap: var(--cc-space-2);
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		font-size: var(--cc-font-size-md);
	}
	.link:hover {
		text-decoration: underline;
	}
	.muted {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-sm);
	}
</style>
