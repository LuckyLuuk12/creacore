/**
 * The native sync service (src-tauri/src/net, docs/decisions/0043). Only this
 * app's windows call these; other devices reach the service's own small set
 * of file requests, checked against the access given to them.
 */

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
	/** What it lets this device do (while connected). */
	remote: RemoteAccess;
}

export interface NetStatus {
	enabled: boolean;
	listening: boolean;
	deviceId: string;
	deviceName: string;
	platform: string;
	port?: number;
	addresses: string[];
	shares: Share[];
	peers: PeerStatus[];
	inviteExpiresAt?: number;
}

export interface Invite {
	code: string;
	expiresAt: number;
	qrSvg: string;
}

/** A question from the native side: another device wants to pair or more access. */
export interface Prompt {
	id: number;
	done?: boolean;
	kind?: 'pair' | 'access';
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
	const { invoke } = await import('@tauri-apps/api/core');
	return invoke<T>(command, args);
}

export const net = {
	status: () => invoke<NetStatus>('net_status'),
	start: () => invoke<void>('net_start'),
	stop: () => invoke<void>('net_stop'),
	setEnabled: (enabled: boolean) => invoke<void>('net_set_enabled', { enabled }),
	setDeviceName: (name: string) => invoke<void>('net_set_device_name', { name }),
	addShare: (name: string, path: string) => invoke<void>('net_add_share', { name, path }),
	removeShare: (name: string) => invoke<void>('net_remove_share', { name }),
	createInvite: () => invoke<Invite>('net_create_invite'),
	cancelInvite: () => invoke<void>('net_cancel_invite'),
	inspectInvite: (code: string) => invoke<{ deviceId: string; deviceName: string }>('net_inspect_invite', { code }),
	pair: (code: string, allowRead: boolean, allowWrite: boolean) => invoke<string>('net_pair', { code, allowRead, allowWrite }),
	answer: (prompt: number, answer: { accept: boolean; allowRead: boolean; allowWrite: boolean }) => invoke<void>('net_answer', { prompt, answer }),
	setPeerAccess: (id: string, allowRead: boolean, allowWrite: boolean) => invoke<void>('net_set_peer_access', { id, allowRead, allowWrite }),
	forget: (id: string) => invoke<void>('net_forget_peer', { id }),
	connect: (id: string) => invoke<void>('net_connect', { id }),
	disconnect: (id: string) => invoke<void>('net_disconnect', { id }),
	requestAccess: (id: string, write: boolean) => invoke<{ granted: boolean }>('net_remote', { id, method: 'access.request', params: { write } })
};

export const DESKTOP_PLATFORMS = new Set(['windows', 'macos', 'linux']);
