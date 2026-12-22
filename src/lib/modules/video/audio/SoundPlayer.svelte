<script lang="ts">
	import type { Action } from 'svelte/action';
	import { tuneOf, type Clip } from '../timeline';
	import { useTuned } from './sound';

	/** The player of one sound clip: its file, or a tuned version once that is made. */
	let { clip, path, url, register, onready, onfail }: { clip: Clip; path: string; url: string; register: Action<HTMLAudioElement, string>; onready: () => void; onfail: (error: unknown) => void } = $props();

	let tuned = $state<string>();
	const key = $derived(JSON.stringify(tuneOf(clip) ?? []));
	$effect(() => {
		const shifts = JSON.parse(key);
		if (!shifts.length) {
			tuned = undefined;
			return;
		}
		let here = true;
		const use = useTuned(path, shifts);
		use.url.then((u) => here && (tuned = u), (error) => here && onfail(error));
		return () => {
			here = false;
			use.release();
		};
	});
</script>

<audio crossorigin="anonymous" src={tuned ?? url} preload="auto" use:register={clip.id} onloadedmetadata={onready}></audio>
