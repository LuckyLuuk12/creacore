<script lang="ts">
	import Copy from '@lucide/svelte/icons/copy';
	import Folder from '@lucide/svelte/icons/folder';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import FileUp from '@lucide/svelte/icons/file-up';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import Images from '@lucide/svelte/icons/images';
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
	import { pickOpenPath } from '#lib/app/native.ts';
	import { pickFolder } from '#lib/app/native-project.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { DESKTOP_PLATFORMS, net, type Invite, type PeerStatus } from './api';
	import { defaultAccess } from './index';
	import { backUpPhotos, sendFiles } from './send';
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
	/** The web version: it pairs with the apps and opens their files, but shares nothing and cannot be reached. */
	const web = !isTauri();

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
			message: web
				? 'This browser will connect directly to CreaCore on your computer or phone, once you pair them, to open the folders they share with it. ' +
					'Nothing goes through a server, and everything is encrypted. Other devices cannot reach this browser, and it shares no files.'
				: 'CreaCore will accept connections from your local network, but only from devices you pair, each one approved by you here. ' +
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
		const choice = await app.dialogs.confirm(
			web
				? {
						title: `Pair with "${from.deviceName}"?`,
						message: 'You can then open the folders it shares with this browser. It gets no access to anything here.',
						buttons: [
							{ id: 'none', label: 'Pair', kind: 'primary' },
							{ id: 'cancel', label: 'Cancel' }
						],
						cancelId: 'cancel'
					}
				: {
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
					}
		);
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

	async function send(peer: PeerStatus) {
		const path = await pickOpenPath({ title: `Send to ${peer.name}` });
		if (path) await sendFiles(app, [path], () => undefined, peer);
	}

	async function setOptions(peer: PeerStatus, clipboard: boolean, allowBackup: boolean) {
		await net.setPeerOptions(peer.id, clipboard, allowBackup).catch(fail('Could not change this'));
	}

	const autoBackup = $derived(app.settings.get('sync.photoBackup'));

	async function setAutoBackup(peer: PeerStatus, on: boolean) {
		// The computer's user agrees once; after that new photos go by themselves.
		if (on && peer.connected && !(await backUpPhotos(app, peer))) return;
		app.settings.set('sync.photoBackup', on ? peer.id : '');
	}

	async function changeReceiveFolder() {
		const path = isMobile
			? await app.dialogs.prompt({ title: 'Folder for received files', message: 'Full path of the folder.', value: status?.receiveFolder })
			: await pickFolder('Folder for Received Files');
		if (path) await net.setReceiveFolder(path).catch(fail('That folder cannot be used'));
	}

	const isDesktopPeer = (p: PeerStatus) => DESKTOP_PLATFORMS.has(p.platform);

	/** One line on what the device can do here and what it lets this device do. */
	function summary(peer: PeerStatus): string {
		if (web) return !peer.connected ? 'Not connected' : peer.remote.write ? 'Connected · you can edit its files' : peer.remote.read ? 'Connected · you can see its files' : 'Connected · you have no access to its files';
		const here = peer.allowWrite ? 'can edit your shared folders' : peer.allowRead ? 'can see your shared folders' : 'has no access to your files';
		if (!peer.connected) return `Not connected · ${here}`;
		const there = peer.remote.write ? 'you can edit its files' : peer.remote.read ? 'you can see its files' : 'you have no access to its files';
		return `Connected · ${here}; ${there}`;
	}
</script>

