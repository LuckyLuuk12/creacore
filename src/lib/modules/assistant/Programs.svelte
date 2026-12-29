<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Copy from '@lucide/svelte/icons/copy';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { Assistant } from './assistant.svelte';

	let { assistant }: { assistant: Assistant } = $props();
	const app = getApp();
	const on = $derived(app.settings.get('assistant.server'));

	const PROGRAMS: { id: string; name: string; how: string }[] = [
		{ id: 'claude', name: 'Claude Code', how: 'A command: paste it in a terminal and press Enter.' },
		{ id: 'codex', name: 'Codex', how: 'Lines for the file .codex/config.toml in your home folder.' },
		{ id: 'gemini', name: 'Gemini CLI', how: 'Goes in the file .gemini/settings.json in your home folder.' },
		{ id: 'other', name: 'Another program', how: 'The usual form for MCP servers. Many programs have a place for it in their settings.' }
	];

	async function copy(program: (typeof PROGRAMS)[number]) {
		try {
			const { invoke } = await import('#lib/core/platform/backend.ts');
			await invoke('ai_mcp_copy_setup', { id: assistant.server!.id, program: program.id });
			app.notifications.success('Copied', 'It holds the secret token, so do not share it with anybody.');
		} catch (error) {
			app.notifications.error('Copying did not work', nativeErrorMessage(error));
		}
	}

	async function renew() {
		const choice = await app.dialogs.confirm({
			title: 'Make a new token?',
			message: 'Programs you set up before cannot get in any more until you set them up again.',
			buttons: [
				{ id: 'renew', label: 'New token', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'renew') return;
		try {
			const { invoke } = await import('#lib/core/platform/backend.ts');
			await invoke('ai_mcp_renew');
			await assistant.updateServer(true);
			app.notifications.success('New token made');
		} catch (error) {
			app.notifications.error('No new token could be made', nativeErrorMessage(error));
		}
	}
</script>

<div class="page">
	<div class="head"><IconButton icon={ArrowLeft} label="Back" onclick={() => (assistant.page = 'chat')} /><h2>Let other AI programs in</h2></div>
	<p class="muted">An AI program that runs outside CreaCore, such as Claude Code in a terminal, can use the open folder through CreaCore: read and search files, and change notes, boards, tables and video edits. You see each change here first.</p>
	<label class="switch"><input type="checkbox" checked={on} onchange={(e) => app.settings.set('assistant.server', e.currentTarget.checked)} /><span>Let them in</span></label>
	{#if on}
		{#if assistant.serverError}
			<p class="problem small" role="alert">{assistant.serverError}</p>
			<p class="muted small">Another window of CreaCore may have it on already: then programs work in the folder of that window. Or choose another port in the settings.</p>
			<div><Button onclick={() => assistant.updateServer(true)}>Try again</Button></div>
		{:else if assistant.server}
			<p class="small">On at port {assistant.server.port}, for programs of this computer that have the token.{#if assistant.program}&nbsp;Last used by {assistant.program}.{/if}</p>
			<ul>
				{#each PROGRAMS as p (p.id)}
					<li><div class="grow"><strong>{p.name}</strong><div class="muted small">{p.how}</div></div><Button onclick={() => copy(p)}><Copy size={14} aria-hidden="true" />Copy</Button></li>
				{/each}
			</ul>
			{#if assistant.approvals.trusted.has('outside')}<p class="small">Changes by programs are accepted without asking until CreaCore closes. <button type="button" class="text" onclick={() => assistant.approvals.distrust('outside')}>Ask again</button></p>{/if}
			<p class="muted small">Is the token known to somebody else? <button type="button" class="text" onclick={renew}>Make a new one</button></p>
		{:else}<p class="muted">Starting…</p>{/if}
	{/if}
	<p class="note small">These programs send what they read to their own service. They cannot see hidden files, files that can hold passwords, or anything outside the folder through CreaCore, and cannot run commands through it. What they do by themselves, CreaCore does not see.</p>
</div>

<style>
	.page {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: var(--cc-space-3);
		overflow-y: auto;
		padding: var(--cc-space-3);
	}
	.head,
	.switch,
	li {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	h2,
	p,
	ul {
		margin: 0;
	}
	h2 {
		font-size: var(--cc-font-size-lg, 15px);
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
		padding: 0;
		list-style: none;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.small {
		font-size: var(--cc-font-size-sm);
	}
	.problem {
		color: var(--cc-danger);
		overflow-wrap: anywhere;
	}
	.note {
		padding: var(--cc-space-2) var(--cc-space-3);
		border-left: 3px solid var(--cc-accent);
		background: var(--cc-bg-elevated);
	}
	.text {
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		cursor: pointer;
	}
</style>
