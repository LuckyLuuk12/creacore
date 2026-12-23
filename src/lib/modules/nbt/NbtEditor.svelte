<script lang="ts">
	import Box from '@lucide/svelte/icons/box';
	import Clipboard from '@lucide/svelte/icons/clipboard-copy';
	import ListTree from '@lucide/svelte/icons/list-tree';
	import Redo from '@lucide/svelte/icons/redo-2';
	import Undo from '@lucide/svelte/icons/undo-2';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import DataTree, { type ValueType } from '#lib/modules/data-tree/DataTree.svelte';
	import { Digits, type Action, type DataNode } from '#lib/modules/data-tree/node.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { nameOf, toSnbt, type NbtNode, type Type } from './nbt';
	import type { NbtModel } from './nbt-model.svelte';
	import { canReplace, replaceBlocks } from './replace';
	import { structureKind, type BlockState } from './structure';

	/** Minecraft's data as a tree, and as a building when it is one. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as NbtModel);
	const isStructure = $derived(!!model.root && !!structureKind(model.root));
	let chosen = $state<'preview' | 'tree'>();
	const view = $derived(isStructure ? (chosen ?? app.settings.get('nbt.view')) : 'tree');
	let query = $state('');
	let selected: NbtNode | undefined;

	const LABELS: [Type, string][] = [
		['string', 'Text'],
		['int', 'Int'],
		['byte', 'Byte (also Yes or No)'],
		['short', 'Short'],
		['long', 'Long'],
		['float', 'Float'],
		['double', 'Double'],
		['compound', 'Object'],
		['list', 'List'],
		['byteArray', 'Bytes'],
		['intArray', 'Ints'],
		['longArray', 'Longs']
	];
	const TYPES: ValueType[] = LABELS.map(([id, label]) => ({ id, label, value: null }));
	const typesIn = (parent: DataNode) => {
		const held = parent.kind === 'array' ? (parent.children![0] as NbtNode | undefined)?.type : undefined;
		return held ? TYPES.filter((t) => t.id === held) : TYPES;
	};

	$effect(() => void model.load());
	$effect(() => {
		editor.document.dirty = model.dirty;
	});
	function act(action: Action): boolean {
		try {
			model.act(action);
			app.documents.notifyContentChanged(editor.document);
			return true;
		} catch (error) {
			app.notifications.warn('This change could not be made', error instanceof Error ? error.message : String(error));
			return false;
		}
	}
	function replace(from: string, to: BlockState) {
		try {
			const change = model.root && replaceBlocks(model.root, from, to);
			if (!change) return;
			model.change(change);
			app.documents.notifyContentChanged(editor.document);
		} catch (error) {
			app.notifications.warn('The blocks could not be replaced', error instanceof Error ? error.message : String(error));
		}
	}
	function step(back: boolean) {
		if (model.step(back)) app.documents.notifyContentChanged(editor.document);
	}
	function key(event: KeyboardEvent): boolean {
		const k = event.key.toLowerCase();
		if (!(event.ctrlKey || event.metaKey) || event.altKey || (k !== 'z' && k !== 'y')) return false;
		event.preventDefault();
		event.stopPropagation();
		step(k === 'z' && !event.shiftKey);
		return true;
	}
	async function copy() {
		const node = selected && model.root ? selected : model.root;
		if (!node) return;
		await navigator.clipboard.writeText(toSnbt(node, '  '));
		app.notifications.info(node.parent ? `Copied "${node.key}" as it is written in commands` : 'Copied everything as it is written in commands');
	}
	const about = $derived.by(() => {
		const file = model.file;
		if (!file) return '';
		return [file.little ? 'Bedrock' : 'Java', file.packing === 'none' ? 'not packed' : file.packing === 'gzip' ? 'gzip' : 'zlib'].join(', ');
	});
</script>

<div class="nbt">
	<HideableGroup group="nbt.toolbar" label="Minecraft Data Toolbar">
		<div class="bar">
			{#if isStructure}
				<Hideable id="nbt.view" label="3D and Tree">
					<IconButton icon={Box} size={15} label="3D" text="3D" display="both" active={view === 'preview'} onclick={() => (chosen = 'preview')} />
					<IconButton icon={ListTree} size={15} label="Tree" text="Tree" display="both" active={view === 'tree'} onclick={() => (chosen = 'tree')} />
				</Hideable>
			{/if}
			{#if !model.readOnly}
				<Hideable id="nbt.history" label="Undo and Redo">
					<IconButton icon={Undo} size={15} label="Undo" shortcut="Ctrl+Z" onclick={() => step(true)} />
					<IconButton icon={Redo} size={15} label="Redo" shortcut="Ctrl+Y" onclick={() => step(false)} />
				</Hideable>
			{/if}
			{#if view === 'tree'}
				<Hideable id="nbt.find" label="Find"><div class="search"><SearchInput bind:value={query} placeholder="Find name or value" label="Find name or value" /></div></Hideable>
				<Hideable id="nbt.copy" label="Copy for Commands"><IconButton icon={Clipboard} size={15} label="Copy the Selection as Written in Commands (SNBT)" disabled={!model.root} onclick={copy} /></Hideable>
			{/if}
			<span class="space"></span>
			<span class="about">{about}</span>
		</div>
	</HideableGroup>
	<div class="main">
		{#if model.error}<EmptyState title="This file could not be read">{model.error}</EmptyState>
		{:else if !model.root}<p class="wait">Loading…</p>
		{:else if view === 'preview'}
			{#await import('./StructureView.svelte') then { default: StructureView }}<StructureView root={model.root} name={editor.document.title} replace={model.readOnly || !canReplace(model.root) ? undefined : replace} onkey={key} />{/await}
		{:else}
			<DataTree root={model.root} {query} locked={model.readOnly} {act} types={TYPES} {typesIn} typeName={(n) => nameOf((n as NbtNode).type)} read={(_, text) => new Digits(text)} onkey={key} onselect={(n) => (selected = n as NbtNode)} />
		{/if}
	</div>
</div>

<style>
	.nbt {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		padding: 4px 8px;
		border-bottom: 1px solid var(--cc-border);
	}
	.search {
		width: 220px;
	}
	.space {
		flex: 1;
	}
	.about {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	.main {
		position: relative;
		flex: 1;
		min-height: 0;
		container-type: inline-size;
	}
	.wait {
		padding: 16px;
		color: var(--cc-fg-muted);
	}
</style>
