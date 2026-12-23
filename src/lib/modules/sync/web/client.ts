/**
 * Device sync in the web version (docs/decisions/0044): this browser pairs
 * with CreaCore on a desktop or phone and opens that device's shared
 * folders. It speaks the same protocol as the apps (src-tauri/src/net), over
 * a WebRTC data channel instead of TCP, and needs no server.
 *
 * A browser can only reach other devices: it cannot be reached, so it shares
 * no folders and answers every request from the other side with a refusal.
 * Its key and paired devices are kept in this browser (IndexedDB).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import type { NetStatus, PairingProgress, PeerStatus, RemoteAccess } from '../api';
import { openLink, webRtcAvailable, type Link, type Target } from './link';
import { CipherState, Initiator, Mode, generateKeyPair, publicKeyOf, verificationCode, type KeyPair } from './noise';

const MAGIC = new TextEncoder().encode('CC1');
const MAX_FRAME = 65535;
const CHUNK = MAX_FRAME - 16;
const MAX_MESSAGE = 16 * 1024 * 1024;
const HANDSHAKE_TIMEOUT = 10_000;
const APPROVAL_TIMEOUT = 180_000;
const CALL_TIMEOUT = 120_000;
const IDLE_TIMEOUT = 90_000;
const PING_EVERY = 30_000;
const RECONNECT_EVERY = 20_000;
const INVITE_PREFIX = 'creacore-pair:';
const UNSUPPORTED_CODE = 'That device cannot take connections from the web version yet. Update CreaCore there, turn sync off and on, and make a new code.';

interface StoredPeer {
	id: string;
	name: string;
	platform: string;
	publicKey: string;
	addresses: string[];
	port: number;
	fingerprint: string;
	pairedAt: number;
}

interface Stored {
	enabled: boolean;
	deviceName: string;
	peers: StoredPeer[];
}

interface InviteCode {
	v: number;
	id: string;
	name: string;
	k: string;
	a: string[];
	p: number;
	s: string;
	f?: string;
}

type Wire =
	| { t: 'hello'; name: string; platform: string; port: number | null; addresses: string[] }
	| { t: 'paired'; accepted: boolean }
	| { t: 'access'; read: boolean; write: boolean; shares: string[] }
	| { t: 'req'; id: number; m: string; p: unknown }
	| { t: 'res'; id: number; ok: boolean; v?: unknown; e?: string }
	| { t: 'ping' };

export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function fromHex(text: string, length: number): Uint8Array | undefined {
	if (!new RegExp(`^[0-9a-f]{${length * 2}}$`, 'i').test(text)) return undefined;
	return Uint8Array.from(text.match(/../g)!, (x) => parseInt(x, 16));
}

/** A short, stable name for a public key: the first 8 bytes of its SHA-256 (as the apps do). */
export const deviceId = (publicKey: Uint8Array) => hex(sha256(publicKey).subarray(0, 8));

/** Names come from the other device: plain text of reasonable length only (as the apps clean them). */
export function cleanName(name: unknown): string {
	const hidden = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
	const cleaned = String(name ?? '').replace(hidden, '').slice(0, 64).trim();
	return cleaned || 'Unnamed device';
}

export function cleanPlatform(platform: unknown): string {
	const p = String(platform ?? '');
	return /^[a-z0-9]{1,16}$/i.test(p) ? p : 'unknown';
}

export function parseInvite(code: string): InviteCode {
	const damaged = () => new Error('That is not a CreaCore pairing code.');
	const body = code.trim();
	if (!body.startsWith(INVITE_PREFIX)) throw damaged();
	let parsed: InviteCode;
	try {
		const b64 = body.slice(INVITE_PREFIX.length).trim().replace(/-/g, '+').replace(/_/g, '/');
		const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
		parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
	} catch {
		throw damaged();
	}
	const ok =
		parsed?.v === 1 &&
		typeof parsed.id === 'string' &&
		Array.isArray(parsed.a) &&
		parsed.a.length > 0 &&
		parsed.a.length <= 16 &&
		Number.isInteger(parsed.p) &&
		fromHex(parsed.k, 32) &&
		fromHex(parsed.s, 32);
	if (!ok) throw damaged();
	return parsed;
}

// ---- storage ---------------------------------------------------------------------

const DB = 'creacore-sync';

function db(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB, 1);
		request.onupgradeneeded = () => request.result.createObjectStore('kv');
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function load<T>(key: string): Promise<T | undefined> {
	const d = await db();
	try {
		return await new Promise<T | undefined>((resolve, reject) => {
			const request = d.transaction('kv').objectStore('kv').get(key);
			request.onsuccess = () => resolve(request.result as T | undefined);
			request.onerror = () => reject(request.error);
		});
	} finally {
		d.close();
	}
}

