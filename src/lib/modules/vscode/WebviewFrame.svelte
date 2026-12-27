<script lang="ts">
	import { onDestroy } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import { join } from '#lib/core/paths/paths.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { keybindingFromEvent, type KeyEventLike } from '#lib/core/keybindings/keybinding.ts';
	import { packBytes } from './host/binary';
	import type { WebviewState } from './host/views.svelte';
	import { themeVariables, webviewPage } from './host/webview';

	/** A page an extension draws, in a sandboxed frame without access to the app. */
	let { webview, visible = true }: { webview: WebviewState; visible?: boolean } = $props();
	const app = getApp();

	/** The shortcuts that work while a page has the keyboard: a page could claim that any key was pressed. */
	const KEYS = new Set(['editor.save', 'editor.close', 'editor.nextTab', 'editor.previousTab', 'workbench.toggleFullscreen', 'vscode.customEditor.undo', 'vscode.customEditor.redo']);
	const PAGE = '__webview__.html';
	let frame = $state<HTMLIFrameElement>();
	let src = $state<string>();
	let srcdoc = $state<string>();
	let version = 0;
	let ready = false;
	let served: string[] = [];

	const theme = () => ({ variables: themeVariables(), kind: app.theme.current.kind });
	const send = (message: unknown) => frame?.contentWindow?.postMessage(message, '*');

	function flush() {
		ready = true;
		for (const message of webview.waiting.splice(0)) send(message);
	}

	function deliver(message: unknown) {
		if (ready) send(message);
		else webview.waiting.push(message);
	}

	async function show(html: string, scripts: boolean, roots: string[]) {
		const mine = ++version;
		ready = false;
		const page = webviewPage(webview.id, html, { scripts, theme: theme(), state: $state.snapshot(webview.state) });
		if (!isTauri()) {
			srcdoc = page;
			return;
		}
		const { invoke, convertFileSrc } = await import('#lib/core/platform/backend.ts');
		// The page and its extension's files under one address, further folders under their own.
		await Promise.all(roots.map((root, i) => invoke('html_preview_set', { id: i ? `${webview.id}-${i}` : webview.id, path: join(root, PAGE), html: i ? '' : page })));
		if (mine !== version) return;
		served = roots.map((_, i) => (i ? `${webview.id}-${i}` : webview.id));
		src = `${convertFileSrc('', 'preview')}${webview.id}/${PAGE}?v=${mine}`;
	}

	$effect(() => {
		const { html, scripts } = webview;
		if (html) void show(html, scripts, $state.snapshot(webview.roots));
	});

	$effect(() => {
		// Kept here: when the frame goes, the property may be gone already.
		const mine = webview;
		mine.deliver = deliver;
		return () => {
			if (mine.deliver === deliver) mine.deliver = undefined;
		};
	});

	$effect(() => webview.link.send('webview.state', webview.id, visible, visible));

	$effect(() => {
		void app.theme.current;
		// After the new tokens are on the page.
		const timer = setTimeout(() => ready && send({ ccTheme: theme() }), 50);
		return () => clearTimeout(timer);
	});

	function onMessage(event: MessageEvent) {
		if (!frame || event.source !== frame.contentWindow) return;
		const data = event.data as { webview?: string; ready?: boolean; message?: unknown; state?: unknown; open?: string; key?: KeyEventLike } | null;
		if (data?.webview !== webview.id) return;
		if (data.ready) flush();
		else if ('state' in data) webview.state = data.state;
		else if (data.open) {
			if (/^(https?|mailto):/i.test(data.open)) void openExternalUrl(data.open);
		} else if (data.key) {
			const pressed = document.activeElement === frame ? keybindingFromEvent(data.key) : undefined;
			const command = pressed && app.keybindings.resolve(pressed)?.command;
			if (command && KEYS.has(command)) app.run(command).catch((error: unknown) => app.reportError(error, 'The command failed'));
		} else if ('message' in data) webview.link.send('webview.message', webview.id, packBytes(data.message));
	}

	onDestroy(() => {
		if (served.length) void import('#lib/core/platform/backend.ts').then(({ invoke }) => served.forEach((id) => void invoke('html_preview_close', { id }).catch(() => undefined)));
	});
</script>

<svelte:window onmessage={onMessage} />

{#if src || srcdoc}
	<iframe bind:this={frame} title={webview.title || 'Extension'} {src} {srcdoc} sandbox="allow-scripts allow-forms allow-modals"></iframe>
{/if}

<style>
	iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: none;
		background: transparent;
	}
</style>
