<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import { openExternalUrl, pickOpenPath } from '#lib/app/native.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { t } from '#lib/i18n/index.ts';
	import { checkAgent, findAgent } from './agents';
	import { listModels } from './ask';
	import type { Assistant } from './assistant.svelte';
	import { reachOf, readAddress, templateOf, TEMPLATES, type Connection, type Style, type Template } from './providers';
	import type { Model } from './wire';

	let { assistant }: { assistant: Assistant } = $props();
	const app = getApp();

	let template = $state.raw<Template>();
	/** The connection that is changed; a new one has an id already, for its key. */
	let id = $state('');
	let isNew = $state(true);
	let name = $state('');
	let address = $state('');
	let style = $state<Style>('openai');
	let key = $state('');
	let hasKey = $state(false);
	let path = $state('');
	let version = $state('');
	let model = $state('');
	let models = $state.raw<Model[]>();
	let working = $state(false);
	let problem = $state('');

	const KINDS: { kind: Template['kind']; label: string }[] = [
		{ kind: 'cloud', label: 'With an API key' },
		{ kind: 'local', label: 'On your own computer or network' },
		{ kind: 'agent', label: 'With an AI program you have' }
	];
	const STYLES: { value: Style; label: string }[] = [
		{ value: 'openai', label: 'As OpenAI' },
		{ value: 'anthropic', label: 'As Anthropic' }
	];
	const url = $derived(template?.kind === 'cloud' ? template.url : readAddress(address, style));
	const connection = $derived<Connection | undefined>(
		template && { id, template: template.id, name: name.trim() || template.name, style, url: url ?? '', model: model.trim(), path: path || undefined, hasKey, most: models?.find((m) => m.id === model)?.most }
	);
	const reach = $derived(connection && reachOf(connection));

	function start(chosen: Template, from?: Connection) {
		template = chosen;
		isNew = !from;
		id = from?.id ?? crypto.randomUUID();
		name = from?.name ?? chosen.name;
		address = from?.url ?? chosen.url;
		style = from?.style ?? chosen.style;
		hasKey = from?.hasKey ?? false;
		path = from?.path ?? '';
		model = from?.model ?? '';
		key = version = problem = '';
		models = undefined;
		if (chosen.agent) void find(from?.path);
		else if (from) void test();
	}

	async function find(known?: string) {
		working = true;
		problem = '';
		try {
			const found = known ? await checkAgent(known) : await findAgent(template!.agent!);
			path = found?.path ?? known ?? '';
			version = found?.version ?? '';
			if (known && !found) problem = t('This program does not start.');
		} catch (error) {
			problem = nativeErrorMessage(error);
		} finally {
			working = false;
		}
	}

	async function pick() {
		const picked = await pickOpenPath({ title: 'Choose the Program' });
		if (picked) await find(picked);
	}

	/** Keeps the key and asks for the list of models, which shows whether it all works. */
	async function test() {
		if (!connection) return;
		if (!url) return void (problem = t('This is not an address. Give for example localhost:8080 or only 8080.'));
		working = true;
		problem = '';
		try {
			if (key.trim()) {
				const { invoke } = await import('#lib/core/platform/backend.ts');
				await invoke('ai_key_set', { connection: id, url, key: key.trim() });
				key = '';
				hasKey = true;
			}
			models = await listModels(connection);
			if (!models.some((m) => m.id === model)) model = models.length === 1 ? models[0]!.id : model;
			if (!models.length) problem = t('It works, but it has no models yet. Download one in that program first, or type a name.');
		} catch (error) {
			problem = nativeErrorMessage(error);
			models ??= undefined;
		} finally {
			working = false;
		}
	}

	async function forgetKey() {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		await invoke('ai_key_delete', { connection: id });
		hasKey = false;
		models = undefined;
	}

	async function back() {
		// A key that belongs to nothing must not stay behind.
		if (template && isNew && hasKey) await forgetKey().catch(() => undefined);
		if (template) template = undefined;
		else assistant.page = 'chat';
	}

	function save() {
		assistant.setConnection($state.snapshot(connection) as Connection);
		template = undefined;
		assistant.page = 'chat';
	}

	async function remove(c: Connection) {
		const choice = await app.dialogs.confirm({
			title: t('Remove {0}?', c.name),
			message: 'Its key is removed from this computer too. Your chats stay.',
			buttons: [
				{ id: 'remove', label: 'Remove', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'remove') return;
		try {
			await assistant.removeConnection(c.id);
		} catch (error) {
			app.notifications.error('The connection could not be removed', nativeErrorMessage(error));
		}
	}

	const ready = $derived(template?.agent ? !!path && !!version : !!url && !!model.trim() && !key.trim() && (template?.kind !== 'cloud' || hasKey));
</script>

<div class="setup">
	<div class="head">
		<IconButton icon={ArrowLeft} label="Back" onclick={back} />
		<h2>{template ? template.name : 'Set up an AI'}</h2>
	</div>

	{#if !template}
		{#if assistant.connections.length}
			<section>
				<h3>Yours</h3>
				<ul>
					{#each assistant.connections as c (c.id)}
						<li>
							<button type="button" class="choice" onclick={() => start(templateOf(c.template), c)}><strong>{c.name}</strong><span class="muted small">{c.model || c.url || c.path}</span></button>
							<IconButton icon={Trash2} label="Remove" onclick={() => remove(c)} />
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#each KINDS as { kind, label } (kind)}
			<section>
				<h3>{label}</h3>
				<ul>
					{#each TEMPLATES.filter((x) => x.kind === kind) as x (x.id)}
						<li><button type="button" class="choice" onclick={() => start(x)}><strong>{x.name}</strong><span class="muted small">{x.about}</span></button></li>
					{/each}
				</ul>
			</section>
		{/each}
	{:else}
		<p class="muted">{template.about}</p>
		{#if template.site}<button type="button" class="text small" onclick={() => openExternalUrl(template!.site!)}>{template.kind === 'cloud' ? 'Get a key on their website' : 'Open its website'}</button>{/if}

		{#if template.agent}
			<label class="field"><span>Program</span>
				<div class="row"><input readonly value={path} placeholder={working ? 'Looking for it…' : 'Not found'} /><IconButton icon={FolderOpen} label="Choose the program" onclick={pick} /></div>
			</label>
			{#if version}<p class="small muted">Found: {version}</p>
			{:else if !working && !path}<p class="small muted">It is not where such programs usually are. Install it, or choose it yourself.</p>{/if}
			<label class="field"><span>Model (optional)</span><input bind:value={model} placeholder="What the program chooses" spellcheck="false" /></label>
			<p class="note small">CreaCore starts the program itself, unchanged. Sign in to it first, in a terminal; what it costs is between you and its maker. It cannot use its own tools here, only those of CreaCore, so you see each change first.</p>
		{:else}
			{#if template.kind === 'local'}
				<label class="field"><span>Address</span><input bind:value={address} placeholder="localhost:8080" spellcheck="false" onchange={() => (models = undefined)} /></label>
				{#if url && url !== address.trim()}<p class="small muted cut">{url}</p>{/if}
				{#if template.id === 'custom'}<div class="field"><span>How it answers</span><Select bind:value={style} options={STYLES} label="How it answers" /></div>{/if}
				{#if template.id === 'ollama'}<p class="small muted">Give the model room to work: a context of 32,000 tokens or more, in the settings of Ollama.</p>{/if}
			{/if}
			<label class="field"><span>{template.kind === 'cloud' ? 'API key' : 'API key (only if it needs one)'}</span><input type="password" bind:value={key} autocomplete="off" placeholder={hasKey ? 'Kept safely. Type a new one to replace it.' : ''} /></label>
			<p class="small muted">The key goes into the safe storage of your computer and is only sent to this service. {#if hasKey}<button type="button" class="text" onclick={forgetKey}>Remove the key</button>{/if}</p>
			<div><Button variant={ready ? 'secondary' : 'primary'} disabled={working || (template.kind === 'cloud' && !key.trim() && !hasKey)} onclick={test}>{working ? 'Connecting…' : 'Connect'}</Button></div>
			{#if models || model}
				<label class="field"><span>Model</span>
					<input bind:value={model} list="assistant-models" placeholder="Choose or type one" spellcheck="false" />
					<datalist id="assistant-models">{#each models ?? [] as m (m.id)}<option value={m.id}>{m.name}</option>{/each}</datalist>
				</label>
				<p class="small muted">Choose a model that can use tools. Without them it can talk, but not look at your files.</p>
			{/if}
		{/if}
		{#if problem}<p class="problem small" role="alert">{problem}</p>{/if}
		<label class="field"><span>Name</span><input bind:value={name} maxlength="60" /></label>

		<p class="note small">
			{#if reach === 'computer'}What the AI reads stays on this computer.
			{:else if reach === 'network'}What the AI reads goes to this device in your network, not encrypted.
			{:else}What you write, and the parts of files the AI reads, are sent to this service. Do not use it for what may not leave your computer.{/if}
		</p>
		<div class="row"><Button variant="primary" disabled={!ready || working} onclick={save}>Use this</Button><Button onclick={back}>Cancel</Button></div>
	{/if}
</div>

<style>
	.setup {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: var(--cc-space-3);
		overflow-y: auto;
		padding: var(--cc-space-3);
	}
	section {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-1);
	}
	.head,
	.row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	h2,
	h3,
	p,
	ul {
		margin: 0;
	}
	h2 {
		font-size: var(--cc-font-size-lg, 15px);
	}
	h3 {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.choice {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		padding: var(--cc-space-2) var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.choice:hover {
		background: var(--cc-bg-hover);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.field > span {
		font-size: var(--cc-font-size-sm);
		font-weight: 600;
	}
	input {
		flex: 1;
		min-width: 0;
		width: 100%;
		min-height: var(--cc-size-control);
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg);
		color: var(--cc-fg);
		font: inherit;
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.small {
		font-size: var(--cc-font-size-sm);
	}
	.cut {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.note {
		padding: var(--cc-space-2) var(--cc-space-3);
		border-left: 3px solid var(--cc-accent);
		background: var(--cc-bg-elevated);
	}
	.problem {
		color: var(--cc-danger);
		overflow-wrap: anywhere;
		user-select: text;
	}
	.text {
		align-self: flex-start;
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		cursor: pointer;
	}
</style>