async function store(key: string, value: unknown): Promise<void> {
	const d = await db();
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = d.transaction('kv', 'readwrite');
			tx.objectStore('kv').put(value, key);
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
		});
	} finally {
		d.close();
	}
}

// ---- framing (as src-tauri/src/net/channel.rs) ---------------------------------------

async function writeFrame(link: Link, bytes: Uint8Array): Promise<void> {
	const out = new Uint8Array(2 + bytes.length);
	new DataView(out.buffer).setUint16(0, bytes.length);
	out.set(bytes, 2);
	await link.write(out);
}

async function readFrame(link: Link, timeoutMs?: number): Promise<Uint8Array> {
	const header = await link.read(2, timeoutMs);
	return link.read(new DataView(header.buffer).getUint16(0), timeoutMs);
}

class Secure {
	#sending: Promise<void> = Promise.resolve();

	constructor(
		readonly link: Link,
		readonly out: CipherState,
		readonly incoming: CipherState
	) {}

	/** One message: a frame with its length, then the content in frames. Sends one at a time. */
	send(message: Uint8Array): Promise<void> {
		if (message.length > MAX_MESSAGE) return Promise.reject(new Error('Message too large'));
		const frames: Uint8Array[] = [];
		const length = new Uint8Array(4);
		new DataView(length.buffer).setUint32(0, message.length);
		frames.push(this.out.encrypt(length));
		for (let at = 0; at < message.length; at += CHUNK) frames.push(this.out.encrypt(message.subarray(at, at + CHUNK)));
		const sent = this.#sending.then(async () => {
			for (const frame of frames) await writeFrame(this.link, frame);
		});
		this.#sending = sent.catch(() => undefined);
		return sent;
	}

	async recv(timeoutMs?: number): Promise<Uint8Array> {
		const header = this.incoming.decrypt(await readFrame(this.link, timeoutMs));
		if (header.length !== 4) throw new Error('Malformed message');
		const length = new DataView(header.buffer, header.byteOffset).getUint32(0);
		if (length > MAX_MESSAGE) throw new Error('Message too large');
		const message = new Uint8Array(length);
		let at = 0;
		while (at < length) {
			const part = this.incoming.decrypt(await readFrame(this.link, timeoutMs));
			if (at + part.length > length) throw new Error('Malformed message');
			message.set(part, at);
			at += part.length;
		}
		return message;
	}
}

const encode = (wire: Wire) => new TextEncoder().encode(JSON.stringify(wire));
function decode(bytes: Uint8Array): Wire {
	const wire = JSON.parse(new TextDecoder().decode(bytes)) as Wire;
	if (!wire || typeof wire.t !== 'string') throw new Error('Malformed message from the other device');
	return wire;
}

/** Opens the pipe and runs the handshake; the other device must prove it holds `expected`. */
async function handshake(target: Target, mode: Mode, local: KeyPair, expected: Uint8Array, psk?: Uint8Array): Promise<{ secure: Secure; hash: Uint8Array }> {
	const link = await openLink(target);
	try {
		const noise = new Initiator(mode, local, psk);
		await link.write(new Uint8Array([...MAGIC, mode]));
		await writeFrame(link, noise.first());
		noise.second(await readFrame(link, HANDSHAKE_TIMEOUT));
		const { message, established } = noise.third();
		await writeFrame(link, message);
		// Only that device: someone in between cannot pose as it.
		if (hex(established.remoteStatic) !== hex(expected)) throw new Error('The device that answered is not the one that made the code.');
		return { secure: new Secure(link, established.send, established.receive), hash: established.hash };
	} catch (e) {
		link.close();
		throw e;
	}
}

// ---- sessions --------------------------------------------------------------------------

interface Session {
	secure: Secure;
	remote: RemoteAccess;
	pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
	timers: ReturnType<typeof setInterval>[];
}

type Listener = (event: string, payload: unknown) => void;

export class WebNet {
	#identity: KeyPair | undefined;
	#state: Stored = { enabled: false, deviceName: 'CreaCore on the web', peers: [] };
	#loaded: Promise<void> | undefined;
	#sessions = new Map<string, Session>();
	#dialing = new Set<string>();
	#nextId = 1;
	#reconnect: ReturnType<typeof setInterval> | undefined;
	#listeners = new Set<Listener>();

	listen(listener: Listener): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#emit(event: string, payload: unknown = null): void {
		for (const l of this.#listeners) l(event, payload);
	}

