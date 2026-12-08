<script lang="ts">
	import { Dialog } from 'bits-ui';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import { ContextKeys } from '#lib/core/context/context-key-service.ts';

	const app = getApp();
	const request = $derived(app.dialogs.current);

	let value = $state('');
	let error = $state<string | undefined>(undefined);

	// Reset the prompt input whenever a new request is shown.
	$effect(() => {
		const r = request;
		value = r?.kind === 'prompt' ? (r.value ?? '') : '';
		error = undefined;
	});

	$effect(() => {
		const open = !!request;
		app.context.set(ContextKeys.dialogOpen, open);
	});

	function submitPrompt(event: SubmitEvent) {
		event.preventDefault();
		if (request?.kind !== 'prompt') return;
		const problem = request.validate?.(value);
		if (problem) {
			error = problem;
			return;
		}
		app.dialogs.complete(request, value);
	}

	function dismiss() {
		if (request) app.dialogs.complete(request, undefined);
	}
</script>

<Dialog.Root open={!!request} onOpenChange={(open) => !open && dismiss()}>
	<Dialog.Portal>
		<Dialog.Overlay class="cc-dialog-overlay" />
		<Dialog.Content class="cc-dialog">
			{#if request}
				<Dialog.Title class="cc-dialog-title">{request.title}</Dialog.Title>
				{#if request.message}
					<Dialog.Description class="cc-dialog-message">{request.message}</Dialog.Description>
				{/if}
				{#if request.kind === 'confirm'}
					<div class="cc-dialog-buttons">
						{#each request.buttons as button (button.id)}
							<Button
								variant={button.kind === 'primary' ? 'primary' : button.kind === 'danger' ? 'danger' : 'secondary'}
								onclick={() => app.dialogs.complete(request, button.id)}
							>
								{button.label}
							</Button>
						{/each}
					</div>
				{:else}
					<form onsubmit={submitPrompt}>
						<!-- svelte-ignore a11y_autofocus -->
						<input
							type={request.password ? 'password' : 'text'}
							class="cc-dialog-input"
							bind:value
							placeholder={request.placeholder}
							aria-label={request.title}
							aria-invalid={!!error}
							spellcheck="false"
							autofocus
							oninput={() => (error = undefined)}
						/>
						{#if error}<div class="cc-dialog-error" role="alert">{error}</div>{/if}
						<div class="cc-dialog-buttons">
							<Button type="submit" variant="primary">{request.okLabel ?? 'OK'}</Button>
							<Button onclick={dismiss}>Cancel</Button>
						</div>
					</form>
				{/if}
			{/if}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	:global(.cc-dialog-overlay) {
		position: fixed;
		inset: 0;
		z-index: var(--cc-z-dialog);
		background: var(--cc-backdrop);
	}
	:global(.cc-dialog) {
		position: fixed;
		top: 22%;
		left: 50%;
		z-index: var(--cc-z-dialog);
		width: min(460px, calc(100vw - 32px));
		transform: translateX(-50%);
		padding: var(--cc-space-5);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		box-shadow: var(--cc-shadow);
		outline: none;
	}
	:global(.cc-dialog-title) {
		margin: 0;
		font-size: var(--cc-font-size-lg);
		font-weight: var(--cc-font-weight-semibold);
	}
	:global(.cc-dialog-message) {
		margin: var(--cc-space-2) 0 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		white-space: pre-wrap;
		user-select: text;
		-webkit-user-select: text;
	}
	.cc-dialog-input {
		width: 100%;
		height: 28px;
		margin-top: var(--cc-space-4);
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
	}
	.cc-dialog-input:focus {
		outline: none;
		border-color: var(--cc-focus-ring);
	}
	.cc-dialog-error {
		margin-top: var(--cc-space-1);
		color: var(--cc-danger);
		font-size: var(--cc-font-size-xs);
	}
	:global(.cc-dialog-buttons) {
		display: flex;
		justify-content: flex-end;
		gap: var(--cc-space-2);
		margin-top: var(--cc-space-5);
	}
</style>
