<script lang="ts">
	import { colourOf, type Profile } from './protocol';

	/** Somebody's picture, or the first letter of their name. */
	interface Props {
		person: Profile;
		id?: string;
		size?: number;
	}
	let { person, id, size = 32 }: Props = $props();
</script>

<span class="avatar" style:width="{size}px" style:height="{size}px" style:--who={id ? colourOf(id) : 'var(--cc-fg-muted)'} style:font-size="{size * 0.45}px" aria-hidden="true">
	{#if person.picture}<img src={person.picture} alt="" />{:else}{([...person.name][0] ?? '?').toUpperCase()}{/if}
</span>

<style>
	.avatar {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		border: 2px solid var(--who);
		border-radius: 50%;
		background: color-mix(in srgb, var(--who) 25%, var(--cc-bg-elevated));
		font-weight: 600;
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
</style>
