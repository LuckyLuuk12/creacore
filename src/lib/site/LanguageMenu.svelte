<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Globe from '@lucide/svelte/icons/globe';
	import { detectLanguage, language, LANGUAGES, storedChoice, type LanguageChoice } from '#lib/i18n/index.ts';
	import { chooseLanguage } from './bridge';

	/** Picks the language of the website and the app. */
	const chosen = storedChoice();
	const choices = [['auto', `Automatic (${LANGUAGES[detectLanguage()]})`], ...Object.entries(LANGUAGES)] as [LanguageChoice, string][];
	let open = $state(false);
	let root = $state<HTMLElement>();
</script>

<svelte:window onpointerdown={(e) => !root?.contains(e.target as Node) && (open = false)} onkeydowncapture={(e) => e.key === 'Escape' && (open = false)} />

<div class="language" bind:this={root} onfocusout={(e) => e.relatedTarget && !root?.contains(e.relatedTarget as Node) && (open = false)}>
	<button type="button" class="pick" aria-label="Language" aria-expanded={open} title="Language" onclick={() => (open = !open)}>
		<Globe size={17} aria-hidden="true" /><span>{language().toUpperCase()}</span><ChevronDown size={13} aria-hidden="true" />
	</button>
	{#if open}
		<div class="choices">
			{#each choices as [value, name] (value)}
				<button type="button" lang={value === 'auto' ? undefined : value} aria-pressed={value === chosen} onclick={() => ((open = false), value !== chosen && void chooseLanguage(value))}>
					<span class="check">{#if value === chosen}<Check size={15} aria-hidden="true" />{/if}</span>{name}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.language {
		position: relative;
	}
	button {
		display: flex;
		align-items: center;
		gap: 6px;
		border: 0;
		background: none;
		color: var(--site-fg-muted);
		font: inherit;
		font-size: 0.88rem;
		cursor: pointer;
	}
	.pick {
		height: 36px;
		padding: 0 10px;
		border-radius: 999px;
	}
	button:hover {
		background: rgba(255, 255, 255, 0.08);
		color: var(--site-fg);
	}
	.choices {
		position: absolute;
		top: calc(100% + 8px);
		right: 0;
		z-index: 5;
		min-width: 220px;
		padding: 6px;
		border: 1px solid var(--site-border-strong);
		border-radius: 12px;
		background: var(--site-bg-raised);
		box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55);
	}
	.choices button {
		width: 100%;
		padding: 8px 10px;
		border-radius: 8px;
		text-align: left;
	}
	.check {
		display: inline-flex;
		width: 18px;
	}
</style>
