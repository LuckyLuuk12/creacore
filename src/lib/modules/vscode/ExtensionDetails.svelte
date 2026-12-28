<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import DOMPurify from 'dompurify';
	import { getApp } from '#lib/app/app-context.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import { renderMarkdown } from '#lib/modules/markdown/render.ts';
	import '#lib/modules/markdown/markdown.css';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import type { ExtensionDetailsModel } from './index';
	import ExtensionIcon from './ExtensionIcon.svelte';
	import { compatibility, SUPPORTED_CONTRIBUTIONS } from './manifest';
	import { nodeAvailable } from './host/node.svelte';
	import * as registry from './registry';
	import type { ExtensionManifest, RegistryDetails } from './registry';
	import { extensionHost } from './state.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as ExtensionDetailsModel);
	const service = $derived(extensionHost.current);
	const id = $derived(`${model.namespace}.${model.name}`.toLowerCase());
	const installed = $derived(service?.installed.find((e) => e.id === id));

	let info = $state<RegistryDetails | undefined>();
	let remoteManifest = $state<ExtensionManifest | undefined>();
	let readme = $state<string | undefined>();
	let error = $state<string | undefined>();
	let busy = $state(false);

	$effect(() => {
		const { namespace, name } = model;
		let cancelled = false;
		info = undefined;
		readme = undefined;
		error = undefined;
		registry
			.details(namespace, name)
			.then(async (d) => {
				if (cancelled) return;
				info = d;
				const [manifest, text] = await Promise.all([
					d.files.manifest ? registry.text(d.files.manifest).then((t) => JSON.parse(t) as ExtensionManifest).catch(() => undefined) : undefined,
					d.files.readme ? registry.text(d.files.readme).catch(() => undefined) : undefined
				]);
				if (cancelled) return;
				remoteManifest = manifest;
				readme = text;
			})
			.catch(async (e) => {
				if (cancelled) return;
				// Installed from a .vsix that is not on Open VSX: show its own README.
				error = nativeErrorMessage(e);
				const local = service?.installed.find((x) => x.id === `${namespace}.${name}`.toLowerCase());
				if (local) readme = await registry.readText(local.id, 'README.md').catch(() => undefined);
			});
		return () => {
			cancelled = true;
		};
	});

	const manifest = $derived(installed?.manifest ?? remoteManifest);
	const compat = $derived(manifest ? compatibility(manifest, nodeAvailable()) : undefined);
	const status = $derived(installed && service ? service.statusOf(installed.id) : undefined);
	const enabled = $derived(installed && service ? service.isEnabled(installed.id) : false);
	const updatable = $derived(!!(installed && info && info.version !== installed.manifest.version));

	/** README images: absolute web addresses load; relative ones are resolved against the repository when it is on GitHub. */
	function imageBase(): string | undefined {
		const repo = info?.repository?.replace(/\.git$/, '');
		const m = repo && /^https:\/\/github\.com\/([^/]+\/[^/]+)/.exec(repo);
		return m ? `https://raw.githubusercontent.com/${m[1]}/HEAD/` : undefined;
	}

	const html = $derived.by(() => {
		if (!readme) return '';
		const base = imageBase();
		const rendered = renderMarkdown(readme).html.replace(/<img data-src="([^"]*)"/g, (_, src: string) => {
			const raw = src.replace(/&amp;/g, '&');
			const url = /^https:\/\//i.test(raw) ? raw : base && !/^[a-z]+:/i.test(raw) ? base + raw.replace(/^\.?\//, '') : '';
			return url ? `<img src="${url.replace(/"/g, '&quot;')}"` : '<img';
		});
		return DOMPurify.sanitize(rendered, { FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'script'] });
	});

	function onClick(event: MouseEvent) {
		const link = (event.target as HTMLElement).closest('a');
		if (!link) return;
		event.preventDefault();
		const href = link.getAttribute('href') ?? '';
		if (/^https?:\/\//i.test(href)) void openExternalUrl(href);
	}

	async function run(job: () => Promise<unknown>, failure: string) {
		busy = true;
		try {
			await job();
		} catch (e) {
			app.notifications.error(failure, nativeErrorMessage(e));
		} finally {
			busy = false;
		}
	}

	const install = () => run(() => service!.install(model.namespace, model.name), `Could not install ${info?.displayName ?? model.name}`);
	const uninstall = () => run(() => service!.uninstall(id), `Could not uninstall ${model.name}`);
</script>

<div class="details">
	<header>
		<ExtensionIcon url={info?.files.icon} installedId={info ? undefined : installed?.id} path={installed?.manifest.icon} size={72} />
		<div class="heading">
			<h1>{info?.displayName ?? manifest?.displayName ?? model.name}</h1>
			<div class="sub">
				<span>{info?.namespaceDisplayName ?? model.namespace}</span>
				{#if info?.version ?? manifest?.version}<span>v{installed?.manifest.version ?? info?.version}</span>{/if}
				{#if info?.downloadCount !== undefined}<span>{info.downloadCount.toLocaleString(locale())} downloads</span>{/if}
				{#if info?.license}<span>{info.license}</span>{/if}
			</div>
			<p class="description">{info?.description ?? manifest?.description ?? ''}</p>
			<div class="buttons">
				{#if !service}
					<span class="hint">Starting extensions…</span>
				{:else if installed}
					{#if updatable}<Button variant="primary" size="sm" disabled={busy} onclick={install}>Update to v{info?.version}</Button>{/if}
					<Button size="sm" disabled={busy} onclick={() => service.setEnabled(id, !enabled)}>{enabled ? 'Turn Off' : 'Turn On'}</Button>
					<Button size="sm" variant="danger" disabled={busy} onclick={uninstall}>Uninstall</Button>
				{:else if info}
					<Button variant="primary" size="sm" disabled={busy || compat?.support === 'none'} onclick={install}>{busy ? 'Installing…' : 'Install'}</Button>
				{/if}
				{#if info?.repository}<Button size="sm" variant="ghost" onclick={() => openExternalUrl(info!.repository!)}>Repository</Button>{/if}
			</div>
		</div>
	</header>

	{#if compat}
		<section class={['compat', compat.support]}>
			<strong>{compat.support === 'full' ? 'Works in CreaCore' : compat.support === 'partial' ? 'Partly works in CreaCore' : 'Does not work in CreaCore yet'}</strong>
			<span>{compat.summary}</span>
			{#if compat.supported.length}
				<span class="list">Used: {compat.supported.map((k) => SUPPORTED_CONTRIBUTIONS[k] ?? k).join(', ')}{#if compat.code === 'web'}, its code (web version){/if}</span>
			{/if}
			{#if compat.unsupported.length}
				<span class="list">Not supported yet: {compat.unsupported.join(', ')}</span>
			{/if}
			{#if status?.contributed.length}<span class="list">Added: {status.contributed.join(', ')}</span>{/if}
			{#if status?.state === 'failed'}<span class="list failed">Failed to start: {status.error}</span>{/if}
			{#if status?.unsupported.length}
				<details>
					<summary>It used {status.unsupported.length} part{status.unsupported.length === 1 ? '' : 's'} of the VS Code API CreaCore does not have yet</summary>
					<ul>{#each status.unsupported as api (api)}<li><code>{api}</code></li>{/each}</ul>
				</details>
			{/if}
		</section>
	{/if}

	{#if html}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
		<article class="readme markdown-body" onclick={onClick}>{@html html}</article>
	{:else if error && !installed}
		<EmptyState title="Could not load this extension">{error}</EmptyState>
	{:else if !info && !error}
		<EmptyState title="Loading…" />
	{/if}
</div>

<style>
	.details {
		height: 100%;
		overflow: auto;
		padding: var(--cc-space-4) var(--cc-space-5, 24px);
		box-sizing: border-box;
	}
	header {
		display: flex;
		gap: var(--cc-space-4);
		align-items: flex-start;
		max-width: 900px;
	}
	.heading {
		min-width: 0;
	}
	h1 {
		margin: 0;
		font-size: 22px;
	}
	.sub {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-3);
		font-size: 12px;
		color: var(--cc-fg-muted);
		margin-top: var(--cc-space-1);
	}
	.description {
		margin: var(--cc-space-2) 0;
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-2);
	}
	.hint {
		color: var(--cc-fg-muted);
		font-size: 12px;
	}
	.compat {
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: 900px;
		margin: var(--cc-space-4) 0;
		padding: var(--cc-space-2) var(--cc-space-3);
		border: 1px solid var(--cc-border);
		border-left: 3px solid var(--cc-fg-subtle);
		border-radius: var(--cc-radius-sm, 4px);
		font-size: 13px;
	}
	.compat.full {
		border-left-color: var(--cc-git-added, var(--cc-accent));
	}
	.compat.partial {
		border-left-color: var(--cc-warning);
	}
	.list {
		color: var(--cc-fg-muted);
		font-size: 12px;
	}
	.failed {
		color: var(--cc-danger);
	}
	details {
		font-size: 12px;
		color: var(--cc-fg-muted);
	}
	.readme {
		max-width: 900px;
		border-top: 1px solid var(--cc-border);
		padding-top: var(--cc-space-3);
	}
	.readme :global(img) {
		max-width: 100%;
	}
</style>
