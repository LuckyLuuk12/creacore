<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ChefHat from '@lucide/svelte/icons/chef-hat';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';
	import { editText, undoKey } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { withoutSpace, wordsOf } from './ids';
	import ItemPicture from './ItemPicture.svelte';
	import NameWarnings from './NameWarnings.svelte';
	import { formatOf, locate } from './pack';
	import { pickItem } from './pick';
	import { canShow, changeType, isCooking, layout, problemsOf, readRecipe, RECIPE_TYPES, styleOf, typeOf, writeRecipe, type Json, type Recipe, type RecipeType } from './recipe';

	/** A recipe as it looks in the game: click a place to say what goes there. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const root = $derived(editor.document.resource && locate(editor.document.resource)?.root);
	const locked = $derived(model.readOnly || !model.loaded);
	let format = $state(121);
	$effect(() => {
		if (root) void formatOf(root).then((f) => (format = f));
	});

	let json = $state.raw<Json>();
	let recipe = $state.raw<Recipe>();
	let error = $state<string>();
	let shown: string | undefined;
	$effect(() => {
		const { text, loaded } = model;
		if (!loaded || text === shown) return;
		shown = text;
		try {
			json = (text.trim() ? JSON.parse(text.replace(/^\uFEFF/, '')) : {}) as Json;
			error = undefined;
			recipe = canShow(json) ? readRecipe(json) : undefined;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	});
	function change(next: Recipe) {
		if (locked || !json || error) return;
		const written = writeRecipe(json, next, styleOf(json, format));
		// The places stay as they are put, also when the file leaves out empty rows.
		recipe = next;
		json = written;
		shown = layout(model.text, written);
		editText(app, editor, shown);
		shown = model.text;
	}
	const put = (i: number, items: string[]) => recipe && change({ ...recipe, slots: recipe.slots.map((s, n) => (n === i ? items : s)) });
	async function choose(i: number, add = false) {
		if (locked || !recipe) return;
		const id = await pickItem(app, { placeholder: add ? 'Or this item also does' : 'Item or tag', tags: true, nothing: add ? undefined : 'Nothing', root });
		if (id === undefined) return;
		put(i, id ? (add ? [...new Set([...recipe.slots[i]!, id])] : [id]) : []);
	}
	async function chooseResult() {
		if (locked || !recipe) return;
		const id = await pickItem(app, { placeholder: 'What comes out', root });
		if (id) change({ ...recipe, result: id });
	}
	let dragged = $state<number>();
	function drop(to: number, copy: boolean) {
		if (dragged === undefined || dragged === to || !recipe) return;
		const slots = [...recipe.slots];
		const from = slots[dragged]!;
		if (!copy) slots[dragged] = slots[to]!;
		slots[to] = from;
		change({ ...recipe, slots });
	}
	function key(event: KeyboardEvent, i: number) {
		if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			put(i, []);
		}
	}
	const names = $derived(recipe?.type === 'smithing_transform' ? ['Template', 'Item', 'Material'] : []);
	const todo = $derived(recipe ? problemsOf(recipe) : []);
	const number = (event: Event, most: number, least = 0) => Math.min(most, Math.max(least, Number((event.currentTarget as HTMLInputElement).value) || 0));
</script>

{#snippet slot(i: number)}
	{@const items = recipe!.slots[i]!}
	<div class="place">
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<button
			type="button"
			class="slot"
			class:over={dragged !== undefined && dragged !== i}
			disabled={locked}
			aria-label={items.length ? items.map(wordsOf).join(' or ') : `${names[i] ?? 'Place'} ${names[i] ? '' : i + 1}, empty`}
			title={items.length ? `${items.map(withoutSpace).join('\nor ')}\n\nShift+click: also allow another item. Right-click or Delete: empty. Drag: move, with Ctrl copy.` : 'Choose an item or tag'}
			draggable={items.length > 0 && !locked}
			onclick={(e) => choose(i, e.shiftKey && items.length > 0)}
			oncontextmenu={(e) => (e.preventDefault(), e.stopPropagation(), items.length && put(i, []))}
			onkeydown={(e) => key(e, i)}
			ondragstart={(e) => ((dragged = i), e.dataTransfer?.setData('text/plain', items.join()))}
			ondragend={() => (dragged = undefined)}
			ondragover={(e) => dragged !== undefined && e.preventDefault()}
			ondrop={(e) => (e.preventDefault(), drop(i, e.ctrlKey))}
		>
			{#if items.length}<ItemPicture id={items[0]!} size={36} />{#if items.length > 1}<span class="more">+{items.length - 1}</span>{/if}{/if}
		</button>
		{#if names[i]}<small>{names[i]}</small>{/if}
	</div>
{/snippet}

<SplitEditor {editor} id="recipe" label="Recipe Toolbar" viewIcon={ChefHat} viewLabel="Recipe" edits>
	{#snippet view()}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="recipe" onkeydown={(e) => !(e.target as Element).closest('input') && undoKey(editor, e)}>
			<NameWarnings path={editor.document.resource} />
			{#if error}<EmptyState title="The recipe cannot be shown">There is a mistake in the source: {error}</EmptyState>
			{:else if json && !recipe && typeOf(json)}<EmptyState title="This kind of recipe has no view">"{typeOf(json)}" can be changed in the source, or in the tree (Open With).</EmptyState>
			{:else if json && !recipe}
				<EmptyState title="What makes it?">
					<div class="types">{#each Object.entries(RECIPE_TYPES) as [type, label] (type)}<button type="button" disabled={locked} onclick={() => change({ ...changeType({ type: 'crafting_shaped', slots: [], result: '', count: 1, group: '' }, type as RecipeType), type: type as RecipeType })}>{label}</button>{/each}</div>
				</EmptyState>
			{:else if recipe}
				<div class="top">
					<Select label="Made in" value={recipe.type} disabled={locked} options={choices<RecipeType>(RECIPE_TYPES)} onchange={(t) => change(changeType(recipe!, t))} />
				</div>
				<div class="table">
					{#if recipe.type.startsWith('crafting')}<div class="grid">{#each recipe.slots as _, i (i)}{@render slot(i)}{/each}</div>
					{:else}<div class="line">{#each recipe.slots as _, i (i)}{@render slot(i)}{/each}</div>{/if}
					<ArrowRight size={28} />
					<div class="place">
						<button type="button" class="slot result" disabled={locked} aria-label={recipe.result ? `Result: ${wordsOf(recipe.result)}` : 'Result, empty'} title={recipe.result ? withoutSpace(recipe.result) : 'Choose what comes out'} onclick={chooseResult}>
							<ItemPicture id={recipe.result} size={44} />
							{#if recipe.count > 1}<span class="more">{recipe.count}</span>{/if}
						</button>
						<small>{recipe.result ? wordsOf(recipe.result) : 'Result'}</small>
					</div>
				</div>
				<div class="fields">
					{#if !isCooking(recipe.type)}<label>Amount<input type="number" min="1" max="99" disabled={locked} value={recipe.count} onchange={(e) => change({ ...recipe!, count: number(e, 99, 1) })} /></label>
					{:else}
						<label title="20 ticks are a second">Time (ticks)<input type="number" min="1" disabled={locked} value={recipe.time} onchange={(e) => change({ ...recipe!, time: number(e, 1e6, 1) })} /></label>
						<label>Experience<input type="number" min="0" step="0.05" disabled={locked} value={recipe.experience} onchange={(e) => change({ ...recipe!, experience: number(e, 1e6) })} /></label>
					{/if}
					<label title="Recipes of one group are one entry in the recipe book">Group<input disabled={locked} value={recipe.group} onchange={(e) => change({ ...recipe!, group: e.currentTarget.value.trim() })} /></label>
				</div>
				{#if todo.length}<p>{todo.join(' ')}</p>{/if}
			{/if}
		</div>
	{/snippet}
</SplitEditor>

<style>
	.recipe {
		height: 100%;
		box-sizing: border-box;
		padding: 20px;
		overflow: auto;
	}
	.table {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 20px;
		margin: 20px 0;
		color: var(--cc-fg-muted);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(3, auto);
		gap: 4px;
	}
	.line {
		display: flex;
		gap: 10px;
	}
	.place {
		display: grid;
		justify-items: center;
		gap: 4px;
	}
	.slot {
		display: grid;
		position: relative;
		place-items: center;
		width: 54px;
		height: 54px;
		padding: 0;
		border: 1px solid var(--cc-border-strong);
		border-radius: 6px;
		background: var(--cc-bg-input);
	}
	.slot:hover:not(:disabled) {
		border-color: var(--cc-accent);
	}
	.slot.over {
		border-style: dashed;
	}
	.slot.result {
		width: 70px;
		height: 70px;
	}
	.more {
		position: absolute;
		right: 3px;
		bottom: 1px;
		color: #fff;
		font-size: var(--cc-font-size-sm);
		font-weight: 700;
		text-shadow: 1px 1px 1px #000, 0 0 3px #000;
	}
	.fields {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}
	.fields label {
		display: grid;
		gap: 4px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.fields input {
		width: 120px;
		height: 28px;
		padding: 0 8px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 5px;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
	}
	p {
		color: var(--cc-warning);
		font-size: var(--cc-font-size-sm);
	}
	.types {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 6px;
		max-width: 560px;
	}
	.types button {
		padding: 8px 10px;
		border: 1px solid var(--cc-border);
		border-radius: 6px;
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
	}
	.types button:hover {
		border-color: var(--cc-accent);
	}
</style>
