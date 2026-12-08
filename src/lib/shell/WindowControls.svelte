<script lang="ts">
	import Minus from '@lucide/svelte/icons/minus';
	import Square from '@lucide/svelte/icons/square';
	import Copy from '@lucide/svelte/icons/copy';
	import X from '@lucide/svelte/icons/x';
	import { getWindowControls, type WindowControls } from '#lib/app/native.ts';

	/** Minimize, maximize and close buttons for the custom title bar (Windows and Linux). */
	let controls = $state<WindowControls>();
	let maximized = $state(false);

	$effect(() => {
		let unlisten: (() => void) | undefined;
		let disposed = false;
		void getWindowControls().then(async (c) => {
			if (!c || disposed) return;
			controls = c;
			maximized = await c.isMaximized();
			const stop = await c.onResized(async () => (maximized = await c.isMaximized()));
			if (disposed) stop();
			else unlisten = stop;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});
</script>

{#if controls}
	<div class="window-controls">
		<button type="button" aria-label="Minimize" title="Minimize" onclick={() => void controls?.minimize()}>
			<Minus size={15} strokeWidth={1.5} aria-hidden="true" />
		</button>
		<button
			type="button"
			aria-label={maximized ? 'Restore' : 'Maximize'}
			title={maximized ? 'Restore' : 'Maximize'}
			onclick={() => void controls?.toggleMaximize()}
		>
			{#if maximized}
				<Copy size={13} strokeWidth={1.5} aria-hidden="true" style="transform: scaleX(-1)" />
			{:else}
				<Square size={12} strokeWidth={1.5} aria-hidden="true" />
			{/if}
		</button>
		<button type="button" class="close" aria-label="Close" title="Close" onclick={() => void controls?.close()}>
			<X size={16} strokeWidth={1.5} aria-hidden="true" />
		</button>
	</div>
{/if}

<style>
	.window-controls {
		display: flex;
		align-self: stretch;
		flex: none;
	}
	button {
		display: grid;
		place-items: center;
		width: 46px;
		height: 100%;
		padding: 0;
		border: none;
		border-radius: 0;
		background: transparent;
		color: var(--cc-fg-muted);
	}
	button:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	button.close:hover {
		background: #c42b1c;
		color: #fff;
	}
</style>
