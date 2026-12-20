<script lang="ts">
	import Copy from '@lucide/svelte/icons/copy';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import Keyboard from '@lucide/svelte/icons/keyboard';
	import Laptop from '@lucide/svelte/icons/laptop';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Power from '@lucide/svelte/icons/power';
	import QrCode from '@lucide/svelte/icons/qr-code';
	import ScanLine from '@lucide/svelte/icons/scan-line';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { getApp } from '#lib/app/app-context.ts';
	import { pickFolder } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { DESKTOP_PLATFORMS, net, type Invite, type PeerStatus } from './api';
	import { defaultAccess } from './index';
	import QrScanner from './QrScanner.svelte';
	import { sync } from './state.svelte';

	let { panel: _panel }: PanelProps = $props();
	const app = getApp();
	const status = $derived(sync.status);

	type Adding = 'none' | 'invite' | 'enter' | 'scan';
	let adding = $state<Adding>('none');
	let invite = $state<Invite | undefined>(undefined);
	let code = $state('');
	let pairing = $state(false);
	let now = $state(Date.now());
	const canScan = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

	$effect(() => {
		void sync.refresh();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	// The invitation was used or expired: nothing more to show.
	$effect(() => {
		if (adding === 'invite' && invite && status && !status.inviteExpiresAt) {
			adding = 'none';
			invite = undefined;
		}
	});

	const message = (e: unknown) => String((e as { message?: string })?.message ?? e);
	const fail = (title: string) => (e: unknown) => app.notifications.error(title, message(e));
	const addresses = $derived((status?.addresses ?? []).filter((a) => a !== '127.0.0.1'));
	const remaining = $derived(invite ? Math.max(0, Math.round((invite.expiresAt - now) / 1000)) : 0);

	async function turnOn() {
		const choice = await app.dialogs.confirm({
			title: 'Turn on device sync?',
			message:
				'CreaCore will accept connections from your local network, but only from devices you pair, each one approved by you here. ' +
				'Paired devices can only reach the folders you share, with the access you give them. Everything is encrypted.\n\n' +
				'Your system may ask whether CreaCore may use the network: allow it for private networks only.',
			buttons: [
				{ id: 'on', label: 'Turn On', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (choice === 'on') await net.setEnabled(true).catch(fail('Sync could not start'));
	}

	async function turnOff() {
		await net.setEnabled(false).catch(fail('Could not turn off sync'));
		adding = 'none';
		invite = undefined;
	}

	async function rename() {
		const name = await app.dialogs.prompt({ title: 'Name of this device', value: status?.deviceName, okLabel: 'Rename' });
		if (name) await net.setDeviceName(name).catch(fail('Could not rename'));
	}

	async function showInvite() {
		try {
			invite = await net.createInvite();
			adding = 'invite';
		} catch (e) {
			fail('Could not make a pairing code')(e);
		}
	}

	async function closeAdding() {
		if (adding === 'invite') await net.cancelInvite();
		adding = 'none';
		invite = undefined;
		code = '';
	}

	async function copyCode() {
		if (!invite) return;
		await navigator.clipboard.writeText(invite.code);
		app.notifications.info('Pairing code copied', 'Send it to your other device and paste it there under Enter Code. It works once, for 5 minutes.');
	}

	/** A code from the scanner or pasted: confirm who it is from and what it may do, then pair. */
	async function usePairingCode(text: string) {
		let from: { deviceName: string };
		try {
			from = await net.inspectInvite(text.trim());
		} catch (e) {
			return fail('That code does not work')(e);
		}
		const access = defaultAccess(undefined);
		const choice = await app.dialogs.confirm({
			title: `Pair with "${from.deviceName}"?`,
			message: 'Choose what it may do with the folders this device shares. You can change it any time.',
			buttons: [
				access.write
					? { id: 'full', label: 'Pair, it can read and edit my shared folders', kind: 'primary' }
					: { id: 'none', label: 'Pair, no access to my files', kind: 'primary' },
				access.write ? { id: 'none', label: 'Pair, no access to my files' } : { id: 'full', label: 'Pair, it can read and edit my shared folders' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (choice === 'cancel') return;
		const full = choice === 'full';
		pairing = true;
		adding = 'none';
		try {
			await net.pair(text.trim(), full, full);
			app.notifications.info(`Paired with "${from.deviceName}"`);
			code = '';
		} catch (e) {
			fail('Pairing did not complete')(e);
		} finally {
			pairing = false;
		}
	}

	async function setAccess(peer: PeerStatus, read: boolean, write: boolean) {
		await net.setPeerAccess(peer.id, read, write).catch(fail('Could not change access'));
	}

	async function forget(peer: PeerStatus) {
		const choice = await app.dialogs.confirm({
			title: `Forget "${peer.name}"?`,
			message: 'It is disconnected and can no longer connect. To use it again, pair it again.',
			buttons: [
				{ id: 'forget', label: 'Forget', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (choice === 'forget') await net.forget(peer.id).catch(fail('Could not forget the device'));
	}

	async function ask(peer: PeerStatus, write: boolean) {
		app.notifications.info(`Asking "${peer.name}"`, 'Approve the request on that device.');
		try {
			const { granted } = await net.requestAccess(peer.id, write);
			if (granted) app.notifications.info(`"${peer.name}" allowed it`);
			else app.notifications.warn(`"${peer.name}" did not allow it`);
		} catch (e) {
			fail('The request did not go through')(e);
		}
	}

	async function addShare() {
		let path: string | undefined;
		if (isMobile) path = await app.dialogs.prompt({ title: 'Folder to share', message: 'Full path of the folder, for example /storage/emulated/0/Download.', value: '/storage/emulated/0/' });
		else path = await pickFolder('Share a Folder');
		if (!path) return;
		const name = await app.dialogs.prompt({
			title: 'Name for the shared folder',
			message: 'Paired devices see this name, not the folder\'s location.',
			value: basename(path) || 'Shared',
			okLabel: 'Share'
		});
		if (name) await net.addShare(name, path).catch(fail('Could not share the folder'));
	}

	async function unshare(name: string) {
		await net.removeShare(name).catch(fail('Could not stop sharing'));
	}

	const isDesktopPeer = (p: PeerStatus) => DESKTOP_PLATFORMS.has(p.platform);
</script>

<div class="devices">
	{#if !isTauri()}
		<p class="muted">Device sync needs the CreaCore app.</p>
	{:else if !status}
		<p class="muted">Loading…</p>
	{:else if !status.enabled}
		<section class="intro">
			<ShieldAlert size={20} aria-hidden="true" />
			<div>
				<h2>Device sync is off</h2>
				<p>Pair CreaCore on your phone and computer to browse and edit each other's shared folders.</p>
				<ul>
					<li>Only devices you pair and approve can connect.</li>
					<li>They only see the folders you share, with the access you choose.</li>
					<li>Connections are encrypted. Turn sync off any time to disconnect everything.</li>
				</ul>
				<Button variant="primary" onclick={turnOn}><Power size={14} aria-hidden="true" /> Turn On Sync</Button>
			</div>
		</section>
	{:else}
		<section class="me">
			<div class="row">
				<span class="name">{status.deviceName}</span>
				<button type="button" class="icon" aria-label="Rename this device" title="Rename this device" onclick={rename}><Pencil size={13} /></button>
			</div>
			<p class="muted small">
				{status.listening ? `Reachable at ${addresses.join(', ') || 'no network'}, port ${status.port}` : 'Not listening'}
			</p>
			<Button variant="danger" size="sm" onclick={turnOff}><Power size={13} aria-hidden="true" /> Disconnect All and Turn Off</Button>
		</section>

		<section>
			<h3>Add a device</h3>
			{#if pairing}
				<p class="pairing">
					{#if sync.pairing?.code}
						Approve on "{sync.pairing.peerName}": it should show <strong>{sync.pairing.code}</strong>.
					{:else}
						Connecting…
					{/if}
				</p>
			{:else if adding === 'invite' && invite}
				<div class="invite">
					<div class="qr" aria-label="Pairing QR code">{@html invite.qrSvg}</div>
					<p class="small">
						On the other device open Devices and choose <strong>Scan Code</strong>, or copy this code to it and choose <strong>Enter Code</strong>.
						It works once, for {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} more.
					</p>
					<div class="actions">
						<Button size="sm" onclick={copyCode}><Copy size={13} aria-hidden="true" /> Copy Code</Button>
						<Button size="sm" variant="ghost" onclick={closeAdding}>Cancel</Button>
					</div>
				</div>
			{:else if adding === 'scan'}
				<QrScanner onresult={(c) => void usePairingCode(c)} oncancel={closeAdding} />
			{:else if adding === 'enter'}
				<textarea bind:value={code} rows="3" placeholder="Paste the code (creacore-pair:…)" spellcheck="false" autocapitalize="off"></textarea>
				<div class="actions">
					<Button size="sm" variant="primary" disabled={!code.trim()} onclick={() => usePairingCode(code)}>Pair</Button>
					<Button size="sm" variant="ghost" onclick={closeAdding}>Cancel</Button>
				</div>
			{:else}
				<div class="actions">
					{#if !isMobile}
						<Button size="sm" variant="primary" onclick={showInvite}><QrCode size={13} aria-hidden="true" /> Show Pairing Code</Button>
					{/if}
					{#if canScan}
						<Button size="sm" variant={isMobile ? 'primary' : 'secondary'} onclick={() => (adding = 'scan')}><ScanLine size={13} aria-hidden="true" /> Scan Code</Button>
					{/if}
					<Button size="sm" onclick={() => (adding = 'enter')}><Keyboard size={13} aria-hidden="true" /> Enter Code</Button>
					{#if isMobile}
						<Button size="sm" onclick={showInvite}><QrCode size={13} aria-hidden="true" /> Show Code</Button>
					{/if}
				</div>
			{/if}
		</section>

		<section>
			<h3>Paired devices</h3>
			{#each status.peers as peer (peer.id)}
				{@const Icon = isDesktopPeer(peer) ? Laptop : Smartphone}
				<article class="peer">
					<div class="row">
						<Icon size={16} aria-hidden="true" />
						<span class="name">{peer.name}</span>
						<span class="dot" class:on={peer.connected} title={peer.connected ? 'Connected' : 'Not connected'}></span>
					</div>
					<div class="actions">
						{#if peer.connected && peer.remote.read}
							<Button size="sm" variant="primary" onclick={() => app.run('sync.browse', peer.id)}><FolderOpen size={13} aria-hidden="true" /> Browse</Button>
						{/if}
						{#if peer.connected && !peer.remote.read}
							<Button size="sm" onclick={() => ask(peer, false)}>Ask to See Files</Button>
						{/if}
						{#if peer.connected && peer.remote.read && !peer.remote.write}
							<Button size="sm" onclick={() => ask(peer, true)}>Ask to Edit</Button>
						{/if}
						{#if peer.connected}
							<Button size="sm" variant="ghost" onclick={() => net.disconnect(peer.id)}>Disconnect</Button>
						{:else}
							<Button size="sm" variant="ghost" onclick={() => net.connect(peer.id).catch(fail(`Could not reach "${peer.name}"`))}>Connect</Button>
						{/if}
						<button type="button" class="icon" aria-label="Forget {peer.name}" title="Forget this device" onclick={() => forget(peer)}><Trash2 size={13} /></button>
					</div>
					<fieldset>
						<legend class="small muted">On this device it may:</legend>
						<label><input type="checkbox" checked={peer.allowRead} onchange={(e) => setAccess(peer, e.currentTarget.checked, e.currentTarget.checked && peer.allowWrite)} /> See my shared folders</label>
						<label><input type="checkbox" checked={peer.allowWrite} onchange={(e) => setAccess(peer, peer.allowRead || e.currentTarget.checked, e.currentTarget.checked)} /> Edit my shared folders</label>
					</fieldset>
				</article>
			{:else}
				<p class="muted small">No devices yet.</p>
			{/each}
		</section>

		<section>
			<h3>Shared folders</h3>
			{#each status.shares as share (share.name)}
				<div class="share">
					<span class="text">
						<span class="name">{share.name}</span>
						<span class="muted small">{share.path}</span>
					</span>
					<button type="button" class="icon" aria-label="Stop sharing {share.name}" title="Stop sharing" onclick={() => unshare(share.name)}><Trash2 size={13} /></button>
				</div>
			{:else}
				<p class="muted small">Nothing is shared: paired devices see no files here.</p>
			{/each}
			<Button size="sm" onclick={addShare}><FolderPlus size={13} aria-hidden="true" /> Share a Folder</Button>
		</section>
	{/if}
</div>

<style>
	.devices {
		height: 100%;
		overflow-y: auto;
		padding: var(--cc-space-3);
		font-size: var(--cc-font-size-md);
	}
	section + section {
		margin-top: var(--cc-space-4, 16px);
	}
	h2 {
		margin: 0 0 var(--cc-space-2);
		font-size: var(--cc-font-size-lg, 15px);
	}
	h3 {
		margin: 0 0 var(--cc-space-2);
		font-size: var(--cc-font-size-sm);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--cc-fg-muted);
	}
	p {
		margin: 0 0 var(--cc-space-2);
	}
	ul {
		margin: 0 0 var(--cc-space-3);
		padding-left: 18px;
		color: var(--cc-fg-muted);
	}
	.intro {
		display: flex;
		gap: var(--cc-space-2);
	}
	.intro > :global(svg) {
		flex: none;
		color: var(--cc-accent);
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.small {
		font-size: var(--cc-font-size-sm);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 600;
	}
	.me {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--cc-space-1);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-2);
		margin: var(--cc-space-2) 0;
	}
	.icon {
		display: inline-flex;
		padding: 4px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg-muted);
		cursor: pointer;
	}
	.icon:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.invite {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-2);
	}
	.qr {
		align-self: center;
		width: min(240px, 100%);
		padding: 8px;
		border-radius: var(--cc-radius-md);
		background: #fff;
		line-height: 0;
	}
	.qr :global(svg) {
		width: 100%;
		height: auto;
	}
	textarea {
		width: 100%;
		box-sizing: border-box;
		padding: 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font-family: var(--cc-font-mono, monospace);
		font-size: var(--cc-font-size-sm);
		resize: vertical;
	}
	.pairing strong {
		font-size: 1.2em;
		letter-spacing: 0.08em;
	}
	.peer {
		padding: var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
	}
	.peer + .peer {
		margin-top: var(--cc-space-2);
	}
	.peer :global(svg) {
		flex: none;
		color: var(--cc-fg-muted);
	}
	.dot {
		flex: none;
		width: 8px;
		height: 8px;
		margin-left: auto;
		border-radius: 50%;
		background: var(--cc-fg-muted);
		opacity: 0.5;
	}
	.dot.on {
		background: #2ea043;
		opacity: 1;
	}
	fieldset {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
		padding: 0;
		border: none;
	}
	legend {
		margin-bottom: 4px;
		padding: 0;
	}
	label {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.share {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		margin-bottom: var(--cc-space-2);
	}
	.text {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
	}
	.text .small {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@media (pointer: coarse) {
		label {
			min-height: 36px;
		}
	}
</style>
