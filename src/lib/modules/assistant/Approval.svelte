<script lang="ts">
	import FilePen from '@lucide/svelte/icons/file-pen';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';
	import SquareTerminal from '@lucide/svelte/icons/square-terminal';
	import { createTwoFilesPatch } from 'diff';
	import DiffView from '#lib/components/diff/DiffView.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import { canRun } from '#lib/modules/live-share/protocol.ts';
	import type { Approvals, Waiting } from './approvals.svelte';

	let { waiting, approvals }: { waiting: Waiting; approvals: Approvals } = $props();
	const proposal = $derived(waiting.proposal);
	/** Asked for on refusing. */
	let reason = $state<string>();
	const patch = $derived.by(() => {
		if (proposal.kind !== 'text') return '';
		const lf = (s: string) => s.replace(/\r\n/g, '\n');
		return createTwoFilesPatch(proposal.path, proposal.path, lf(proposal.before ?? ''), lf(proposal.after), '', '', { context: 3 });
	});
	const runs = $derived(proposal.kind !== 'command' && !!proposal.path && canRun(proposal.path));
</script>

<section class="ask">
	{#if waiting.from}<p class="from small">{waiting.from} (a program on this computer) asks:</p>{/if}
	{#if proposal.kind === 'command'}
		<h3><SquareTerminal size={14} aria-hidden="true" /><span>Run this command?</span></h3>
		<pre class="command">{proposal.command}</pre>
		<p class="muted small cut" title={proposal.folder}>In {proposal.folder}</p>
		<p class="warn small"><ShieldAlert size={14} aria-hidden="true" /><span>A command can do everything you can do on this computer. Only run it when you know what it does.</span></p>
	{:else if proposal.kind === 'text'}
		<h3>
			<FilePen size={14} aria-hidden="true" />
			<span class="cut" title={proposal.path}>{#if proposal.before === undefined}Make {proposal.path}?{:else}Change {proposal.path}?{/if}</span>
		</h3>
		<div class="diff"><DiffView text={patch} path={proposal.path} empty="Only line breaks or spaces at the end differ, or the file is empty." /></div>
	{:else}
		<h3><FilePen size={14} aria-hidden="true" /><span>{proposal.title}?</span></h3>
		<ul>
			{#each proposal.lines.slice(0, 200) as line, i (i)}<li>{line}</li>{/each}
			{#if proposal.lines.length > 200}<li>And {proposal.lines.length - 200} more</li>{/if}
		</ul>
	{/if}
	{#if runs}<p class="warn small"><ShieldAlert size={14} aria-hidden="true" /><span>This file can run something, or make another program run it. Look at it well.</span></p>{/if}

	{#if reason !== undefined}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				waiting.answer(false, reason);
			}}
		>
			<!-- svelte-ignore a11y_autofocus -->
			<input bind:value={reason} autofocus placeholder="What do you want instead? (optional)" aria-label="What do you want instead?" />
			<Button type="submit" variant="danger">Refuse</Button>
			<Button onclick={() => (reason = undefined)}>Back</Button>
		</form>
	{:else}
		<div class="actions">
			<Button variant="primary" onclick={() => waiting.answer(true)}>{proposal.kind === 'command' ? 'Run' : 'Accept'}</Button>
			<Button onclick={() => (reason = '')}>Refuse…</Button>
			{#if proposal.kind !== 'command' && !waiting.always}<Button variant="ghost" onclick={() => approvals.trust(waiting.source)}>{waiting.from ? 'Accept all from it for now' : 'Accept all in this chat'}</Button>{/if}
		</div>
	{/if}
</section>

<style>
	.ask {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
		padding: var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-accent);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		margin: 0;
		font-size: var(--cc-font-size-md);
		overflow-wrap: anywhere;
	}
	h3 > :global(svg),
	.warn > :global(svg) {
		flex: none;
	}
	p,
	ul {
		margin: 0;
	}
	ul {
		overflow-y: auto;
		max-height: 220px;
		padding-left: 1.3em;
		font-size: var(--cc-font-size-sm);
		overflow-wrap: anywhere;
	}
	.command {
		overflow-y: auto;
		max-height: 200px;
		margin: 0;
		padding: var(--cc-space-2);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg);
		font: var(--cc-font-size-sm) / 1.5 var(--cc-font-mono, monospace);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
	}
	.diff {
		overflow: auto;
		max-height: 320px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
	}
	.warn {
		display: flex;
		gap: 6px;
		color: var(--cc-warning, #d9821f);
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.small {
		font-size: var(--cc-font-size-sm);
	}
	.from {
		font-weight: 600;
	}
	.cut {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.actions,
	form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-2);
	}
	input {
		flex: 1 1 160px;
		min-width: 0;
		height: var(--cc-size-control);
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg);
		color: var(--cc-fg);
		font: inherit;
	}
</style>