	#changed(): void {
		this.#emit('changed');
	}

	#load(): Promise<void> {
		this.#loaded ??= (async () => {
			const saved = await load<{ secretKey: Uint8Array }>('identity');
			if (saved?.secretKey?.length === 32) {
				this.#identity = { secretKey: saved.secretKey, publicKey: publicKeyOf(saved.secretKey) };
			} else {
				this.#identity = generateKeyPair();
				await store('identity', { secretKey: this.#identity.secretKey });
			}
			const state = await load<Stored>('state');
			if (state) this.#state = { ...this.#state, ...state };
		})();
		this.#loaded.catch(() => (this.#loaded = undefined));
		return this.#loaded;
	}

	async #save(): Promise<void> {
		await store('state', this.#state);
		this.#changed();
	}

	async status(): Promise<NetStatus> {
		await this.#load();
		const peers: PeerStatus[] = this.#state.peers.map((p) => {
			const session = this.#sessions.get(p.id);
			return {
				id: p.id,
				name: p.name,
				platform: p.platform,
				connected: !!session,
				allowRead: false,
				allowWrite: false,
				remote: session?.remote ?? { read: false, write: false, shares: [] }
			};
		});
		return {
			enabled: this.#state.enabled,
			listening: false,
			web: webRtcAvailable(),
			deviceId: deviceId(this.#identity!.publicKey),
			deviceName: this.#state.deviceName,
			platform: 'web',
			addresses: [],
			shares: [],
			peers
		};
	}

	/** Reconnects to paired devices while sync is on. */
	async start(): Promise<void> {
		await this.#load();
		if (!this.#state.enabled || this.#reconnect) return;
		const again = () => {
			for (const peer of this.#state.peers) void this.connect(peer.id).catch(() => undefined);
		};
		this.#reconnect = setInterval(again, RECONNECT_EVERY);
		again();
	}

	stop(): void {
		clearInterval(this.#reconnect);
		this.#reconnect = undefined;
		for (const id of [...this.#sessions.keys()]) this.disconnect(id);
		this.#changed();
	}

	async setEnabled(enabled: boolean): Promise<void> {
		await this.#load();
		this.#state.enabled = enabled;
		await this.#save();
		if (enabled) await this.start();
		else this.stop();
	}

	async setDeviceName(name: string): Promise<void> {
		await this.#load();
		const trimmed = name.trim();
		if (!trimmed || trimmed.length > 64) throw new Error('Enter a name of up to 64 characters.');
		this.#state.deviceName = trimmed;
		await this.#save();
	}

	async forget(id: string): Promise<void> {
		await this.#load();
		this.#state.peers = this.#state.peers.filter((p) => p.id !== id);
		this.disconnect(id);
		await this.#save();
	}

	disconnect(id: string): void {
		const session = this.#sessions.get(id);
		if (!session) return;
		this.#sessions.delete(id);
		session.timers.forEach(clearInterval);
		session.secure.link.close();
		for (const waiter of session.pending.values()) waiter.reject(new Error('The device disconnected'));
		session.pending.clear();
		this.#changed();
	}

	#hello(): Wire {
		return { t: 'hello', name: this.#state.deviceName, platform: 'web', port: null, addresses: [] };
	}

	/** The device an invitation code comes from, to show before pairing. */
	inspect(code: string): { deviceId: string; deviceName: string } {
		const invite = parseInvite(code);
		return { deviceId: invite.id, deviceName: cleanName(invite.name) };
	}

	/** Pairs with the device that made `code`; waits for its user's approval. */
	async pair(code: string): Promise<string> {
		await this.#load();
		if (!this.#state.enabled) throw new Error('Turn on sync first.');
		const invite = parseInvite(code);
		if (!invite.f) throw new Error(UNSUPPORTED_CODE);
		const expected = fromHex(invite.k, 32)!;
		if (hex(expected) === hex(this.#identity!.publicKey)) throw new Error('That code is from this device.');
		const target: Target = { addresses: invite.a, port: invite.p, fingerprint: invite.f };
		const invalid = () => new Error('The invitation is no longer valid (it expired, was used, or was replaced).');
		const { secure, hash } = await handshake(target, Mode.Pair, this.#identity!, expected, fromHex(invite.s, 32));
		try {
			await secure.send(encode(this.#hello()));
			// A wrong or used secret only shows here: the other device hangs up.
			const hello = decode(await secure.recv(HANDSHAKE_TIMEOUT).catch(() => Promise.reject(invalid())));
			if (hello.t !== 'hello') throw new Error('Unexpected message');
			const name = cleanName(hello.name);
			this.#emit('pairing', { peerName: name, code: verificationCode(hash) } satisfies PairingProgress);
			let reply: Wire;
			try {
				reply = decode(await secure.recv(APPROVAL_TIMEOUT));
			} finally {
				this.#emit('pairing', { done: true } satisfies PairingProgress);
			}
			if (reply.t !== 'paired' || !reply.accepted) throw new Error('The other device declined.');
			const id = deviceId(expected);
			const peer: StoredPeer = {
				id,
				name,
				platform: cleanPlatform(hello.platform),
				publicKey: hex(expected),
				// Where it listens: the addresses in the code, at the port it says now.
				addresses: invite.a,
				port: Number.isInteger(hello.port) ? hello.port! : invite.p,
				fingerprint: invite.f,
				pairedAt: Date.now()
			};
			this.#state.peers = [...this.#state.peers.filter((p) => p.id !== id), peer];
			await this.#save();
			this.#startSession(id, secure);
			return id;
		} catch (e) {
			secure.link.close();
			throw e;
		}
	}

	/** Connects to a paired device now. */
	async connect(id: string): Promise<void> {
		await this.#load();
		if (this.#sessions.has(id) || this.#dialing.has(id)) return;
		const peer = this.#state.peers.find((p) => p.id === id);
		if (!peer) throw new Error('Unknown device');
		this.#dialing.add(id);
		try {
			const target: Target = { addresses: peer.addresses, port: peer.port, fingerprint: peer.fingerprint };
			const { secure } = await handshake(target, Mode.Connect, this.#identity!, fromHex(peer.publicKey, 32)!);
			try {
				await secure.send(encode(this.#hello()));
				const hello = decode(await secure.recv(HANDSHAKE_TIMEOUT));
				if (hello.t !== 'hello') throw new Error('The device did not say hello');
				peer.name = cleanName(hello.name);
				peer.platform = cleanPlatform(hello.platform);
				if (Number.isInteger(hello.port) && hello.port! > 0 && hello.port! < 65536) peer.port = hello.port!;
				await store('state', this.#state);
			} catch (e) {
				secure.link.close();
				throw e;
			}
			// Turned off or forgotten while it was connecting.
			if (!this.#state.enabled || !this.#state.peers.some((p) => p.id === id)) {
				secure.link.close();
				return;
			}
			this.#startSession(id, secure);
		} finally {
			this.#dialing.delete(id);
		}
	}

	#startSession(id: string, secure: Secure): void {
		this.disconnect(id);
		const session: Session = { secure, remote: { read: false, write: false, shares: [] }, pending: new Map(), timers: [] };
		this.#sessions.set(id, session);
		session.timers.push(setInterval(() => void secure.send(encode({ t: 'ping' })).catch(() => undefined), PING_EVERY));
		secure.link.onClose = () => {
			if (this.#sessions.get(id) === session) this.disconnect(id);
		};
		// This browser lets the other device do nothing here.
		void secure.send(encode({ t: 'access', read: false, write: false, shares: [] })).catch(() => undefined);
		void (async () => {
			try {
				for (;;) {
					const wire = decode(await secure.recv(IDLE_TIMEOUT));
					if (wire.t === 'res') {
						const waiter = session.pending.get(wire.id);
						session.pending.delete(wire.id);
						if (wire.ok) waiter?.resolve(wire.v ?? null);
						else waiter?.reject(new Error(wire.e || 'The device refused'));
					} else if (wire.t === 'req') {
						const id = Number(wire.id);
						await secure.send(encode({ t: 'res', id, ok: false, v: null, e: 'This browser shares no folders.' }));
					} else if (wire.t === 'access') {
						session.remote = { read: !!wire.read, write: !!wire.write, shares: Array.isArray(wire.shares) ? wire.shares.map(String) : [] };
						this.#changed();
					} else if (wire.t !== 'ping') {
						break;
					}
				}
			} catch {
				// Disconnected, silent too long, or a message that did not decrypt.
			}
			if (this.#sessions.get(id) === session) this.disconnect(id);
		})();
		this.#changed();
	}

	/** Calls `method` on a connected device (file requests and `access.request`). */
	async call<T>(id: string, method: string, params: unknown): Promise<T> {
		await this.#load();
		if (!this.#sessions.has(id) && this.#state.enabled) await this.connect(id).catch(() => undefined);
		const session = this.#sessions.get(id);
		if (!session) throw new Error('The device is not connected.');
		const requestId = this.#nextId++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(
				() => {
					session.pending.delete(requestId);
					reject(new Error('The device did not answer in time.'));
				},
				method === 'access.request' || method === 'send.offer' ? APPROVAL_TIMEOUT : CALL_TIMEOUT
			);
			session.pending.set(requestId, {
				resolve: (v) => (clearTimeout(timer), resolve(v as T)),
				reject: (e) => (clearTimeout(timer), reject(e))
			});
			session.secure.send(encode({ t: 'req', id: requestId, m: method, p: params })).catch((e: unknown) => {
				session.pending.delete(requestId);
				clearTimeout(timer);
				reject(e instanceof Error ? e : new Error(String(e)));
			});
		});
	}
}

let instance: WebNet | undefined;
export const webNet = (): WebNet => (instance ??= new WebNet());
