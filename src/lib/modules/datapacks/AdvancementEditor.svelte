<script lang="ts">
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Trophy from '@lucide/svelte/icons/trophy';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/app/app-context.ts';
	import { openFile } from '#lib/app/editor-resolver.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';
	import { join } from '#lib/core/paths/paths.ts';
	import { editText, undoKey } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { backgroundFor, backgroundOf, BACKGROUNDS, criteriaOf, criterionFor, displayOf, freeName, iconOf, needOf, newAdvancement, plainText, put, shortName, thingOf, triggerLabel, TRIGGERS, withCriteria, withIcon, withNeed, withText, wordsIn } from './advancement';
	import { withoutSpace, withSpace, wordsOf } from './ids';
	import ItemPicture from './ItemPicture.svelte';
	import NameWarnings from './NameWarnings.svelte';
	import { formatOf, indexOf, locate } from './pack';
	import { pickItem, pickName } from './pick';
	import { layout, type Json } from './recipe';

	/** An advancement: how it looks, what a player does for it, and what it gives. */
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
	const change = (next: Json) => {
		if (!locked && json && !error) editText(app, editor, layout(model.text, next));
	};

	const FRAMES = { task: 'Task', goal: 'Goal', challenge: 'Challenge' };
	const display = $derived(json && displayOf(json));
	const parent = $derived(typeof json?.parent === 'string' ? json.parent : '');
	const criteria = $derived(json ? criteriaOf(json) : []);
	const need = $derived(json ? needOf(json) : 'all');
	const rewards = $derived((json?.rewards && typeof json.rewards === 'object' ? json.rewards : {}) as Json);
	const frame = $derived(typeof display?.frame === 'string' && display.frame in FRAMES ? (display.frame as keyof typeof FRAMES) : 'task');
	const setDisplay = (key: string, value: unknown, otherwise?: unknown) => change({ ...json, display: put(display, key, value, otherwise) });
	const setReward = (key: string, value: unknown, otherwise?: unknown) => change(put(json, 'rewards', Object.keys(put(rewards, key, value, otherwise)).length ? put(rewards, key, value, otherwise) : undefined));

	async function chooseIcon() {
		const id = await pickItem(app, { placeholder: 'Picture of the advancement', root });
		if (id) setDisplay('icon', withIcon(id, format));
	}
	async function chooseParent() {
		const id = await pickName(app, { of: 'advancement', root, placeholder: 'It comes after which advancement?', nothing: 'None: it starts its own tab', except: [locate(editor.document.resource ?? '')?.resource.id ?? ''].filter(Boolean) });
		if (id === undefined || !json) return;
		const next = put(json, 'parent', id);
		// Only the first of a tab has a background.
		change(display ? { ...next, display: put(display, 'background', id ? undefined : (display.background ?? backgroundFor('stone', format))) } : next);
	}
	async function openParent() {
		if (!root) return;
		for (const [file, r] of (await indexOf(root)).files) if (r.kind === 'advancement' && r.id === withSpace(parent)) return void (await openFile(app, join(root, ...file.split('/'))));
		app.notifications.info('Not in this pack', `${withoutSpace(parent)} comes from the game or another pack.`);
	}

	const triggers = (now: string) => [...choices<string>(Object.fromEntries(Object.entries(TRIGGERS).map(([k, t]) => [k, t.label]))), ...(now in TRIGGERS ? [] : [{ value: now, label: triggerLabel(now) }])];
	const setCriterion = (name: string, value: Json | undefined) => change(withCriteria(json!, criteria.flatMap(([n, c]): [string, Json][] => (n === name ? (value ? [[n, value]] : []) : [[n, c]]))));
	const ask = (trigger: string) => {
		const thing = TRIGGERS[trigger]?.thing;
		return thing ? pickName(app, { of: thing, root, tags: (thing === 'item' && format >= 7) || (thing === 'entity' && format >= 7), nothing: 'Any', placeholder: `${triggerLabel(trigger)}: which one?` }) : Promise.resolve('');
	};
	async function addCriterion() {
		const picked = await app.quickInput.show({ placeholder: 'What has to happen?', items: Object.entries(TRIGGERS).map(([id, t]) => ({ id, label: t.label, description: id })), matchOnDescription: true });
		if (!picked) return;
		const thing = await ask(picked.id);
		if (thing === undefined || !json) return;
		change(withCriteria(json, [...criteria, [freeName(json, thing || picked.id), criterionFor(picked.id, thing, format)]]));
	}
	async function changeThing(name: string, trigger: string) {
		const thing = await ask(trigger);
		if (thing !== undefined) setCriterion(name, criterionFor(trigger, thing, format));
	}
	function rename(name: string, input: HTMLInputElement) {
		const next = input.value.trim();
		if (!next || next === name || criteria.some(([n]) => n === next)) return void (input.value = name);
		change(withCriteria(json!, criteria.map(([n, c]) => [n === name ? next : n, c]), { [name]: next }));
	}
	const list = (key: string): string[] => (Array.isArray(rewards[key]) ? (rewards[key] as unknown[]).filter((v): v is string => typeof v === 'string') : []);
	async function addReward(key: 'loot' | 'recipes') {
		const id = await pickName(app, { of: key === 'loot' ? 'loot_table' : 'recipe', root, placeholder: key === 'loot' ? 'Gives out of which loot table?' : 'Which recipe does the player learn?', except: list(key) });
		if (id) setReward(key, [...list(key), id]);
	}
	async function chooseFunction() {
		const id = await pickName(app, { of: 'function', root, placeholder: 'Which function runs as the player?', nothing: 'None' });
		if (id !== undefined) setReward('function', id);
	}
