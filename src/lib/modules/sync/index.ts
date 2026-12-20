import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { deviceRoot } from '#lib/app/remote-fs.ts';
import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { DESKTOP_PLATFORMS, net, type PairingProgress, type Prompt } from './api';
import { sync } from './state.svelte';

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
	}
}

/**
 * Device sync: pair CreaCore on a phone and a computer (QR code or a copied
 * code), then browse and edit each other's shared folders, with access
 * chosen per device. On by default on phones only (computers turn it on
 * in Plugins); the network itself is off until turned on in Devices.
 */
export const syncModule: ModuleDefinition = {
	id: 'sync',
	name: 'Device Sync',
	category: 'Tools',
	description: 'Pair with CreaCore on your phone or another computer and edit each other\'s shared folders. Encrypted, off until you turn it on.',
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

		if (!isTauri()) return;
		let pairingToast: ReturnType<Application['notifications']['info']> | undefined;
		let disposed = false;
		const unlisten: (() => void)[] = [];
		void (async () => {
			const { listen } = await import('@tauri-apps/api/event');
			const listeners = await Promise.all([
				listen('net://changed', () => void sync.refresh()),
				listen<Prompt>('net://prompt', (event) => {
					if (!event.payload.done) void answerPrompt(app, event.payload);
				}),
				listen<PairingProgress>('net://pairing', (event) => {
					sync.pairing = event.payload.done ? undefined : event.payload;
					pairingToast?.close();
					pairingToast = event.payload.done
						? undefined
						: app.notifications.info(`Confirm on "${event.payload.peerName}"`, `Check that it shows the code ${event.payload.code} and approve there.`);
				})
			]);
			if (disposed) listeners.forEach((u) => u());
			else unlisten.push(...listeners);
			await sync.refresh();
			// The network runs only while this module is loaded (and sync is turned on).
			await net.start().catch((e: unknown) => app.notifications.error('Sync could not start', String((e as { message?: string }).message ?? e)));
		})();
		sync.onStatus = (status) => app.context.set('syncEnabled', status.enabled);
		subs.add({
			dispose: () => {
				disposed = true;
				sync.onStatus = undefined;
				unlisten.forEach((u) => u());
				pairingToast?.close();
				void net.stop();
				app.context.set('syncEnabled', false);
			}
		});
	}
};
