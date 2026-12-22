<script lang="ts">
	import Play from '@lucide/svelte/icons/play';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { getApp } from '#lib/app/app-context.ts';
	import { readText } from '#lib/app/native-project.ts';
	import { mediaUrl } from '#lib/app/media-url.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { parseId, placeholders } from './check';
	import { changeJson, packState } from './pack.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { choices } from '#lib/components/ui/options.ts';

	/** The texts of a pack next to their translation, and its sound events. Changes go to the files at once; Local History keeps the earlier versions. */
	let {}: EditorProps = $props();
	const app = getApp();
	const packs = $derived(packState.packs);
	type Json = Record<string, unknown>;

	let tab = $state<'languages' | 'sounds'>('languages');
	const namespaces = $derived(packs?.report?.namespaces ?? []);
	let chosen = $state('');
	const ns = $derived(namespaces.includes(chosen) ? chosen : (namespaces.find((n) => n !== 'minecraft') ?? namespaces[0] ?? ''));
	const names = $derived((packs?.files ?? []).flatMap((f) => new RegExp(`^assets/${ns.replace(/\./g, '\\.')}/lang/(.+)\\.json$`).exec(f)?.[1] ?? []));
	let chosenLanguage = $state('');
	const language = $derived(names.includes(chosenLanguage) ? chosenLanguage : (names.find((n) => n !== 'en_us') ?? 'en_us'));

	let base = $state.raw<Json>({});
	let texts = $state.raw<Json>({});
	let events = $state.raw<Json>({});
	const langFile = (name: string) => `assets/${ns}/lang/${name}.json`;
	const soundsFile = $derived(`assets/${ns}/sounds.json`);

	$effect(() => {
		void packs?.revision;
		if (!packs || !ns) return;
		const files = new Set(packs.files);
		const read = async (file: string): Promise<Json> => (files.has(file) ? (JSON.parse(await readText(packs.path(file))) as Json) : {});
		let stale = false;
		void Promise.all([read(langFile('en_us')).catch(() => ({})), read(langFile(language)).catch(() => ({})), read(soundsFile).catch(() => ({}))]).then(([b, t, e]) => {
			if (!stale) [base, texts, events] = [b, t, e];
		});
		return () => void (stale = true);
	});

	let search = $state('');
	let onlyMissing = $state(false);
	let limit = $state(200);
	const keys = $derived([...new Set([...Object.keys(base), ...Object.keys(texts)])]);
	const missing = $derived(keys.filter((k) => !(k in texts)).length);
	const rows = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return keys.filter((k) => (!onlyMissing || !(k in texts)) && (!q || k.toLowerCase().includes(q) || String(base[k] ?? '').toLowerCase().includes(q) || String(texts[k] ?? '').toLowerCase().includes(q)));
	});

	async function change(file: string, edit: (data: Json) => Json) {
		if (!packs) return;
		try {
			await changeJson(app, packs.path(file), edit);
			packs.changed();
		} catch (error) {
			app.reportError(error, `Could not change ${file.split('/').at(-1)}`);
		}
	}

	function setText(name: string, key: string, value: string) {
		const without = ({ [key]: _, ...rest }: Json) => rest;
		// In a translation an empty text means "not translated"; the order follows the English file.
		const edit = (data: Json): Json => {
			if (!value && name !== 'en_us') return without(data);
			if (key in data) return { ...data, [key]: value };
			const next: Json = { ...data, [key]: value };
			return Object.fromEntries([...Object.keys(base).filter((k) => k in next), ...Object.keys(next).filter((k) => !(k in base))].map((k) => [k, next[k]]));
		};
		if (name === language) texts = edit(texts);
		if (name === 'en_us') base = edit(base);
		void change(langFile(name), edit);
	}

	async function addKey() {
		const key = (await app.dialogs.prompt({ title: 'New Text', message: 'Name, for example item.mypack.lamp', okLabel: 'Add' }))?.trim();
		if (!key) return;
		search = key;
		onlyMissing = false;
		if (!(key in base)) setText('en_us', key, '');
	}

	async function addLanguage() {
		const name = (await app.dialogs.prompt({ title: 'New Language', message: 'Code, for example nl_nl or de_de', okLabel: 'Add' }))?.trim().toLowerCase();
		if (!name || !packs) return;
		if (!/^[a-z0-9_]+$/.test(name)) return void app.notifications.warn('Not a language code', 'Use a code such as nl_nl.');
		if (!names.includes(name)) await changeJson(app, packs.path(langFile(name)), (d) => d).catch((error) => app.reportError(error, 'Could not add the language'));
		await packs.refresh();
		chosenLanguage = name;
	}

	// ---- sounds ----
	interface Sound {
		id: string;
		file: string;
		event: boolean;
	}
	const soundsOf = (event: unknown): Sound[] =>
		((event as { sounds?: unknown[] } | undefined)?.sounds ?? []).flatMap((s) => {
			const id = typeof s === 'string' ? s : (s as { name?: unknown })?.name;
			if (typeof id !== 'string') return [];
			const p = parseId(id);
			return [{ id, file: `assets/${p.ns}/sounds/${p.path}.ogg`, event: (s as { type?: unknown })?.type === 'event' }];
		});
	const listed = $derived(new Set(Object.values(events).flatMap((e) => soundsOf(e).map((s) => s.file))));
	const loose = $derived((packs?.files ?? []).filter((f) => f.startsWith(`assets/${ns}/sounds/`) && f.endsWith('.ogg') && !listed.has(f)));
	const has = $derived(new Set(packs?.files));

	let player: HTMLAudioElement | undefined;
	async function play(file: string) {
		if (!packs) return;
		player?.pause();
		player = new Audio(await mediaUrl(packs.path(file)));
		await player.play().catch((error) => app.reportError(error, 'Could not play the sound'));
	}
	$effect(() => () => player?.pause());

	/** A sound file becomes an event named after its place: sounds/door/open.ogg is "door.open". */
	function addSound(file: string) {
		const path = file.slice(`assets/${ns}/sounds/`.length, -4);
		// door/open1 and door/open2 are two takes of the same event.
		const name = path.replace(/\//g, '.').replace(/[_-]?\d+$/, '') || path;
		const id = `${ns}:${path}`;
		const edit = (data: Json): Json => {
			const event = (data[name] ?? {}) as Json;
			return { ...data, [name]: { ...event, sounds: [...((event.sounds as unknown[]) ?? []), id] } };
		};
		events = edit(events);
		void change(soundsFile, edit);
	}
	function removeEvent(name: string) {
		const edit = ({ [name]: _, ...rest }: Json) => rest;
		events = edit(events);
		void change(soundsFile, edit);
	}
	function setSubtitle(name: string, value: string) {
		const edit = (data: Json): Json => {
			const { subtitle: _, ...event } = (data[name] ?? {}) as Json;
			return { ...data, [name]: value ? { ...event, subtitle: value } : event };
		};
		events = edit(events);
		void change(soundsFile, edit);
	}
</script>

{#if !packs?.root}
	<EmptyState title="No resource pack open">Open a folder with a pack.mcmeta file.</EmptyState>
{:else}
	<div class="editor">
		<div class="bar">
			<div class="tabs" role="tablist">
				<button type="button" role="tab" aria-selected={tab === 'languages'} onclick={() => (tab = 'languages')}>Languages</button>
				<button type="button" role="tab" aria-selected={tab === 'sounds'} onclick={() => (tab = 'sounds')}>Sounds</button>
			</div>
			<Select label="Namespace" value={ns} options={namespaces.map((n) => ({ value: n, label: n }))} onchange={(n) => (chosen = n)} />
			{#if tab === 'languages'}
				<Select label="Language" value={language} options={choices(names.length ? names : ['en_us'])} onchange={(n) => (chosenLanguage = n)} />
				<Button size="sm" onclick={addLanguage}>Add Language</Button>
				<Button size="sm" onclick={addKey}>Add Text</Button>
				<input class="search" type="search" placeholder="Search" aria-label="Search texts" bind:value={search} />
				{#if language !== 'en_us'}<label><input type="checkbox" bind:checked={onlyMissing} /> Not translated ({missing})</label>{/if}
			{/if}
		</div>
		{#if tab === 'languages'}
			<div class="rows" style:--columns={language === 'en_us' ? '1fr 2fr' : '1fr 1.5fr 1.5fr'}>
				<div class="row title"><span>Name</span><span>en_us</span>{#if language !== 'en_us'}<span>{language}</span>{/if}</div>
				{#each rows.slice(0, limit) as key (key)}
					{@const from = base[key]}
					{@const to = texts[key]}
					<div class="row">
						<code title={key}>{key}</code>
						<input aria-label="{key} in en_us" value={from ?? ''} onchange={(e) => setText('en_us', key, e.currentTarget.value)} />
						{#if language !== 'en_us'}
							<input
								aria-label="{key} in {language}"
								class:missing={to === undefined}
								class:odd={typeof from === 'string' && typeof to === 'string' && placeholders(from) !== placeholders(to)}
								title={typeof from === 'string' && typeof to === 'string' && placeholders(from) !== placeholders(to) ? 'The placeholders (%s) differ from the English text' : undefined}
								placeholder="Not translated"
								value={to ?? ''}
								onchange={(e) => setText(language, key, e.currentTarget.value)}
							/>
						{/if}
					</div>
				{:else}
					<p>{keys.length ? 'Nothing matches.' : 'No texts yet.'}</p>
				{/each}
				{#if rows.length > limit}<Button size="sm" onclick={() => (limit += 500)}>Show More ({rows.length - limit})</Button>{/if}
			</div>
		{:else}
			<div class="rows" style:--columns="1fr 1.5fr 1fr auto">
				<div class="row title"><span>Event</span><span>Sounds</span><span>Subtitle</span><span></span></div>
				{#each Object.entries(events) as [name, event] (name)}
					<div class="row">
						<code title={name}>{name}</code>
						<div class="sounds">
							{#each soundsOf(event) as s, i (i)}
								<button type="button" class:gone={!s.event && !has.has(s.file)} disabled={s.event || !has.has(s.file)} title={s.event ? 'Another event' : has.has(s.file) ? 'Play' : 'Not in this pack'} onclick={() => play(s.file)}><Play size={11} />{s.id}</button>
							{/each}
						</div>
						<input aria-label="Subtitle of {name}" placeholder="Name of a text" value={((event as Json)?.subtitle as string) ?? ''} onchange={(e) => setSubtitle(name, e.currentTarget.value.trim())} />
						<IconButton icon={Trash} size={13} label="Delete Event" onclick={() => removeEvent(name)} />
					</div>
				{:else}
					<p>No sound events yet. Put .ogg files in assets/{ns}/sounds.</p>
				{/each}
				{#if loose.length}
					<h3>Files without an event</h3>
					{#each loose as file (file)}
						<div class="loose">
							<IconButton icon={Play} size={13} label="Play" onclick={() => play(file)} />
							<IconButton icon={Plus} size={13} label="Make an Event" onclick={() => addSound(file)} />
							<code>{file.slice(`assets/${ns}/sounds/`.length)}</code>
						</div>
					{/each}
				{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	.editor {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.bar {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.tabs button {
		padding: 4px 10px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		cursor: pointer;
	}
	.tabs button[aria-selected='true'] {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.search {
		flex: 1;
		min-width: 120px;
	}
	label {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	input:not([type='checkbox']) {
		box-sizing: border-box;
		height: 26px;
		padding: 0 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	.rows {
		flex: 1;
		padding: 0 var(--cc-space-3) var(--cc-space-3);
		overflow: auto;
	}
	.row {
		display: grid;
		grid-template-columns: var(--columns);
		align-items: center;
		gap: var(--cc-space-2);
		padding: 3px 0;
	}
	.title {
		position: sticky;
		top: 0;
		z-index: 1;
		padding: var(--cc-space-2) 0;
		background: var(--cc-bg-editor);
		color: var(--cc-fg-muted);
	}
	.row > input {
		width: 100%;
		min-width: 0;
	}
	.row > code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row > input.missing {
		border-style: dashed;
	}
	.row > input.odd {
		border-color: #e5a13a;
	}
	.sounds {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		min-width: 0;
	}
	.sounds button {
		display: flex;
		align-items: center;
		gap: 4px;
		max-width: 100%;
		padding: 2px 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.sounds button:disabled {
		color: var(--cc-fg-subtle);
		cursor: default;
	}
	.sounds .gone {
		border-color: #e5484d;
	}
	.loose {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	h3 {
		margin: var(--cc-space-4) 0 var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
	}
	p {
		color: var(--cc-fg-subtle);
	}
</style>
