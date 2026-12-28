<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import { getApp } from '#lib/app/app-context.ts';
	import { topicOfButton } from '#lib/site/topic-of-button.ts';

	/** Right-click entry that opens the part of the tutorial about a button, if there is one. */
	let { id }: { id: string } = $props();

	const app = getApp();
	const topic = $derived(app.settings.get('workbench.tutorialInMenus') ? topicOfButton(id) : undefined);
</script>

{#if topic}
	<ContextMenu.Item class="cc-menu-item" onSelect={() => app.run('help.tutorial', topic)}>
		<span class="cc-menu-check"></span>
		<span class="cc-menu-label">Show in Tutorial</span>
	</ContextMenu.Item>
{/if}
