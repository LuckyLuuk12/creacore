<script lang="ts">
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import { getApp } from '#lib/app/app-context.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { converter, nativeErrorMessage, type ConvertFormat, type ConvertTool } from '#lib/app/native-project.ts';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { OperationCancelledError } from '#lib/core/notifications/notification-service.ts';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { downloadTools, resetFormats } from './convert';
	import { megabytes, removeTool, webTools, type WebTool } from './p2r3/tools';
	import { webFormats, type WebFormat } from './p2r3/client';

	let {}: EditorProps = $props();
	const app = getApp();

	/** Overview of the conversion tools that were found and the formats they cover. */
	let tools = $state<ConvertTool[]>([]);
	let formats = $state<ConvertFormat[]>([]);
	let error = $state<string | undefined>(undefined);
	let loading = $state(false);
	/** Tools being installed, by id. */
	let installing = $state<string[]>([]);
	const missing = $derived(tools.filter((t) => !t.available && t.package));

	async function install(list: ConvertTool[]) {
		for (const tool of list) {
			installing = [...installing, tool.id];
			try {
				const catalog = await converter.install(tool.id);
				tools = catalog.tools;
				formats = catalog.formats;
				resetFormats();
				const now = catalog.tools.find((t) => t.id === tool.id);
				if (now?.available) app.notifications.success(`${tool.label} is installed`);
				else app.notifications.warn(`${tool.label} was not found after installing`, 'If the installer finished, use Search for tools again.');
			} catch (e) {
				app.notifications.error(`Could not install ${tool.label}`, nativeErrorMessage(e));
			} finally {
				installing = installing.filter((id) => id !== tool.id);
			}
		}
	}

	async function copyCommand(command: string) {
		await navigator.clipboard.writeText(command);
		app.notifications.info('Copied the install command', command);
	}

	/** Formats of p2r3/convert, which does most conversions. */
	let web = $state<WebFormat[]>([]);
	let webError = $state<string | undefined>(undefined);
	let webLoading = $state(true);

	/** Tools of p2r3/convert that are not in the installer. */
	let extra = $state<WebTool[]>([]);
	/** The one being downloaded or removed. */
	let busy = $state<string | undefined>(undefined);

	const loadExtra = async () => {
		extra = await webTools().catch(() => []);
	};

	async function change(tool: WebTool) {
		busy = tool.id;
		try {
			if (tool.installed) await removeTool(tool.id);
			else await downloadTools(app, [tool]);
		} catch (e) {
			if (!(e instanceof OperationCancelledError)) app.notifications.error(tool.installed ? `Could not remove ${tool.label}` : 'Download failed', nativeErrorMessage(e));
		} finally {
			busy = undefined;
			await loadExtra();
		}
	}

	const webCategories = $derived.by(() => {
		const map = new Map<string, WebFormat[]>();
		for (const f of web) {
			const name = f.categories[0] ?? 'other';
			map.set(name, [...(map.get(name) ?? []), f]);
		}
		return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, list]) => [name, list.sort((a, b) => a.name.localeCompare(b.name))] as const);
	});

	/** Formats only the installed programs know. */
	const nativeOnly = $derived.by(() => {
		const known = new Set(web.map((f) => f.extension.toLowerCase()));
		const map = new Map<string, ConvertFormat[]>();
		for (const f of formats) {
			if (f.extensions.some((e) => known.has(e))) continue;
			map.set(f.category, [...(map.get(f.category) ?? []), f]);
		}
		return [...map.entries()];
	});

	async function loadWeb() {
		webLoading = true;
		webError = undefined;
		try {
			web = await webFormats();
		} catch (e) {
			webError = e instanceof Error ? e.message : String(e);
		} finally {
			webLoading = false;
		}
	}

	async function load(refresh = false) {
		if (!converter.available()) return;
		loading = true;
		error = undefined;
		try {
			const catalog = await converter.catalog(refresh);
			tools = catalog.tools;
			formats = catalog.formats;
			if (refresh) resetFormats();
		} catch (e) {
			error = nativeErrorMessage(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void load();
		void loadWeb();
		void loadExtra();
	});

	const direction = (f: WebFormat) => (f.from && f.to ? 'reads and writes' : f.from ? 'reads only' : 'writes only');
</script>

<div class="tools">
	<header>
		<h1>Conversion Tools</h1>
		<IconButton icon={RefreshCw} size={14} label="Search for tools again" disabled={loading} onclick={() => load(true)} />
	</header>
	<p class="intro">
		Files are converted with <strong>convert.to.it</strong> (p2r3/convert), built into the app. It finds a chain of its tools from the
		source format to the target, preferring routes that lose no quality, and runs on this computer. Use "Convert To…" in the explorer or
		on an editor tab, or rename a file to another extension.
	</p>
	{#if webLoading}
		<p class="message">Loading convert.to.it…</p>
	{:else if webError}
		<p class="message">{webError}</p>
	{:else}
		<p class="message">{web.length} formats: {web.filter((f) => f.from).length} it reads and {web.filter((f) => f.to).length} it writes.</p>
	{/if}

	{#if extra.length}
		<h2>Tools to download</h2>
		<p class="intro">
			These are not in the installer, because they are large or few people need them. CreaCore asks before it downloads one for a
			conversion. They come from CreaCore's releases on GitHub, and every file is checked.
		</p>
		<ul class="list">
			{#each extra as tool (tool.id)}
				<li class:missing={!tool.installed}>
					<span class="state">
						{#if tool.installed}<Check size={14} />{:else}<X size={14} />{/if}
					</span>
					<span class="name">{tool.label}</span>
					<span class="detail wrap">
						{tool.description}
						{tool.installed ? `${megabytes(tool.size)} on disk.` : `${megabytes(tool.download)} to download.`}
						{#if tool.caution && !tool.installed}<br />{tool.caution}{/if}
					</span>
					<span class="actions">
						<button type="button" class="install" disabled={busy !== undefined} onclick={() => change(tool)}>
							{#if tool.installed}
								<Trash2 size={12} />
								{busy === tool.id ? 'Removing…' : 'Remove'}
							{:else}
								<Download size={12} />
								{busy === tool.id ? 'Downloading…' : 'Download'}
							{/if}
						</button>
					</span>
				</li>
			{/each}
		</ul>
	{/if}

	<h2>Installed programs</h2>
	{#if !converter.available()}
		<p class="message">Installed programs are used in the desktop app only.</p>
	{:else if error}
		<p class="message">{error}</p>
	{:else}
		<p class="intro">
			When convert.to.it has no route or its route fails, these programs are tried (unless "Use Installed Programs" is off). FFmpeg is
			the main one: convert.to.it's own FFmpeg cannot run inside the app, so most video conversions need it.
		</p>
		<ul class="list">
			{#each tools as tool (tool.id)}
				<li class:missing={!tool.available}>
					<span class="state">
						{#if tool.available}<Check size={14} />{:else}<X size={14} />{/if}
					</span>
					<span class="name">{tool.label}</span>
					<span class="detail" title={tool.available ? (tool.program ?? '') : tool.hint}>{tool.available ? (tool.program ?? 'built in') : tool.hint}</span>
					<span class="actions">
						{#if !tool.available && tool.package}
							<button type="button" class="install" disabled={installing.includes(tool.id)} onclick={() => install([tool])}>
								<Download size={12} />
								{installing.includes(tool.id) ? 'Installing…' : 'Install'}
							</button>
						{:else if !tool.available && tool.installCommand?.startsWith('https://')}
							<button type="button" class="install" title={tool.installCommand} onclick={() => openExternalUrl(tool.installCommand!)}>
								<ExternalLink size={12} /> Download page
							</button>
						{:else if !tool.available && tool.installCommand}
							<button type="button" class="install" title={tool.installCommand} onclick={() => copyCommand(tool.installCommand!)}>
								<Copy size={12} /> Copy command
							</button>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
		{#if missing.length > 1}
			<p class="install-all">
				<button type="button" class="install primary" disabled={installing.length > 0} onclick={() => install(missing)}>
					<Download size={12} /> Install all missing tools
				</button>
				<span>Each installer opens in its own window; some ask for permission.</span>
			</p>
		{/if}
	{/if}

	{#if web.length}
		<h2>Formats</h2>
		{#each webCategories as [category, list] (category)}
			<section>
				<h3>{category}</h3>
				<p class="formats">
					{#each list as f (f.id)}
						<span class="format" class:one-way={!(f.from && f.to)} title={`.${f.extension} · ${f.mime} · ${direction(f)}`}>{f.name}</span>
					{/each}
				</p>
			</section>
		{/each}
	{/if}
	{#if nativeOnly.length}
		<h2>Formats only the installed programs know</h2>
		{#each nativeOnly as [category, list] (category)}
			<section>
				<h3>{category}</h3>
				<p class="formats">
					{#each list as f (f.id)}
						<span class="format" title={f.extensions.map((e) => `.${e}`).join(' ')}>{f.label}</span>
					{/each}
				</p>
			</section>
		{/each}
	{/if}
</div>

<style>
	.tools {
		height: 100%;
		overflow: auto;
		padding: var(--cc-space-6);
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
	}
	h1 {
		margin: 0;
		font-size: var(--cc-font-size-xl, 18px);
		font-weight: 600;
	}
	h2 {
		margin: var(--cc-space-6) 0 var(--cc-space-2);
		font-size: var(--cc-font-size-md, 14px);
		font-weight: 600;
	}
	h3 {
		margin: var(--cc-space-3) 0 var(--cc-space-1);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.intro,
	.message {
		max-width: 70ch;
		color: var(--cc-fg-muted);
		line-height: 1.5;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: 760px;
		margin: var(--cc-space-4) 0 0;
		padding: 0;
		list-style: none;
	}
	.list li {
		display: grid;
		grid-template-columns: 20px 180px 1fr auto;
		gap: var(--cc-space-2);
		align-items: center;
		padding: var(--cc-space-1) var(--cc-space-2);
		border-radius: var(--cc-radius-sm, 4px);
	}
	.list li:hover {
		background: var(--cc-bg-hover);
	}
	.state {
		display: flex;
		color: var(--cc-git-added);
	}
	.missing .state {
		color: var(--cc-fg-subtle);
	}
	.missing .name {
		color: var(--cc-fg-muted);
	}
	.detail {
		overflow: hidden;
		color: var(--cc-fg-subtle);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.detail.wrap {
		white-space: normal;
		line-height: 1.4;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
	}
	.install {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm, 4px);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		white-space: nowrap;
		cursor: pointer;
	}
	.install:hover:not(:disabled) {
		background: var(--cc-bg-hover);
	}
	.install:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.install.primary {
		border-color: var(--cc-accent);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent);
	}
	.install-all {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
		margin: var(--cc-space-3) 0 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.formats {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-1);
		margin: 0;
	}
	.format.one-way {
		border-style: dashed;
	}
	.format {
		padding: 1px var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm, 4px);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
</style>
