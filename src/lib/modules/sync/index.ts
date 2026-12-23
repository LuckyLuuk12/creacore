import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
import Send from '@lucide/svelte/icons/send';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { deviceRoot } from '#lib/app/remote-fs.ts';
import { basename, dirname } from '#lib/core/paths/paths.ts';
import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
import { explorerState } from '#lib/modules/explorer/state.svelte.ts';
import { formatSize } from '#lib/modules/files/folder-path.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { DESKTOP_PLATFORMS, net, type PairingProgress, type Prompt } from './api';
import { shareCopies, takeText } from './clipboard';
import { backUpPhotos, sendFiles } from './send';
import { sync } from './state.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'sync.photoBackup': string;
	}
}

/** Photos are looked for again at most this often while connected. */
const BACKUP_EVERY = 30 * 60_000;

export const DEVICES_PANEL = 'sync.devices';

/**
 * What a newly paired device may do here, by default: a phone lets the
 * computer it pairs with read and edit its shared folders; a computer lets
 * nothing in until the user says so.
 */
export function defaultAccess(otherPlatform: string | undefined): { read: boolean; write: boolean } {
	const full = isMobile && (!otherPlatform || DESKTOP_PLATFORMS.has(otherPlatform));
	return { read: full, write: full };
}

/** Asks this device's user about a pairing or access request from another device. */
async function answerPrompt(app: Application, prompt: Prompt): Promise<void> {
	const name = prompt.peerName ?? 'Another device';
	if (prompt.kind === 'pair') {
		const access = defaultAccess(prompt.platform);
		const choice = await app.dialogs.confirm({
			title: `Pair with "${name}"?`,
			message:
				`Only continue if you are pairing it right now, and it shows the same code: ${prompt.code}.\n\n` +
				`A paired device can only use the folders you share, with the access you choose. You can change or remove it any time in Devices.`,
			buttons: [
				access.write
					? { id: 'full', label: 'Pair, it can read and edit my shared folders', kind: 'primary' }
					: { id: 'none', label: 'Pair, no access to my files yet', kind: 'primary' },
				access.write ? { id: 'none', label: 'Pair, no access to my files' } : { id: 'full', label: 'Pair, it can read and edit my shared folders' },
				{ id: 'decline', label: 'Decline', kind: 'danger' }
			],
			cancelId: 'decline'
		});
		const full = choice === 'full';
		await net.answer(prompt.id, { accept: choice !== 'decline', allowRead: full, allowWrite: full });
		return;
	}
	if (prompt.kind === 'access') {
		const choice = await app.dialogs.confirm({
			title: prompt.write ? `"${name}" asks to edit your shared folders` : `"${name}" asks to see your shared folders`,
			message: prompt.write
				? 'It could then change, rename and delete files in every folder you share.'
				: 'It could then list and open files in every folder you share.',
			buttons: [
				{ id: 'allow', label: 'Allow', kind: 'primary' },
				{ id: 'deny', label: 'Deny' }
			],
			cancelId: 'deny'
		});
		const allow = choice === 'allow';
		await net.answer(prompt.id, { accept: allow, allowRead: allow, allowWrite: allow && !!prompt.write });
		return;
	}
	if (prompt.kind === 'send' || prompt.kind === 'backup') {
		const count = prompt.count ?? 0;
		const names = prompt.names ?? [];
		const more = count - names.length;
		const choice = await app.dialogs.confirm({
			title: prompt.kind === 'send' ? `"${name}" wants to send ${count === 1 ? 'a file' : `${count} files`}` : `"${name}" wants to back up its photos here`,
			message:
				prompt.kind === 'send'
					? `${names.join('\n')}${more > 0 ? `\nand ${more} more` : ''}\n\n${formatSize(prompt.size ?? 0)}. It goes to ${sync.status?.receiveFolder ?? 'the Downloads folder'}, and nothing there is replaced.`
					: `Its photos and videos are copied to "CreaCore Backup" in your Pictures folder, now and later without asking again. You can turn this off in Devices.`,
			buttons: [
				{ id: 'accept', label: prompt.kind === 'send' ? 'Accept' : 'Allow', kind: 'primary' },
				{ id: 'decline', label: 'Decline' }
			],
			cancelId: 'decline'
		});
		await net.answer(prompt.id, { accept: choice === 'accept', allowRead: false, allowWrite: false });
	}
}

interface Received {
	peerName: string;
	backup: boolean;
	paths: string[];
}

function showReceived(app: Application, { peerName, backup, paths }: Received): void {
	app.project.notifyChanged([...new Set(paths.map(dirname))]);
	const single = paths.length === 1 ? paths[0] : undefined;
	app.notifications.notify({
		severity: 'success',
		title: backup ? `${paths.length} new ${paths.length === 1 ? 'photo' : 'photos'} from "${peerName}"` : `${single ? `"${basename(single)}"` : `${paths.length} files`} received from "${peerName}"`,
		timeout: 12_000,
		actions: [
			...(single && !backup ? [{ label: 'Open', run: () => void app.run('file.openPath', single) }] : []),
			{ label: 'Show Folder', run: () => void app.run('files.openFolder', dirname(paths[0]!), true) }
		]
	});
}

/**
 * Device sync: pair CreaCore on a phone and a computer (QR code or a copied
 * code), then browse and edit each other's shared folders, with access
 * chosen per device. On by default on phones only (computers turn it on
 * in Plugins); the network itself is off until turned on in Devices. The
 * web version can pair with them too (./web/client.ts), but shares nothing.
 */
