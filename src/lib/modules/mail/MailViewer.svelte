<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import Download from '@lucide/svelte/icons/download';
	import FileCode from '@lucide/svelte/icons/file-code';
	import Paperclip from '@lucide/svelte/icons/paperclip';
	import { onDestroy, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFile } from '#lib/app/editor-resolver.ts';
	import { createPath, freePath, nativeErrorMessage, readBytes, writeBytes } from '#lib/app/native-project.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import CleanPage from '#lib/components/ui/CleanPage.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { dirname, join } from '#lib/core/paths/paths.ts';
	import { saveFile } from '#lib/modules/blockbench/files.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { fileName, parseMail, textPage, type Mail, type Part } from './mime';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const path = untrack(() => editor.document.resource!);

	let mail = $state.raw<Mail>();
	let error = $state<string>();
	let asked = $state(false);
	let blocked = $state(false);
	let plain = $state(app.settings.get('mail.preferText'));
	const urls = new Map<Part, string>();
	const pictures = $derived(asked || app.settings.get('mail.pictures'));
	const showText = $derived(!!mail && (!mail.html || (plain && !!mail.text)));
	const beside = $derived(mail?.files.filter((f) => !f.inline || showText) ?? []);

	void (async () => {
		try {
			mail = parseMail(new Uint8Array(await readBytes(path)));
		} catch (e) {
			error = nativeErrorMessage(e);
		}
	})();
	onDestroy(() => urls.forEach((url) => URL.revokeObjectURL(url)));

	function urlOf(part: Part): string {
		let url = urls.get(part);
		if (!url) urls.set(part, (url = URL.createObjectURL(new Blob([part.bytes.slice()], { type: part.type }))));
		return url;
	}
	/** Files in the message, as its text names them. */
	function resolve(url: string): string | undefined {
		const id = /^cid:(.+)$/i.exec(url)?.[1];
		const part = id && mail?.files.find((f) => f.id === id || f.id === decodeURIComponent(id.replace(/%(?![\da-f]{2})/gi, '%25')));
		return part && /^image\/(?!svg)/.test(part.type) ? urlOf(part) : undefined;
	}

	const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
	async function save(part: Part, index: number) {
		const name = fileName(part, index);
		try {
			await saveFile('Save File', join(dirname(path), name), { name: 'File', extensions: [name.split('.').at(-1)!] }, new Blob([part.bytes.slice()], { type: part.type }));
		} catch (e) {
			app.notifications.error('The file is not saved', nativeErrorMessage(e));
		}
	}
	async function saveAll() {
		try {
			const folder = await freePath(dirname(path), `${editor.document.title.replace(/\.[^.]+$/, '')} files`);
			await createPath(folder, true);
			for (const [i, part] of beside.entries()) await writeBytes(await freePath(folder, fileName(part, i)), part.bytes);
			app.project.notifyChanged([dirname(path), folder]);
			app.notifications.info(`Saved ${beside.length} files`, folder);
		} catch (e) {
			app.notifications.error('The files are not saved', nativeErrorMessage(e));
		}
	}
	async function follow(href: string) {
		if (!/^https?:/i.test(href)) return;
		try {
			// A link can say one thing and go to another, so the real address is shown first.
			const url = new URL(href);
			const answer = await app.dialogs.confirm({
				title: `Open ${url.hostname}?`,
				message: url.href.length > 300 ? `${url.href.slice(0, 300)}…` : url.href,
				buttons: [
					{ id: 'open', label: 'Open', kind: 'primary' },
					{ id: 'cancel', label: 'Cancel' }
				],
				cancelId: 'cancel'
			});
			if (answer === 'open') await openExternalUrl(url.href);
		} catch (e) {
			app.notifications.warn('The link cannot be opened', nativeErrorMessage(e));
		}
	}
	const own = ':host{color-scheme:light}.page{padding:16px;font:14px/1.5 system-ui,sans-serif;color:#111}';
	const ownText = '.page{padding:16px;font:var(--cc-font-size-md,14px)/1.6 var(--cc-font-ui,system-ui,sans-serif);color:var(--cc-fg);white-space:pre-wrap}a{color:var(--cc-accent)}.quote{color:var(--cc-fg-subtle)}';