<div class="devices">
	{#if web && status && !status.web}
		<p class="muted">This browser cannot make direct connections (WebRTC), which device sync needs. Try Chrome, Edge or Firefox.</p>
	{:else if !status}
		<p class="muted">Loading…</p>
	{:else if !status.enabled}
		<section class="card intro">
			<ShieldAlert size={28} aria-hidden="true" />
			<h2>Device sync is off</h2>
			{#if web}
				<p>Pair this browser with CreaCore on your computer or phone to browse and edit the folders they share.</p>
				<ul>
					<li>It connects directly, on the same network: nothing goes through a server.</li>
					<li>Each device decides which of its folders this browser may see or edit.</li>
					<li>Connections are encrypted. Other devices cannot reach this browser.</li>
				</ul>
			{:else}
			<p>Pair CreaCore on your phone and computer to browse and edit each other's shared folders.</p>
			<ul>
				<li>Only devices you pair and approve can connect.</li>
				<li>They only see the folders you share, with the access you choose.</li>
				<li>Connections are encrypted. Turn sync off any time to disconnect everything.</li>
			</ul>
			{/if}
			<Button variant="primary" onclick={turnOn}><Power size={14} aria-hidden="true" /> Turn On Sync</Button>
		</section>
	{:else}
		<!-- This device, and the one-tap way to turn everything off. -->
		<section class="card me">
			<div class="me-row">
				<span class="dot on" aria-hidden="true"></span>
				<div class="grow">
					<div class="title-row">
						<span class="name">{status.deviceName}</span>
						<button type="button" class="icon" aria-label="Rename this device" title="Rename this device" onclick={rename}><Pencil size={13} /></button>
					</div>
					<p class="muted small">
						{#if web}
							Sync is on · this browser can open your devices' shared folders
						{:else}
							{status.listening ? `Sync is on · ${addresses.join(', ') || 'no network'}, port ${status.port}` : 'Sync is on · not listening'}
						{/if}
					</p>
				</div>
				<button type="button" class="switch" role="switch" aria-checked="true" aria-label="Sync (turn off to disconnect all devices)" title="Turn off: disconnect all devices" onclick={turnOff}>
					<span></span>
				</button>
			</div>
		</section>

		<section>
			<h3>Add a device</h3>
			<div class="card">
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
						<p class="small center">
							On the other device (or CreaCore on the web) open Devices and choose <strong>Scan Code</strong>, or copy this code to it and choose
							<strong>Enter Code</strong>.
						</p>
						<p class="small center muted">Works once, for {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} more.</p>
						<div class="actions center">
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
					<div class="tiles">
						{#if canScan}
							<button type="button" class="tile" class:primary={isMobile} onclick={() => (adding = 'scan')}>
								<ScanLine size={22} aria-hidden="true" /><span>Scan code</span>
							</button>
						{/if}
						{#if !web}
							<button type="button" class="tile" class:primary={!isMobile} onclick={showInvite}>
								<QrCode size={22} aria-hidden="true" /><span>Show code</span>
							</button>
						{/if}
						<button type="button" class="tile" onclick={() => (adding = 'enter')}>
							<Keyboard size={22} aria-hidden="true" /><span>Enter code</span>
						</button>
					</div>
					<p class="muted small hint">
						{web
							? 'In CreaCore on your computer or phone, open Devices and choose Show code; then scan or enter it here. Both must be on the same network.'
							: 'One device shows a code, the other scans or enters it. Both must be on the same network with sync on.'}
					</p>
				{/if}
			</div>
		</section>

		<section>
			<h3>Paired devices</h3>
			{#each status.peers as peer (peer.id)}
				{@const Icon = isDesktopPeer(peer) ? Laptop : Smartphone}
				<article class="card peer">
					<div class="peer-head">
						<span class="avatar"><Icon size={18} aria-hidden="true" /></span>
						<div class="grow">
							<div class="title-row">
								<span class="name">{peer.name}</span>
								<span class="dot" class:on={peer.connected} aria-hidden="true"></span>
							</div>
							<p class="muted small">{summary(peer)}</p>
						</div>
					</div>

					{#if peer.connected}
						<div class="actions">
							{#if peer.remote.read}
								<Button size="sm" variant="primary" onclick={() => app.run('sync.browse', peer.id)}><FolderOpen size={13} aria-hidden="true" /> Browse Files</Button>
							{:else}
								<Button size="sm" onclick={() => ask(peer, false)}>Ask to See Files</Button>
							{/if}
							{#if peer.remote.read && !peer.remote.write}
								<Button size="sm" onclick={() => ask(peer, true)}>Ask to Edit</Button>
							{/if}
							<Button size="sm" onclick={() => send(peer)}><FileUp size={13} aria-hidden="true" /> Send File</Button>
							{#if isMobile && !web && isDesktopPeer(peer)}
								<Button size="sm" onclick={() => backUpPhotos(app, peer)}><Images size={13} aria-hidden="true" /> Back Up Photos</Button>
							{/if}
						</div>
					{/if}

					{#if !web}
					<fieldset class="access">
						<legend>On this device, {peer.name} may</legend>
						<label class="toggle-row">
							<span>See my shared folders</span>
							<input type="checkbox" role="switch" checked={peer.allowRead} onchange={(e) => setAccess(peer, e.currentTarget.checked, e.currentTarget.checked && peer.allowWrite)} />
						</label>
						<label class="toggle-row">
							<span>Edit my shared folders</span>
							<input type="checkbox" role="switch" checked={peer.allowWrite} onchange={(e) => setAccess(peer, peer.allowRead || e.currentTarget.checked, e.currentTarget.checked)} />
						</label>
						{#if !isDesktopPeer(peer)}
							<label class="toggle-row">
								<span>Back up its photos here</span>
								<input type="checkbox" role="switch" checked={peer.allowBackup} onchange={(e) => setOptions(peer, !!peer.clipboard, e.currentTarget.checked)} />
							</label>
						{/if}
					</fieldset>
					<fieldset class="access">
						<legend>With {peer.name}</legend>
						<label class="toggle-row" title="Text you copy in CreaCore on one device can be pasted on the other. Turn it on there too.">
							<span>Share the clipboard <span class="muted small">(turn it on there too)</span></span>
							<input type="checkbox" role="switch" checked={peer.clipboard} onchange={(e) => setOptions(peer, e.currentTarget.checked, !!peer.allowBackup)} />
						</label>
						{#if isMobile && isDesktopPeer(peer)}
							<label class="toggle-row">
								<span>Back up new photos to it by itself</span>
								<input type="checkbox" role="switch" checked={autoBackup === peer.id} onchange={(e) => { const box = e.currentTarget; void setAutoBackup(peer, box.checked).then(() => (box.checked = app.settings.get('sync.photoBackup') === peer.id)); }} />
							</label>
						{/if}
					</fieldset>
					{/if}

					<div class="footer">
						{#if peer.connected}
							<button type="button" class="link" onclick={() => net.disconnect(peer.id)}>Disconnect</button>
						{:else}
							<button type="button" class="link" onclick={() => net.connect(peer.id).catch(fail(`Could not reach "${peer.name}"`))}>Connect</button>
						{/if}
						<button type="button" class="link danger" onclick={() => forget(peer)}><Trash2 size={13} aria-hidden="true" /> Forget</button>
					</div>
				</article>
			{:else}
				<p class="muted small empty">No devices yet. Add one above.</p>
			{/each}
		</section>

		{#if !web}
		<section>
			<h3>Shared folders</h3>
			<div class="card list">
				{#each status.shares as share (share.name)}
					<div class="share">
						<Folder size={16} aria-hidden="true" />
						<span class="grow text">
							<span class="name">{share.name}</span>
							<span class="muted small path">{share.path}</span>
						</span>
						<button type="button" class="icon" aria-label="Stop sharing {share.name}" title="Stop sharing" onclick={() => unshare(share.name)}><Trash2 size={14} /></button>
					</div>
				{:else}
					<p class="muted small">Nothing is shared: paired devices see no files on this device.</p>
				{/each}
				<div class="actions">
					<Button size="sm" onclick={addShare}><FolderPlus size={13} aria-hidden="true" /> Share a Folder</Button>
				</div>
			</div>
		</section>

		<section>
			<h3>Received files</h3>
			<div class="card list">
				<div class="share">
					<Folder size={16} aria-hidden="true" />
					<span class="grow text"><span class="path" title={status.receiveFolder}>{status.receiveFolder}</span></span>
					<Button size="sm" onclick={changeReceiveFolder}>Change…</Button>
				</div>
				<p class="muted small">You are asked before anything is received.</p>
			</div>
		</section>
		{/if}
	{/if}
</div>

<style>
	.devices {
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
	h2 {
		margin: 0;
		font-size: var(--cc-font-size-lg, 15px);
	}
	h3 {
		margin: 0 0 0 2px;
		font-size: var(--cc-font-size-sm);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--cc-fg-muted);
	}
	p {
		margin: 0;
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-3);
		padding: var(--cc-space-3);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
	}
	.muted {
		color: var(--cc-fg-muted);
	}
	.small {
		font-size: var(--cc-font-size-sm);
	}
	.center {
		text-align: center;
		justify-content: center;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 600;
	}
	.title-row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		min-width: 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--cc-space-2);
	}

	/* Off */
	.intro {
		align-items: flex-start;
	}
	.intro > :global(svg) {
		color: var(--cc-accent);
	}
	.intro ul {
		margin: 0;
		padding-left: 18px;
		color: var(--cc-fg-muted);
		line-height: 1.5;
	}

	/* This device */
	.me-row {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
	}
	.dot {
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--cc-fg-muted);
		opacity: 0.5;
	}
	.dot.on {
		background: #2ea043;
		opacity: 1;
	}
	.switch {
		position: relative;
		flex: none;
		width: 44px;
		height: 24px;
		padding: 0;
		border: none;
		border-radius: 12px;
		background: var(--cc-accent);
		cursor: pointer;
	}
	.switch span {
		position: absolute;
		top: 3px;
		right: 3px;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #fff;
	}

	/* Adding */
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
		gap: var(--cc-space-2);
	}
	.tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 72px;
		padding: var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-panel);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
		cursor: pointer;
	}
	.tile:hover {
		background: var(--cc-bg-hover);
	}
	.tile.primary {
		border-color: var(--cc-accent);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent, #fff);
	}
	.hint {
		line-height: 1.4;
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

	/* Devices */
	.peer-head {
		display: flex;
		align-items: flex-start;
		gap: var(--cc-space-3);
	}
	.peer-head p {
		margin-top: 2px;
		line-height: 1.4;
	}
	.avatar {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		background: var(--cc-bg-active);
		color: var(--cc-fg);
	}
	.access {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		border: none;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.access legend {
		float: left;
		width: 100%;
		padding: var(--cc-space-2) 0 var(--cc-space-1);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
	.toggle-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--cc-space-3);
		min-height: 32px;
		cursor: pointer;
	}
	.toggle-row input {
		width: 18px;
		height: 18px;
		accent-color: var(--cc-accent);
	}
	.footer {
		display: flex;
		gap: var(--cc-space-3);
		padding-top: var(--cc-space-2);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 0;
		border: none;
		background: none;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
		cursor: pointer;
	}
	.link:hover {
		color: var(--cc-fg);
	}
	.link.danger:hover {
		color: var(--cc-error, #e5484d);
	}
	.empty {
		padding: 0 2px;
	}

	/* Shared folders */
	.list {
		gap: var(--cc-space-2);
	}
	.share {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3);
	}
	.share > :global(svg) {
		flex: none;
		color: var(--cc-accent);
	}
	.text {
		display: flex;
		flex-direction: column;
	}
	.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.icon {
		display: inline-flex;
		flex: none;
		padding: 6px;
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
	/* Fingers: on touch screens and phones. */
	@media (pointer: coarse) {
		.toggle-row {
			min-height: 44px;
		}
		.link {
			min-height: 36px;
		}
		.toggle-row input {
			width: 22px;
			height: 22px;
		}
	}
	:global(.cc-touch) .toggle-row {
		min-height: 44px;
	}
	:global(.cc-touch) .link {
		min-height: 36px;
	}
	:global(.cc-touch) .toggle-row input {
		width: 22px;
		height: 22px;
	}
</style>
