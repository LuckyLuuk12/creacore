<script lang="ts">
	import jsQR from 'jsqr';

	/**
	 * Reads a pairing QR code with the camera. The camera is on only while
	 * this is shown, and nothing leaves the device: frames are decoded here.
	 */
	let { onresult, oncancel }: { onresult: (code: string) => void; oncancel: () => void } = $props();

	let video = $state<HTMLVideoElement>();
	let error = $state<string | undefined>(undefined);

	$effect(() => {
		let stream: MediaStream | undefined;
		let timer: ReturnType<typeof setInterval> | undefined;
		let stopped = false;
		const canvas = document.createElement('canvas');
		const context = canvas.getContext('2d', { willReadFrequently: true });

		void (async () => {
			try {
				stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
			} catch {
				error = 'The camera is not available. Allow CreaCore to use it, or paste the code instead.';
				return;
			}
			if (stopped || !video) {
				stream.getTracks().forEach((t) => t.stop());
				return;
			}
			video.srcObject = stream;
			await video.play().catch(() => {});
			timer = setInterval(() => {
				if (!video || !context || video.readyState < 2) return;
				const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
				canvas.width = Math.round(video.videoWidth * scale);
				canvas.height = Math.round(video.videoHeight * scale);
				context.drawImage(video, 0, 0, canvas.width, canvas.height);
				const found = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
				if (found?.data.startsWith('creacore-pair:')) {
					clearInterval(timer);
					onresult(found.data);
				}
			}, 200);
		})();

		return () => {
			stopped = true;
			if (timer) clearInterval(timer);
			stream?.getTracks().forEach((t) => t.stop());
		};
	});
</script>

<div class="scanner">
	{#if error}
		<p class="error">{error}</p>
	{:else}
		<!-- svelte-ignore a11y_media_has_caption -->
		<video bind:this={video} playsinline muted></video>
		<p class="hint">Point the camera at the QR code on the other device.</p>
	{/if}
	<button type="button" class="cancel" onclick={oncancel}>Cancel</button>
</div>

<style>
	.scanner {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
	}
	video {
		width: 100%;
		max-height: 50vh;
		border-radius: var(--cc-radius-md);
		background: #000;
		object-fit: cover;
	}
	.hint,
	.error {
		margin: 0;
		font-size: var(--cc-font-size-sm);
		color: var(--cc-fg-muted);
	}
	.error {
		color: var(--cc-error, #e5484d);
	}
	.cancel {
		align-self: flex-start;
		padding: 4px 12px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		cursor: pointer;
	}
</style>
