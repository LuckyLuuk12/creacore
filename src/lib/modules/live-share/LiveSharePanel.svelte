<script lang="ts">
	import Copy from '@lucide/svelte/icons/copy';
	import Eye from '@lucide/svelte/icons/eye';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import Link from '@lucide/svelte/icons/link';
	import LocateFixed from '@lucide/svelte/icons/locate-fixed';
	import LogOut from '@lucide/svelte/icons/log-out';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import UserX from '@lucide/svelte/icons/user-x';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import Avatar from './Avatar.svelte';
	import { smallPicture } from './people.svelte';
	import { MAX_NAME, type Access, type Person } from './protocol';
	import { live } from './state.svelte';

	let {}: PanelProps = $props();
	const app = getApp();
	const session = $derived(live.session);
	const host = $derived(session?.kind === 'host' ? session : undefined);
	const guest = $derived(session?.kind === 'guest' ? session : undefined);
	const profile = $derived(live.people?.profile);
	let now = $state(Date.now());
	let picture = $state<HTMLInputElement>();
	let making = $state(false);

	$effect(() => {
		// The panel can be the first thing that is opened.
		if (!live.people) void app.run('liveShare.show');
	});
	$effect(() => {
		if (!host?.link) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const left = $derived(host?.link ? Math.max(0, Math.ceil((host.link.until - now) / 1000)) : 0);

	const ACCESS: { value: Access; label: string }[] = [
		{ value: 'view', label: 'Can view' },
		{ value: 'edit', label: 'Can edit' }
	];
	const KINDS = { edited: 'Changed', created: 'Made', renamed: 'Renamed', deleted: 'Deleted' };

	async function copy(url: string) {
		await navigator.clipboard.writeText(url);
		app.notifications.success('Link copied', 'Send it to the person you want to work with, and to nobody else.');
	}

	async function newLink() {
		making = true;
		try {
			await host?.makeLink();
		} catch (error) {
			app.notifications.error('No link could be made', nativeErrorMessage(error));
		} finally {
			making = false;
		}
	}

	async function choosePicture(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file || !live.people) return;
		try {
			live.people.setProfile({ ...live.people.profile, picture: await smallPicture(file) });
		} catch (error) {
			app.notifications.warn('This picture cannot be used', nativeErrorMessage(error));
		}
	}
</script>

{#snippet code(value: string)}
	<div class="code" aria-label={value.split('').join(' ')}>{value.slice(0, 3)} {value.slice(3)}</div>
{/snippet}

{#snippet warning(seen: 'known' | 'other' | 'new')}
	{#if seen === 'known'}<p class="muted small">You worked with this device before.</p>
	{:else if seen === 'other'}<p class="warn small"><ShieldAlert size={14} aria-hidden="true" /><span>You know somebody with this name, but this is another device or browser. Make sure that it is them.</span></p>{/if}
{/snippet}

{#snippet people(list: Person[], me: string)}
	{@const presence = session?.presence}
	<ul class="people">
		{#each list as p (p.id)}
			{@const place = presence?.places.get(p.id)}
			<li>
				<Avatar person={p} id={p.id} />
				<div class="grow">
					<div class="name">{p.name}{#if p.id === me}&nbsp;<span class="muted">(you)</span>{/if}</div>
					<div class="muted small cut" title={place?.doc}>{p.id === 'host' ? 'Host' : p.access === 'edit' ? 'Can edit' : 'Can view'}{#if place?.doc}&nbsp;· {basename(place.doc)}{/if}</div>
				</div>
				{#if p.id !== me}
					<IconButton icon={LocateFixed} label={presence?.following === p.id ? 'Stop following' : 'Follow: open what they open'} active={presence?.following === p.id} onclick={() => presence?.follow(p.id)} />
				{/if}
				{#if host && p.id !== 'host'}
					<Select small label="What they may do" value={p.access} options={ACCESS} onchange={(access) => host.setAccess(p.id, access)} />
					<IconButton icon={UserX} label="Remove from the session" onclick={() => host.remove(p.id)} />
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<div class="live">
	{#if host}
		<section class="card">
			<div>
				<h2>{host.share.only ? 'You share one file' : 'You share a folder'}</h2>
				<p class="cut muted" title={host.share.name}>{host.share.name}</p>
			</div>
			{#if host.paused}
				<p class="warn"><ShieldAlert size={14} aria-hidden="true" /><span>Paused: another folder is open now. Your guests see nothing until you share it, or open the first one again.</span></p>
				{#if app.project.root}<Button variant="primary" onclick={() => host.shareOpen()}>Share "{basename(app.project.root)}" too</Button>{/if}
			{/if}
			{#if host.link && left > 0}
				<div class="row">
					<input class="grow" readonly value={host.link.url} aria-label="Link to join" onfocus={(e) => e.currentTarget.select()} />
					<IconButton icon={Copy} label="Copy link" onclick={() => copy(host.link!.url)} />
				</div>
				<p class="muted small">Works for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more. You decide about everyone who comes with it. <button type="button" class="text" onclick={() => host.endLink()}>End it now</button></p>
			{:else}
				<Button onclick={newLink} disabled={making}><Link size={14} aria-hidden="true" />New link for more people</Button>
			{/if}
		</section>

		{#each host.requests as r (r.n)}
			<section class="card ask">
				<div class="row"><Avatar person={r.profile} size={40} /><div class="grow"><div class="name">{r.profile.name}</div><div class="muted small">wants to join</div></div></div>
				{@render code(r.code)}
				<p class="small">Ask them, for example in a call, which code they see. Only let them in when it is the same.</p>
				{@render warning(r.seen)}
				{#if r.connecting}<p class="muted">Connecting…</p>
				{:else}
					<div class="actions">
						<Button variant="primary" onclick={() => host.admit(r.n, 'view')}>Same code: let in to view</Button>
						<Button onclick={() => host.admit(r.n, 'edit')}>Let in to edit</Button>
						<Button variant="danger" onclick={() => host.refuse(r.n)}>Refuse</Button>
					</div>
				{/if}
			</section>
		{/each}

		<section>
			<h3>People</h3>
			{@render people(host.presence.people, 'host')}
			{#if !host.guests.length}<p class="muted small">Nobody has joined yet.</p>{/if}
		</section>

		{#if host.changes.length}
			<section>
				<h3>Changed by guests</h3>
				<ul class="changes">
					{#each host.changes as c (`${c.doc}|${c.by}|${c.kind}`)}
						<li>
							<button type="button" class="text cut" title={c.doc} disabled={c.kind === 'deleted'} onclick={() => app.run('file.openPath', host.pathOf(c.doc))}>{c.doc}</button>
							<span class="muted small">{KINDS[c.kind]} by {c.by}</span>
							{#if c.runs && c.kind !== 'deleted'}<span class="warn small"><ShieldAlert size={13} aria-hidden="true" />Can run something: look at it first</span>{/if}
						</li>
					{/each}
				</ul>
				<p class="muted small">Local History keeps what the files were before. Deleted files are in the trash.</p>
			</section>
		{/if}
		<div class="actions"><Button variant="danger" onclick={() => app.run('liveShare.stop')}><LogOut size={14} aria-hidden="true" />Stop sharing</Button></div>
	{:else if guest}
		<section class="card">
			{#if guest.phase === 'connecting'}
				<h2>Looking for the host…</h2>
			{:else if guest.phase === 'waiting'}
				<div class="row"><Avatar person={guest.host} size={40} /><div class="grow"><div class="name">{guest.host.name}</div><div class="muted small">has to let you in</div></div></div>
				{@render code(guest.code)}
				<p class="small">Tell them this code, for example in a call. They see the same one when nobody is in between.</p>
				{@render warning(guest.seen)}
			{:else if guest.phase === 'joining'}
				<h2>Connecting…</h2>
				<p class="muted small">{guest.host.name} let you in. This can take half a minute.</p>
			{:else if guest.phase === 'question'}
				<h2>Do you trust it?</h2>
				<p class="muted small">Answer the question to open what {guest.host.name} shares.</p>
			{:else if guest.phase === 'declined'}
				<h2>Not opened</h2>
				<p class="muted small">You did not trust "{guest.share?.name}". Nothing of it was read.</p>
				<Button onclick={() => guest.trust()}>Ask me again</Button>
			{:else if guest.phase === 'paused'}
				<h2>Paused</h2>
				<p class="muted small">{guest.host.name} has another folder open. You are asked again if they share it.</p>
			{:else}
				<div>
					<h2>{guest.share?.name}</h2>
					<p class="muted small">{guest.access === 'edit' ? 'You can edit. Your changes are saved on the computer of the host.' : 'You can view. The host can let you edit.'}</p>
				</div>
				{#if app.project.root !== guest.root}<Button onclick={() => guest.show()}><FolderOpen size={14} aria-hidden="true" />Open the shared folder</Button>{/if}
			{/if}
		</section>
		{#if guest.presence?.people.length}
			<section>
				<h3>People</h3>
				{@render people(guest.presence.people, guest.presence.me)}
			</section>
		{/if}
		<div class="actions"><Button variant="danger" onclick={() => app.run('liveShare.stop')}><LogOut size={14} aria-hidden="true" />{guest.presence ? 'Leave' : 'Cancel'}</Button></div>
	{:else}
		{#if live.ended}<p class="card muted" role="status">{live.ended}</p>{/if}
		<section class="card">
			<h2>Work together</h2>
			<p class="muted">Others join with a link that works for a few minutes. You let each of them in, and type in the same files. It goes directly between your devices, encrypted, and nobody needs an account.</p>
			<div class="actions">
				<Button variant="primary" disabled={!app.project.root} onclick={() => app.run('liveShare.shareFolder')}>Share this folder</Button>
				<Button disabled={!app.editorArea.activeDocument?.resource} onclick={() => app.run('liveShare.shareFile')}>Share only this file</Button>
				<Button onclick={() => app.run('liveShare.join')}>Join with a link</Button>
			</div>
			{#if !app.project.root}<p class="muted small">Open a folder to share it.</p>{/if}
		</section>
		<section>
			<h3>Good to know</h3>
			<ul class="notes muted small">
				<li><Eye size={13} aria-hidden="true" /><span>Guests start with viewing. Files that often hold passwords, such as .env, stay hidden; the settings say which.</span></li>
				<li><ShieldAlert size={13} aria-hidden="true" /><span>People in a session can see each other's internet address, as with any direct connection.</span></li>
				<li><Link size={13} aria-hidden="true" /><span>Some networks, often of companies and schools, allow no direct connection. Then try another network.</span></li>
			</ul>
		</section>
	{/if}

	{#if profile && live.people}
		<section>
			<h3>You</h3>
			<div class="row">
				<button type="button" class="picture" title="Choose a picture" aria-label="Choose a picture" onclick={() => picture?.click()}><Avatar person={profile} size={36} /></button>
				<input class="grow" value={profile.name} maxlength={MAX_NAME} placeholder="Your name" aria-label="Your name" onchange={(e) => live.people!.setProfile({ ...profile, name: e.currentTarget.value })} />
				{#if profile.picture}<IconButton icon={Trash2} label="Remove picture" onclick={() => live.people!.setProfile({ name: profile.name })} />{/if}
				<input bind:this={picture} type="file" accept="image/*" hidden onchange={choosePicture} />
			</div>
			<p class="muted small">Kept on this device, and sent to the people you connect with. A change counts from the next session.</p>
			{#if live.people.known.length}<p class="muted small">Known devices: {live.people.known.length}. <button type="button" class="text" onclick={() => live.people!.forgetAll()}>Forget them</button></p>{/if}
		</section>
	{/if}
</div>

<style>
	.live {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-4, 16px);
		height: 100%;
		overflow-y: auto;
		padding: var(--cc-space-3);
		font-size: var(--cc-font-size-md);
	}
	section {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
	}
	.card {
		gap: var(--cc-space-3);
		padding: var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
	}
	.ask {
		border-color: var(--cc-accent);
	}
	h2 {
		margin: 0;
		font-size: var(--cc-font-size-lg, 15px);
	}
	h3 {
		margin: 0 0 0 2px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		font-weight: 600;
	}
	p {
		margin: 0;
		line-height: 1.45;
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.people li,
	.row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
	}
	.notes li,
	.warn {
		display: flex;
		gap: 6px;
	}
	.notes li > :global(svg),
	.warn > :global(svg) {
		flex: none;
		margin-top: 2px;
	}
	.warn {
		color: var(--cc-warning, #d9821f);
	}
	.changes li {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		min-width: 0;
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.small {
		font-size: var(--cc-font-size-sm);
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.cut {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-2);
	}
	.code {
		padding: var(--cc-space-2);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg);
		font: 600 28px/1.2 var(--cc-font-mono, monospace);
		letter-spacing: 0.08em;
		text-align: center;
		user-select: text;
	}
	input {
		height: var(--cc-size-control);
		padding: 0 var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg);
		color: var(--cc-fg);
		font: inherit;
	}
	.text,
	.picture {
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-accent);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.text:hover:not(:disabled) {
		text-decoration: underline;
	}
	.text:disabled {
		color: inherit;
		cursor: default;
	}
</style>
