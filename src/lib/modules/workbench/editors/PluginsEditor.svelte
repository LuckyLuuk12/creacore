<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { ModuleInfo } from '#lib/app/module-host.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import { describePermission } from '#lib/modules/plugin-host/manifest.ts';
	import { moduleId, pluginState } from '#lib/modules/plugin-host/service.svelte.ts';
	import type { SingletonEditorModel } from './open.svelte';

	/**
	 * Lists every module (built-in plugin) with a switch. Changes apply
	 * immediately: no restart is needed.
	 */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as SingletonEditorModel);
	let busy = $state<string | undefined>();

	const installed = $derived(new Map(pluginState.service?.plugins.map((p) => [moduleId(p.manifest.id), p])));
	const modules = $derived(app.modules.list());
	const nameOf = (id: string) => modules.find((m) => m.id === id)?.name ?? id;
	const grouped = $derived.by(() => {
		const q = (model.query ?? '').trim().toLowerCase();
		const filtered = modules.filter(
			(m) => !q || [m.name, m.id, m.description ?? '', m.category ?? ''].some((s) => s.toLowerCase().includes(q))
		);
		const order = ['Installed', 'Core', 'Editors', 'Tools', 'Appearance', 'Help'];
		const categories = [...new Set(filtered.map((m) => m.category ?? 'Other'))].sort(
			(a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)
		);
		return categories.map((c) => [c, filtered.filter((m) => (m.category ?? 'Other') === c)] as const);
	});

	function stateLabel(m: ModuleInfo): string {
		switch (m.state) {
			case 'active':
				return 'Running';
			case 'disabled':
				return 'Off';
			case 'failed':
				return 'Failed';
			case 'activating':
				return 'Starting';
			default:
				return 'Ready (loads on first use)';
		}
	}

	/** Documents that would close because their editor type belongs to the module (or its dependents). */
	function affectedDocuments(moduleIds: string[]) {
		const types = new Set(app.editors.all().filter((t) => t.owner && moduleIds.includes(t.owner)).map((t) => t.typeId));
		return app.documents.all().filter((d) => types.has(d.typeId));
	}

	async function toggle(m: ModuleInfo, enabled: boolean) {
		busy = m.id;
		try {
			if (enabled) {
				await app.modules.enable(m.id);
				return;
			}
			const dependents = app.modules.dependents(m.id).filter((id) => app.modules.isEnabled(id));
			const documents = affectedDocuments([m.id, ...dependents]);
			const dirty = documents.filter((d) => d.dirty);
			if (dependents.length || dirty.length) {
				const lines = [];
				if (dependents.length) lines.push(`These plugins depend on it and are turned off too: ${dependents.map(nameOf).join(', ')}.`);
				if (dirty.length) lines.push(`Unsaved changes in ${dirty.map((d) => `"${d.title}"`).join(', ')} will be lost.`);
				const choice = await app.dialogs.confirm({
					title: `Turn off "${m.name}"?`,
					message: lines.join('\n\n'),
					buttons: [
						{ id: 'off', label: 'Turn Off', kind: dirty.length ? 'danger' : 'primary' },
						{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
					],
					cancelId: 'cancel'
				});
				if (choice !== 'off') return;
			}
			await app.modules.disable(m.id);
		} catch (error) {
			app.reportError(error, enabled ? `Could not turn on "${m.name}"` : `Could not turn off "${m.name}"`);
		} finally {
			busy = undefined;
		}
	}
</script>

<div class="plugins">
	<header>
		<SearchInput bind:value={model.query!} placeholder="Search plugins" label="Search plugins" autofocus />
		<p>Plugins turn on and off immediately. Their panels, commands, menu entries and toolbar buttons appear or disappear without a restart.</p>
		{#if app.modules.isEnabled('plugin-host')}
			<div class="actions">
				<Button size="sm" onclick={() => void app.run('plugins.install')}>Install a Plugin…</Button>
				<Button size="sm" onclick={() => void app.run('plugins.new')}>New Plugin…</Button>
				<Button size="sm" onclick={() => void app.run('plugins.loadFolder')}>Load From a Folder…</Button>
				{#if [...installed.values()].some((p) => p.folder)}<Button size="sm" onclick={() => void app.run('plugins.reload')}>Reload</Button>{/if}
			</div>
		{/if}
	</header>
	<div class="body">
		{#each grouped as [category, items] (category)}
			<section>
				<h2>{category}</h2>
				{#each items as m (m.id)}
					{@const plugin = installed.get(m.id)}
					<div class="plugin" class:off={!m.enabled}>
						<div class="info">
							<div class="title">
								<span class="name">{m.name}</span>
								<code>{m.id}</code>
								<span class="state" data-state={m.state}>{stateLabel(m)}</span>
							</div>
							{#if m.description}<p class="description">{m.description}</p>{/if}
							{#if plugin}
								<p class="meta">Version {plugin.manifest.version}{plugin.manifest.author ? `, by ${plugin.manifest.author}` : ''}{plugin.folder ? `, in development in ${plugin.folder}` : ''}</p>
								<p class="meta">{plugin.granted.length ? `May: ${plugin.granted.map((p) => describePermission(p)?.toLowerCase()).join('; ')}` : 'Has no access to your files, your text or the internet'}</p>
								<div class="actions"><Button size="sm" onclick={() => void app.run('plugins.uninstall', plugin.manifest.id)}>Uninstall</Button></div>
							{:else if m.dependencies.length}
								<p class="meta">Requires {m.dependencies.map(nameOf).join(', ')}</p>
							{/if}
							{#if m.error}<p class="error">{m.error}</p>{/if}
						</div>
						<label class="switch" title={m.required ? 'Required by the application' : m.enabled ? 'Turn off' : 'Turn on'}>
							<input
								type="checkbox"
								role="switch"
								checked={m.enabled}
								disabled={m.required || busy === m.id}
								aria-label="{m.name} enabled"
								onchange={(e) => toggle(m, e.currentTarget.checked)}
							/>
							<span class="track"><span class="thumb"></span></span>
						</label>
					</div>
				{/each}
			</section>
		{:else}
			<EmptyState title="No plugins found">Try a different search.</EmptyState>
		{/each}
	</div>
</div>

<style>
	.plugins {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	header {
		padding: var(--cc-space-4) var(--cc-space-5) var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	header p {
		margin: var(--cc-space-2) 0 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.body {
		flex: 1;
		overflow: auto;
		padding: 0 var(--cc-space-5) var(--cc-space-6);
	}
	section {
		max-width: 820px;
	}
	h2 {
		margin: var(--cc-space-5) 0 var(--cc-space-2);
		font-size: var(--cc-font-size-lg);
		font-weight: var(--cc-font-weight-semibold);
	}
	.plugin {
		display: flex;
		align-items: center;
		gap: var(--cc-space-4);
		padding: var(--cc-space-3) var(--cc-space-4);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		margin-bottom: var(--cc-space-2);
		background: var(--cc-bg-panel);
	}
	.plugin.off .info {
		opacity: 0.6;
	}
	.info {
		flex: 1;
		min-width: 0;
	}
	.title {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--cc-space-1) var(--cc-space-3);
	}
	.name {
		font-weight: var(--cc-font-weight-semibold);
	}
	code {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.state {
		padding: 0 var(--cc-space-2);
		border-radius: 999px;
		background: var(--cc-bg-active);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.state[data-state='active'] {
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
	}
	.state[data-state='failed'] {
		background: var(--cc-danger);
		color: var(--cc-fg-on-accent);
	}
	.description,
	.meta,
	.error {
		margin: var(--cc-space-1) 0 0;
		font-size: var(--cc-font-size-sm);
		color: var(--cc-fg-muted);
	}
	.meta {
		font-size: var(--cc-font-size-xs);
		color: var(--cc-fg-subtle);
	}
	.error {
		color: var(--cc-danger);
	}
	.switch {
		position: relative;
		flex: none;
		cursor: pointer;
	}
	.switch input {
		position: absolute;
		opacity: 0;
		inset: 0;
		margin: 0;
		cursor: inherit;
	}
	.track {
		display: block;
		width: 34px;
		height: 18px;
		border-radius: 999px;
		background: var(--cc-border-strong);
		transition: background var(--cc-duration-fast);
	}
	.thumb {
		display: block;
		width: 14px;
		height: 14px;
		margin: 2px;
		border-radius: 50%;
		background: var(--cc-fg-on-accent);
		transition: transform var(--cc-duration-fast);
	}
	.switch input:checked + .track {
		background: var(--cc-accent);
	}
	.switch input:checked + .track .thumb {
		transform: translateX(16px);
	}
	.switch input:disabled + .track {
		opacity: 0.5;
	}
	.switch input:focus-visible + .track {
		outline: 2px solid var(--cc-focus-ring);
		outline-offset: 2px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-2);
		margin-top: var(--cc-space-2);
	}
</style>
