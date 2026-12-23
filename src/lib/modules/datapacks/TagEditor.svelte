<script lang="ts">
	import ArrowDownAZ from '@lucide/svelte/icons/arrow-down-a-z';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Plus from '@lucide/svelte/icons/plus';
	import Tags from '@lucide/svelte/icons/tags';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFile } from '#lib/app/editor-resolver.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import { join } from '#lib/core/paths/paths.ts';
	import { editText, undoKey } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { withoutSpace, withSpace, wordsOf } from './ids';
	import ItemPicture from './ItemPicture.svelte';
	import NameWarnings from './NameWarnings.svelte';
	import { indexOf, locate } from './pack';
	import { pickName } from './pick';
	import { layout, type Json } from './recipe';
	import { readTag, sameName, sorted, writeTag, type TagValue } from './tag';

	/** A tag: a list of items, blocks, mobs, functions or other names. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const place = $derived(editor.document.resource ? locate(editor.document.resource) : undefined);
	const of = $derived(place?.resource.of ?? 'item');
	const pictures = $derived(of === 'item' || of === 'block');
	const what = $derived({ entity_type: 'mob', 'worldgen/biome': 'biome' }[of] ?? of.split('/').at(-1)!.replace(/_/g, ' '));
	const locked = $derived(model.readOnly || !model.loaded);

	let json = $state.raw<Json>();
	let error = $state<string>();
	$effect(() => {
		const { text, loaded } = model;
		if (!loaded) return;
		try {
			json = (text.trim() ? JSON.parse(text.replace(/^\uFEFF/, '')) : {}) as Json;
			error = undefined;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	});
	const values = $derived(json ? readTag(json) : []);
	let search = $state('');
	const shown = $derived(values.map((v, i) => ({ v, i })).filter(({ v }) => v.id.toLowerCase().includes(search.trim().toLowerCase().replace(/ /g, '_'))));

	function change(next: TagValue[], replace?: boolean) {
		if (locked || !json || error) return;
		editText(app, editor, layout(model.text, writeTag(json, next, replace)));
	}
	/** Asks for one after another, until Escape. */
	async function add() {
		for (let first = true; ; first = false) {
			const own = place?.resource.id;
			const id = await pickName(app, { of, tags: true, root: place?.root, placeholder: first ? `Which ${what} or tag to add` : 'And another? Escape when done', except: [...values.map((v) => v.id), ...(own ? [`#${own}`] : [])] });
			if (!id || locked) return;
			if (!values.some((v) => sameName(v.id, id))) change([...values, { id, optional: false }]);
		}
	}
	const fileOf = async (id: string) => {
		if (!place) return undefined;
		const tag = id.startsWith('#');
		const name = withSpace(id).replace(/^#/, '');
		for (const [file, r] of (await indexOf(place.root)).files) if (r.id === name && (tag ? r.kind === 'tag' && r.of === of : r.kind === of)) return join(place.root, ...file.split('/'));
		return undefined;
	};
	const openable = $derived(of === 'function');
	async function open(id: string) {
		const file = await fileOf(id);
		if (file) await openFile(app, file);
		else app.notifications.info('Not in this pack', `${withoutSpace(id)} comes from the game or another pack.`);
	}
</script>

<SplitEditor {editor} id="tag" label="Tag Toolbar" viewIcon={Tags} viewLabel="List" edits>
	{#snippet tools()}
		<IconButton icon={Plus} size={15} label="Add…" text="Add" display="both" disabled={locked || !!error} onclick={add} />
		<IconButton icon={ArrowDownAZ} size={15} label="Sort by Name" disabled={locked || !!error || values.length < 2} onclick={() => change(sorted(values))} />
	{/snippet}
	{#snippet view()}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="tag" onkeydown={(e) => !(e.target as Element).closest('input') && undoKey(editor, e)}>
			<NameWarnings path={editor.document.resource} />
			{#if error}<EmptyState title="The tag cannot be shown">There is a mistake in the source: {error}</EmptyState>
			{:else if json}
				<div class="top">
					<span>{values.length} {values.length === 1 ? 'name' : 'names'} in <b>#{place ? withoutSpace(place.resource.id) : 'tag'}</b></span>
					<label title="Off: these are added to what other packs and the game put in a tag with this name"><input type="checkbox" checked={json.replace === true} disabled={locked} onchange={(e) => change(values, e.currentTarget.checked)} />Replace what is already in it</label>
					{#if values.length > 12}<SearchInput bind:value={search} placeholder="Search" />{/if}
				</div>
				<ul>
					{#each shown as { v, i } (i)}
						<li>
							{#if pictures}<ItemPicture id={v.id} size={24} />{/if}
							<span class="name" title={withSpace(v.id)}>{v.id.startsWith('#') || openable ? withoutSpace(v.id) : wordsOf(v.id)}{#if !v.id.startsWith('#') && !openable}<small>{withoutSpace(v.id)}</small>{/if}</span>
							<label title="The game leaves it out when it does not exist. Without this, a name that does not exist breaks the whole tag."><input type="checkbox" checked={v.optional} disabled={locked} onchange={(e) => change(values.map((x, n) => (n === i ? { ...x, optional: e.currentTarget.checked } : x)))} />Optional</label>
							{#if openable || v.id.startsWith('#')}<IconButton icon={ExternalLink} size={13} label="Open" onclick={() => open(v.id)} />{/if}
							{#if !locked}<IconButton icon={Trash} size={13} label="Remove" onclick={() => change(values.filter((_, n) => n !== i))} />{/if}
						</li>
					{:else}<EmptyState title={values.length ? 'Nothing found' : 'Nothing in it yet'}>{values.length ? '' : `Add each ${what} that belongs to it.`}</EmptyState>{/each}
				</ul>
			{/if}
		</div>
	{/snippet}
</SplitEditor>

<style>
	.tag {
		height: 100%;
		box-sizing: border-box;
		padding: 14px;
		overflow: auto;
		font-size: var(--cc-font-size-sm);
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 18px;
		margin-bottom: 10px;
	}
	label {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
		gap: 4px 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 3px 6px;
		border: 1px solid var(--cc-border);
		border-radius: 6px;
	}
	.name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	small {
		margin-left: 8px;
		color: var(--cc-fg-subtle);
	}
</style>
