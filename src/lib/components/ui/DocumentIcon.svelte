<script lang="ts">
	import FileText from '@lucide/svelte/icons/file-text';
	import { getApp } from '#lib/app/app-context.ts';
	import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
	import { chosenType } from '#lib/core/icons/collections.ts';
	import FileIcon from './FileIcon.svelte';

	/** Icon of an open document: its file type when it has a file, else its editor type. */
	let { document, size = 16 }: { document: EditorDocument; size?: number } = $props();
	const app = getApp();
	const TypeIcon = $derived(app.editors.get(document.typeId)?.icon ?? FileText);
	const useFile = $derived(!!document.resource && (app.settings.get('workbench.iconTheme') !== 'none' || !!chosenType(document.resource, app.settings.get('workbench.fileIcons'))));
</script>

{#if useFile}
	<FileIcon name={document.resource!} {size} />
{:else}
	<TypeIcon size={size - 2} aria-hidden="true" style="flex: none" />
{/if}