</script>

{#snippet text(key: 'title' | 'description', label: string)}
	{@const plain = plainText(display?.[key])}
	<label>{label}<input disabled={locked || plain === undefined} title={plain === undefined ? 'This text has parts: change it in the source' : undefined} value={plain ?? wordsIn(display?.[key])} onchange={(e) => change({ ...json, display: { ...display, [key]: withText(display?.[key], e.currentTarget.value) } })} /></label>
{/snippet}
{#snippet check(key: string, label: string, otherwise: boolean)}
	<label class="check"><input type="checkbox" disabled={locked} checked={(display?.[key] ?? otherwise) === true} onchange={(e) => setDisplay(key, e.currentTarget.checked, otherwise)} />{label}</label>
{/snippet}

<SplitEditor {editor} id="advancement" label="Advancement Toolbar" viewIcon={Trophy} viewLabel="Advancement" edits>
	{#snippet view()}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="advancement" onkeydown={(e) => !(e.target as Element).closest('input') && undoKey(editor, e)}>
			<NameWarnings path={editor.document.resource} />
			{#if error}<EmptyState title="The advancement cannot be shown">There is a mistake in the source: {error}</EmptyState>
			{:else if json && !Object.keys(json).length}<EmptyState title="Nothing in it yet"><IconButton icon={Plus} size={14} label="Start With an Example" text="Start With an Example" display="both" disabled={locked} onclick={() => change(newAdvancement(format))} /></EmptyState>
			{:else if json}
				<section>
					<header><b>Looks</b><span class="space"></span>
						<label class="check"><input type="checkbox" disabled={locked} checked={!!display} onchange={(e) => change(e.currentTarget.checked ? { ...json, display: newAdvancement(format).display } : put(json, 'display', undefined))} />Shown to players</label>
					</header>
					{#if display}
						<div class="card" class:challenge={frame === 'challenge'}>
							<button type="button" class="icon {frame}" disabled={locked} title="Choose the picture" aria-label="Picture: {wordsOf(iconOf(json)) || 'none'}" onclick={chooseIcon}><ItemPicture id={iconOf(json)} size={36} /></button>
							<div><b>{wordsIn(display.title) || 'No title'}</b><span>{wordsIn(display.description)}</span></div>
						</div>
						<div class="fields">
							{@render text('title', 'Title')}
							{@render text('description', 'Description')}
							<label>Kind<Select label="Kind" value={frame} disabled={locked} options={choices(FRAMES)} onchange={(v) => setDisplay('frame', v, 'task')} /></label>
							{#if !parent}<label>Background of the tab<Select label="Background" value={backgroundOf(json)} placeholder={display.background ? 'Own picture' : 'None'} disabled={locked} options={BACKGROUNDS.map((b) => ({ value: b, label: wordsOf(b) }))} onchange={(b) => setDisplay('background', backgroundFor(b, format))} /></label>{/if}
						</div>
						<div class="checks">
							{@render check('show_toast', 'Pops up in the corner', true)}
							{@render check('announce_to_chat', 'Told in chat', true)}
							{@render check('hidden', 'Hidden until it is earned', false)}
						</div>
					{:else}<p>Without a picture and title it works in secret, for example to run a function or to give recipes.</p>{/if}
					<div class="line">
						<span>Comes after</span>
						<button type="button" class="pick" disabled={locked} onclick={chooseParent}>{parent ? withoutSpace(parent) : 'Nothing: it starts its own tab'}</button>
						{#if parent}<IconButton icon={ExternalLink} size={13} label="Open" onclick={openParent} />{/if}
					</div>
				</section>

				<section>
					<header>
						<b>Earned when</b>
						{#if criteria.length > 1}
							<Select small label="How many are needed" value={need} disabled={locked} options={[{ value: 'all', label: 'All of these happened' }, { value: 'any', label: 'One of these happened' }, ...(need === 'other' ? [{ value: 'other' as const, label: 'A combination, in the source' }] : [])]} onchange={(v) => v !== 'other' && change(withNeed(json!, v))} />
						{/if}
					</header>
					{#each criteria as [name, criterion] (name)}
						{@const trigger = shortName(criterion.trigger)}
						{@const thing = thingOf(criterion)}
						<div class="line">
							<Select small label="What happens" value={trigger} disabled={locked} options={triggers(trigger)} onchange={(t) => setCriterion(name, criterionFor(t, TRIGGERS[t]?.thing && TRIGGERS[t].thing === TRIGGERS[trigger]?.thing && thing !== 'any' ? (thing ?? '') : '', format))} />
							{#if thing === undefined}<span class="special" title="It has more conditions: change them in the source">with more conditions</span>
							{:else if TRIGGERS[trigger]?.thing}
								<button type="button" class="pick" disabled={locked} title={thing === 'any' ? undefined : thing} onclick={() => changeThing(name, trigger)}>
									{#if thing !== 'any' && /^(item|block)$/.test(TRIGGERS[trigger].thing)}<ItemPicture id={thing} size={20} />{/if}
									{thing === 'any' ? 'Any' : /^(recipe|loot_table)$/.test(TRIGGERS[trigger].thing) ? withoutSpace(thing) : wordsOf(thing)}
								</button>
							{/if}
							<span class="space"></span>
							<input class="name" aria-label="Name of this criterion" title="Its name, for commands" disabled={locked} value={name} onchange={(e) => rename(name, e.currentTarget)} />
							{#if !locked}<IconButton icon={Trash} size={13} label="Delete" onclick={() => setCriterion(name, undefined)} />{/if}
						</div>
					{:else}<p class="warning">The game needs at least one.</p>{/each}
					{#if !locked}<IconButton icon={Plus} size={14} label="Add" text="Add" display="both" onclick={addCriterion} />{/if}
				</section>

				<section>
					<header><b>Gives</b></header>
					<div class="line"><span>Experience</span><input type="number" min="0" disabled={locked} aria-label="Experience" value={typeof rewards.experience === 'number' ? rewards.experience : 0} onchange={(e) => setReward('experience', Math.max(0, Math.round(Number(e.currentTarget.value) || 0)), 0)} /></div>
					<div class="line"><span>Runs</span><button type="button" class="pick" disabled={locked} onclick={chooseFunction}>{typeof rewards.function === 'string' ? withoutSpace(rewards.function) : 'No function'}</button></div>
					{#each [['loot', 'Items from'], ['recipes', 'Recipes']] as const as [key, label] (key)}
						<div class="line">
							<span>{label}</span>
							{#each list(key) as id (id)}<span class="chip">{withoutSpace(id)}{#if !locked}<button type="button" aria-label="Remove {id}" onclick={() => setReward(key, list(key).filter((v) => v !== id))}><X size={11} /></button>{/if}</span>{/each}
							{#if !locked}<IconButton icon={Plus} size={13} label={key === 'loot' ? 'Add Loot Table' : 'Add Recipe'} onclick={() => addReward(key)} />{/if}
						</div>
					{/each}
				</section>
			{/if}
		</div>
	{/snippet}
</SplitEditor>

<style>
	.advancement {
		height: 100%;
		box-sizing: border-box;
		padding: 14px;
		overflow: auto;
		font-size: var(--cc-font-size-sm);
	}
	section {
		max-width: 820px;
		margin-bottom: 14px;
		padding-bottom: 8px;
		border: 1px solid var(--cc-border);
		border-radius: 8px;
	}
	section > :global(:not(header)) {
		margin: 8px 10px 0;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		min-height: 26px;
		padding: 6px 10px;
		border-bottom: 1px solid var(--cc-border);
		border-radius: 8px 8px 0 0;
		background: var(--cc-bg-panel);
	}
	.card {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.card > div {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.card span {
		color: var(--cc-fg-muted);
	}
	.card.challenge b {
		color: #c77dff;
	}
	.icon {
		display: grid;
		flex: none;
		place-items: center;
		width: 56px;
		height: 56px;
		padding: 0;
		border: 2px solid #c8a13a;
		border-radius: 4px;
		background: var(--cc-bg-input);
	}
	.icon.goal {
		border-radius: 28px;
	}
	.icon.challenge {
		border-color: #c77dff;
		border-radius: 16px 4px;
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
		gap: 10px;
	}
	.fields label {
		display: grid;
		gap: 4px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.checks {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--cc-fg-muted);
	}
	input:not([type='checkbox']) {
		box-sizing: border-box;
		min-width: 0;
		height: 28px;
		padding: 0 8px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 5px;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
	}
	.line > span:first-child:not(.space) {
		min-width: 86px;
		color: var(--cc-fg-muted);
	}
	.line .name {
		width: 150px;
		height: 24px;
		color: var(--cc-fg-muted);
	}
	.pick {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 26px;
		padding: 2px 9px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 5px;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
	}
	.pick:hover:not(:disabled) {
		border-color: var(--cc-accent);
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 1px 4px 1px 8px;
		border-radius: 9px;
		background: var(--cc-bg-active);
	}
	.chip button {
		display: grid;
		padding: 2px;
		border: none;
		background: none;
		color: var(--cc-fg-muted);
	}
	.special {
		color: var(--cc-fg-subtle);
		font-style: italic;
	}
	.space {
		flex: 1;
	}
	p {
		color: var(--cc-fg-muted);
	}
	p.warning {
		color: var(--cc-warning);
	}
</style>