export const syncModule: ModuleDefinition = {
	id: 'sync',
	name: 'Device Sync',
	category: 'Tools',
	description: 'Pair with CreaCore on your phone or another computer: edit each other\'s shared folders, send files, share the clipboard and back up photos. Encrypted, off until you turn it on.',
	// Phones have it from the start (most people pair their phone); computers after
	// turning it on in Plugins. Either way the network stays off until turned on.
	enabledByDefault: isMobile,
	activation: 'startup',

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.panels.register({
				id: DEVICES_PANEL,
				title: 'Devices',
				icon: MonitorSmartphone,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./DevicesPanel.svelte')
			})
		);
		subs.add(
			app.commands.register({
				id: 'sync.show',
				title: 'Devices',
				category: 'Sync',
				icon: MonitorSmartphone,
				owner: id,
				handler: () => app.workbench.togglePanel(DEVICES_PANEL)
			})
		);
		subs.add(
			app.commands.register({
				id: 'sync.disconnectAll',
				title: 'Disconnect All Devices and Turn Off Sync',
				category: 'Sync',
				owner: id,
				when: 'syncEnabled',
				handler: async () => {
					await net.setEnabled(false);
					app.notifications.info('Sync is off', 'All devices are disconnected and nothing is listening.');
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'sync.browse',
				title: 'Browse Device',
				category: 'Sync',
				hideFromPalette: true,
				owner: id,
				handler: (deviceId?: unknown) => {
					if (typeof deviceId === 'string') void app.run('files.openFolder', deviceRoot(deviceId), true);
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'sync.send',
				title: 'Send to Device…',
				category: 'Sync',
				icon: Send,
				owner: id,
				handler: async (target?: unknown, selected?: unknown) => {
					let paths = Array.isArray(selected) && selected.length ? (selected as string[]) : typeof target === 'string' ? [target] : [];
					if (!paths.length) {
						// From the palette: the file in front, else what is selected in the explorer.
						const document = app.editorArea.activeDocument;
						if (document?.resource && document.dirty) return void app.notifications.info('Save the file first', 'The version on disk is what gets sent.');
						paths = document?.resource ? [document.resource] : (explorerState.model?.selectedPaths() ?? []);
					}
					await sendFiles(app, paths, () => void app.workbench.showPanel(DEVICES_PANEL));
				}
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'explorer/context', command: 'sync.send', title: 'Send to Device…', group: '5_tools', order: 4, when: 'syncEnabled && explorerItem && !explorerInArchive' }
			])
		);
		subs.add(
			app.settings.register([
				{ key: 'sync.photoBackup', title: 'Photo Backup Device', description: 'The device new photos are copied to. Chosen in Devices.', category: 'Sync', type: 'string', default: '', hidden: true }
			])
		);
		subs.add(
			app.toolbar.register({
				id: 'sync.toggle',
				label: 'Devices',
				zone: ToolbarZones.start,
				order: 17,
				icon: MonitorSmartphone,
				command: 'sync.show',
				toggled: `panelShown.${DEVICES_PANEL}`,
				simple: true,
				owner: id
			})
		);
		subs.add(
			app.statusBar.register({
				id: 'sync.status',
				name: 'Device Sync',
				alignment: 'right',
				priority: 12,
				icon: MonitorSmartphone,
				text: () => {
					const n = sync.connected;
					return n ? `${n} ${n === 1 ? 'device' : 'devices'}` : 'Sync on';
				},
				tooltip: () => 'Device sync is on: click to see devices or turn it off',
				command: 'sync.show',
				when: 'syncEnabled'
			})
		);

		let pairingToast: ReturnType<Application['notifications']['info']> | undefined;
		let disposed = false;
		const unlisten: (() => void)[] = [];
		void (async () => {
			const listeners = await Promise.all([
				net.listen('changed', () => void sync.refresh()),
				net.listen<Prompt>('prompt', (prompt) => {
					if (!prompt.done) void answerPrompt(app, prompt);
				}),
				net.listen<PairingProgress>('pairing', (progress) => {
					sync.pairing = progress.done ? undefined : progress;
					pairingToast?.close();
					pairingToast = progress.done
						? undefined
						: app.notifications.info(`Confirm on "${progress.peerName}"`, `Check that it shows the code ${progress.code} and approve there.`);
				}),
				net.listen<Received>('received', (received) => showReceived(app, received)),
				net.listen<{ peerName: string; text: string }>('clipboard', (c) => void takeText(app, c.peerName, c.text))
			]);
			// Turned off while it was starting: the network stays off.
			if (disposed) return listeners.forEach((u) => u());
			unlisten.push(...listeners);
			await sync.refresh();
			if (disposed) return;
			// The network runs only while this module is loaded (and sync is turned on).
			await net.start().catch((e: unknown) => app.notifications.error('Sync could not start', String((e as { message?: string }).message ?? e)));
		})();
		let lastBackup = 0;
		/** New photos go to the chosen device whenever it is connected. */
		const maybeBackUp = async () => {
			const to = isMobile && isTauri() ? app.settings.get('sync.photoBackup') : '';
			const peer = to ? sync.status?.peers.find((p) => p.id === to && p.connected) : undefined;
			if (!peer || Date.now() - lastBackup < BACKUP_EVERY) return;
			lastBackup = Date.now();
			await backUpPhotos(app, peer, true);
		};
		const backupTimer = setInterval(() => void maybeBackUp(), 60_000);
		const stopSharing = isTauri() ? shareCopies() : undefined;
		sync.onStatus = (status) => {
			app.context.set('syncEnabled', status.enabled);
			void maybeBackUp();
		};
		subs.add({
			dispose: () => {
				disposed = true;
				sync.onStatus = undefined;
				clearInterval(backupTimer);
				stopSharing?.();
				unlisten.forEach((u) => u());
				pairingToast?.close();
				void net.stop();
				app.context.set('syncEnabled', false);
			}
		});
	}
};
