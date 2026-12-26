/**
 * The native sync service (src-tauri/src/net, docs/decisions/0043). Only this
 * app's windows call these; other devices reach the service's own small set
 * of file requests, checked against the access given to them. In the web
 * version the same calls go to the browser's own client (./web/client.ts).
 */
import { isTauri } from '#lib/core/platform/platform.ts';

export interface Share {
	name: string;
	path: string;
}

export interface RemoteAccess {
	read: boolean;
	write: boolean;
	shares: string[];
}

export interface PeerStatus {
	id: string;
	name: string;
	platform: string;
	connected: boolean;
	/** What it may do on this device. */
	allowRead: boolean;
	allowWrite: boolean;
	/** Text copied in CreaCore on either device goes to the other (when both turn it on). */
	clipboard?: boolean;
	/** It may back up its photos here without asking. */
	allowBackup?: boolean;
	/** What it lets this device do (while connected). */
	remote: RemoteAccess;
}

export interface NetStatus {
	enabled: boolean;
	listening: boolean;
	/** Whether the web version can reach this device (the app), or can make direct connections (a browser). */
	web?: boolean;
	deviceId: string;
	deviceName: string;
	platform: string;
	port?: number;
	addresses: string[];
	shares: Share[];
	peers: PeerStatus[];
	inviteExpiresAt?: number;
	/** Where files other devices send go (the app only). */
	receiveFolder?: string;
}

export interface SendResult {
	accepted: boolean;
	sent: number;
	/** Backups only: files it had already. */
	already: number;
	failed: string[];
	cancelled: boolean;
}

export interface Invite {
	code: string;
	expiresAt: number;
	qrSvg: string;
}

/** A question from the native side: another device wants to pair, more access, or to send files. */
export interface Prompt {
	id: number;
	done?: boolean;
	kind?: 'pair' | 'access' | 'send' | 'backup';
	/** Files offered: how many, their size together, and the first names. */
	count?: number;
	size?: number;
	names?: string[];
	peerId?: string;
	peerName?: string;
	platform?: string;
	/** Six digits both devices show while pairing. */
	code?: string;
	write?: boolean;
}

export interface PairingProgress {
	done?: boolean;
	peerName?: string;
	code?: string;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args);
}

/** In the web version: the browser's own sync client (./web/client.ts), which can only reach other devices. */
async function viaWeb<T>(f: (net: import('./web/client').WebNet) => T | Promise<T>): Promise<T> {
	const { webNet } = await import('./web/client');
	return f(webNet());
}

const notOnWeb = (): Promise<never> => Promise.reject(new Error('The web version cannot share folders or be paired with: pair it from your computer or phone instead.'));

export const net = {
	status: () => (isTauri() ? invoke<NetStatus>('net_status') : viaWeb((n) => n.status())),
	start: () => (isTauri() ? invoke<void>('net_start') : viaWeb((n) => n.start())),
	stop: () => (isTauri() ? invoke<void>('net_stop') : viaWeb((n) => n.stop())),
	setEnabled: (enabled: boolean) => (isTauri() ? invoke<void>('net_set_enabled', { enabled }) : viaWeb((n) => n.setEnabled(enabled))),
	setDeviceName: (name: string) => (isTauri() ? invoke<void>('net_set_device_name', { name }) : viaWeb((n) => n.setDeviceName(name))),
	addShare: (name: string, path: string) => (isTauri() ? invoke<void>('net_add_share', { name, path }) : notOnWeb()),
	removeShare: (name: string) => (isTauri() ? invoke<void>('net_remove_share', { name }) : notOnWeb()),
	createInvite: () => (isTauri() ? invoke<Invite>('net_create_invite') : notOnWeb()),
	cancelInvite: () => (isTauri() ? invoke<void>('net_cancel_invite') : Promise.resolve()),
	inspectInvite: (code: string) =>
		isTauri() ? invoke<{ deviceId: string; deviceName: string }>('net_inspect_invite', { code }) : viaWeb((n) => n.inspect(code)),
	pair: (code: string, allowRead: boolean, allowWrite: boolean) =>
		isTauri() ? invoke<string>('net_pair', { code, allowRead, allowWrite }) : viaWeb((n) => n.pair(code)),
	answer: (prompt: number, answer: { accept: boolean; allowRead: boolean; allowWrite: boolean }) =>
		isTauri() ? invoke<void>('net_answer', { prompt, answer }) : Promise.resolve(),
	setPeerAccess: (id: string, allowRead: boolean, allowWrite: boolean) =>
		isTauri() ? invoke<void>('net_set_peer_access', { id, allowRead, allowWrite }) : notOnWeb(),
	forget: (id: string) => (isTauri() ? invoke<void>('net_forget_peer', { id }) : viaWeb((n) => n.forget(id))),
	connect: (id: string) => (isTauri() ? invoke<void>('net_connect', { id }) : viaWeb((n) => n.connect(id))),
	disconnect: (id: string) => (isTauri() ? invoke<void>('net_disconnect', { id }) : viaWeb((n) => n.disconnect(id))),
	requestAccess: (id: string, write: boolean) => remoteCall<{ granted: boolean }>(id, 'access.request', { write }),
	setPeerOptions: (id: string, clipboard: boolean, allowBackup: boolean) =>
		isTauri() ? invoke<void>('net_set_peer_options', { id, clipboard, allowBackup }) : notOnWeb(),
	/** Null for the Downloads folder. */
	setReceiveFolder: (path: string | null) => (isTauri() ? invoke<void>('net_set_receive_folder', { path }) : notOnWeb()),
	sendFiles: (id: string, paths: string[], backup: boolean, transfer: number) => invoke<SendResult>('net_send_files', { id, paths, backup, transfer }),
	cancelSend: (transfer: number) => invoke<void>('net_cancel_send', { transfer }),
	sendClipboard: (text: string) => (isTauri() ? invoke<void>('net_send_clipboard', { text }) : Promise.resolve()),
	setClipboardText: (text: string) => invoke<void>('clipboard_set_text', { text }),
	/** Events from the sync service: `changed`, `prompt`, `pairing`, `transfer`, `received` and `clipboard`. */
	listen: async <T>(event: 'changed' | 'prompt' | 'pairing' | 'transfer' | 'received' | 'clipboard', handler: (payload: T) => void): Promise<() => void> => {
		if (!isTauri()) return viaWeb((n) => n.listen((name, payload) => (name === event ? handler(payload as T) : undefined)));
		const { listen } = await import('@tauri-apps/api/event');
		return listen<T>(`net://${event}`, (e) => handler(e.payload));
	}
};

/** A request to a paired device (file requests and `access.request`). */
export function remoteCall<T>(id: string, method: string, params: Record<string, unknown>): Promise<T> {
	return isTauri() ? invoke<T>('net_remote', { id, method, params }) : viaWeb((n) => n.call<T>(id, method, params));
}

export const DESKTOP_PLATFORMS = new Set(['windows', 'macos', 'linux']);