</script>

{#if error}<EmptyState title="The message cannot be shown">{error}</EmptyState>
{:else if mail}
	<div class="mail">
		<header>
			<div class="top">
				<h1>{mail.subject || 'No subject'}</h1>
				{#if mail.html && mail.text}<button type="button" class="link" onclick={() => (plain = !plain)}>{showText ? 'As designed' : 'As plain text'}</button>{/if}
				<IconButton icon={FileCode} size={15} label="Show the Source" onclick={() => openFile(app, path, 'text.file')} />
			</div>
			<dl>
				<dt>From</dt><dd>{mail.from || 'Unknown'}</dd>
				{#if mail.to}<dt>To</dt><dd>{mail.to}</dd>{/if}
				{#if mail.cc}<dt>Copy to</dt><dd>{mail.cc}</dd>{/if}
				{#if mail.date}<dt>Date</dt><dd>{mail.date.toLocaleString(locale(), { dateStyle: 'full', timeStyle: 'short' })}</dd>{/if}
			</dl>
			<details>
				<summary>All {mail.headers.length} headers</summary>
				<dl class="all">{#each mail.headers as [name, value], i (i)}<dt>{name}</dt><dd>{value}</dd>{/each}</dl>
			</details>
			{#if beside.length}
				<div class="files">
					{#each beside as part, i (part)}
						<button type="button" class="file" title="Save {fileName(part, i)}…" onclick={() => save(part, i)}>
							{#if /^image\/(png|jpeg|gif|webp)$/.test(part.type)}<img src={urlOf(part)} alt="" />{:else}<Paperclip size={14} />{/if}
							<span>{fileName(part, i)}</span><small>{size(part.bytes.length)}</small>
						</button>
					{/each}
					{#if beside.length > 1}<IconButton icon={Download} size={14} label="Save All Next to the Message" text="Save All" display="both" onclick={saveAll} />{/if}
				</div>
			{/if}
			{#if blocked && !pictures && !showText}
				<p class="notice">Pictures from the internet are left out: they can tell the sender that you read this. <button type="button" class="link" onclick={() => ((blocked = false), (asked = true))}>Load them</button></p>
			{/if}
		</header>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="body" class:paper={!showText} tabindex="0" role="document" aria-label="Message">
			{#if showText}<CleanPage html={textPage(mail.text ?? '')} own={ownText} onlink={follow} />
			{:else}{#key pictures}<CleanPage html={mail.html!} {own} {resolve} remote={pictures} onblocked={() => (blocked = true)} onlink={follow} />{/key}{/if}
		</div>
	</div>
{/if}

<style>
	.mail {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	header {
		flex: none;
		max-height: 50%;
		padding: 12px 16px;
		overflow: auto;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.top {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	h1 {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: var(--cc-font-size-lg, 17px);
		overflow-wrap: anywhere;
	}
	dl {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 2px 12px;
		margin: 8px 0;
	}
	dt {
		color: var(--cc-fg-subtle);
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
		user-select: text;
	}
	.all {
		font-size: var(--cc-font-size-xs);
	}
	summary {
		color: var(--cc-fg-subtle);
	}
	.files {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 8px;
	}
	.file {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 260px;
		padding: 4px 8px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
	}
	.file:hover {
		background: var(--cc-bg-hover);
	}
	.file span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.file img {
		width: 28px;
		height: 28px;
		object-fit: cover;
	}
	small {
		flex: none;
		color: var(--cc-fg-subtle);
	}
	.notice {
		margin: 8px 0 0;
		color: var(--cc-fg-subtle);
	}
	.link {
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
	}
	.link:hover {
		text-decoration: underline;
	}
	.body {
		flex: 1;
		min-height: 0;
		overflow: auto;
		outline: none;
	}
	.body.paper {
		background: #fff;
		color: #111;
	}
</style>
