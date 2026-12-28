<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage, readBytes } from '#lib/app/native-project.ts';
	import DiffView from '#lib/components/diff/DiffView.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import { extname, samePath } from '#lib/core/paths/paths.ts';
	import { formatSize } from '#lib/modules/files/folder-path.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { historyState, type VersionModel } from './state.svelte';

	/** An earlier version of a file next to what it holds now: a diff for text, two pictures for images. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as VersionModel);
	const service = $derived(historyState.service);

	const PICTURES = ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'avif', 'svg'];
	const picture = $derived(PICTURES.includes(extname(model.path)));

	type View = { kind: 'text'; diff: string } | { kind: 'picture'; before: string; now?: string } | { kind: 'binary' } | { kind: 'error'; message: string };
	let view = $state.raw<View>();

	const decode = (bytes: Uint8Array) => {
		if (bytes.subarray(0, 8192).includes(0)) return undefined;
		try {
			return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		} catch {
			return undefined;
		}
	};
	const url = (bytes: Uint8Array) => URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], extname(model.path) === 'svg' ? { type: 'image/svg+xml' } : undefined));

	async function load(): Promise<View> {
		const old = await service?.store.read(model.version);
		if (!old) return { kind: 'error', message: 'This version is no longer stored.' };
		const current = await readBytes(model.path).then((b) => new Uint8Array(b)).catch(() => undefined);
		if (picture) return { kind: 'picture', before: url(old), now: current && url(current) };
		const before = decode(old);
		if (before === undefined) return { kind: 'binary' };
		// Compared with the editor when the file is open there, unsaved changes included.
		const open = app.documents.all().find((d) => d.resource && samePath(d.resource, model.path));
		const text = (open?.model as { text?: unknown } | undefined)?.text;
		const now = typeof text === 'string' ? text : ((current && decode(current)) ?? '');
		const { createTwoFilesPatch } = await import('diff');
		const lf = (s: string) => s.replace(/\r\n/g, '\n');
		return { kind: 'text', diff: createTwoFilesPatch('a', 'b', lf(before), lf(now), '', '', { context: 4 }) ?? '' };
	}

	$effect(() => {
		void service?.revision;
		let stale = false;
		let shown: View | undefined;
		const release = (v: View | undefined) => {
			if (v?.kind !== 'picture') return;
			URL.revokeObjectURL(v.before);
			if (v.now) URL.revokeObjectURL(v.now);
		};
		load()
			.catch((error): View => ({ kind: 'error', message: nativeErrorMessage(error) }))
			.then((v) => {
				shown = v;
				if (stale) release(v);
				else view = v;
			});
		return () => {
			stale = true;
			release(shown);
		};
	});
</script>

<div class="version">
	<header>
		<span class="path" title={model.path}>{app.project.relative(model.path)}</span>
		<span class="when">{new Date(model.version.time).toLocaleString(locale())}, {formatSize(model.version.size)}</span>
		<Button size="sm" variant="primary" disabled={!service} onclick={() => service?.restore(model.path, model.version)}>Restore This Version</Button>
	</header>
	{#if !view}
		<p>Loading…</p>
	{:else if view.kind === 'error'}
		<p>{view.message}</p>
	{:else if view.kind === 'binary'}
		<p>This kind of file cannot be compared here. You can still restore it.</p>
	{:else if view.kind === 'text'}
		<div class="legend"><span class="del">In this version</span><span class="add">In the file now</span></div>
		<DiffView text={view.diff} path={model.path} empty="This version is the same as the file now." />
	{:else}
		<div class="pictures">
			<figure><img src={view.before} alt="This version" /><figcaption>This version</figcaption></figure>
			{#if view.now}<figure><img src={view.now} alt="The file now" /><figcaption>Now</figcaption></figure>{/if}
		</div>
	{/if}
</div>

<style>
	.version {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
		flex: none;
		min-height: 32px;
		padding: var(--cc-space-1) var(--cc-space-3) var(--cc-space-1) var(--cc-space-4);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.when {
		flex: 1;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		white-space: nowrap;
	}
	p {
		padding: var(--cc-space-4);
		color: var(--cc-fg-muted);
	}
	.legend {
		display: flex;
		gap: var(--cc-space-3);
		padding: var(--cc-space-2) var(--cc-space-4);
		font-size: var(--cc-font-size-xs);
	}
	.legend span {
		padding: 1px var(--cc-space-2);
		border-radius: var(--cc-radius-sm);
	}
	.add {
		background: color-mix(in srgb, var(--cc-git-added) 16%, transparent);
	}
	.del {
		background: color-mix(in srgb, var(--cc-git-deleted) 16%, transparent);
	}
	.pictures {
		flex: 1;
		min-height: 0;
		display: flex;
		gap: var(--cc-space-4);
		padding: var(--cc-space-4);
	}
	figure {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
		margin: 0;
	}
	img {
		flex: 1;
		min-height: 0;
		object-fit: contain;
		background: repeating-conic-gradient(var(--cc-bg-active) 0% 25%, transparent 0% 50%) 0 0 / 16px 16px;
	}
	figcaption {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		text-align: center;
	}
</style>
