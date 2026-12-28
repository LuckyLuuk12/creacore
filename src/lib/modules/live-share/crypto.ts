/**
 * How a host and a guest make sure that they talk to each other, before any
 * address is given away (docs/decisions/0073).
 *
 * Everything goes through the link service, sealed with the key from the
 * link. Somebody with the link could still sit in between. So both make a
 * key pair for this one time and show a code made from both keys. The guest
 * first commits to its key without showing it: whoever sits in between has
 * to choose keys before knowing what the codes will be, so the chance that
 * both people see the same code is one in a million.
 */

type Bytes = Uint8Array<ArrayBuffer>;
const text = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Bytes {
	const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

const concat = (...parts: Uint8Array[]): Bytes => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

async function sha256(...parts: Uint8Array[]): Promise<Bytes> {
	return new Uint8Array(await crypto.subtle.digest('SHA-256', concat(...parts)));
}

function same(a: Uint8Array, b: Uint8Array): boolean {
	let diff = a.length ^ b.length;
	for (let i = 0; i < a.length; i++) diff |= a[i]! ^ (b[i] ?? 0);
	return diff === 0;
}

/** Seals messages in one direction. Each has a number, so none can be repeated, left out or swapped. */
export class Sealer {
	#sent = 0;
	#received = 0;

	constructor(
		private readonly out: CryptoKey,
		private readonly into: CryptoKey
	) {}

	static async fromLink(key: Bytes, side: 'host' | 'guest'): Promise<Sealer> {
		const [host, other] = await derive(key, text.encode('creacore live link'), 2);
		return side === 'host' ? new Sealer(host!, other!) : new Sealer(other!, host!);
	}

	async seal(message: unknown): Promise<string> {
		const number = this.#sent++;
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(String(number)) }, this.out, text.encode(JSON.stringify(message)));
		return toBase64Url(concat(iv, new Uint8Array(sealed)));
	}

	async open(sealed: string): Promise<Record<string, unknown>> {
		const bytes = fromBase64Url(sealed);
		const number = this.#received++;
		const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: text.encode(String(number)) }, this.into, bytes.slice(12));
		const message = JSON.parse(new TextDecoder().decode(plain)) as unknown;
		if (!message || typeof message !== 'object') throw new Error('Not a message');
		return message as Record<string, unknown>;
	}
}

/** AES keys from a secret, one after the other. */
async function derive(secret: Bytes, salt: Bytes, count: number): Promise<CryptoKey[]> {
	const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
	return Promise.all(
		Array.from({ length: count }, (_, i) =>
			crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(`key ${i}`) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
		)
	);
}

export interface Agreement {
	sealer: Sealer;
	/** Six digits both people see. */
	code: string;
	/** What was agreed on, for signing it. */
	transcript: Bytes;
}

interface Once {
	keys: CryptoKeyPair;
	pub: Bytes;
	nonce: Bytes;
}

async function once(): Promise<Once> {
	const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
	return { keys, pub: new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)), nonce: crypto.getRandomValues(new Uint8Array(16)) };
}

async function agree(side: 'host' | 'guest', own: Once, pub: Bytes, linkKey: Bytes, seen: Bytes[]): Promise<Agreement> {
	const theirs = await crypto.subtle.importKey('raw', pub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, own.keys.privateKey, 256));
	const transcript = await sha256(text.encode('creacore live 1'), linkKey, ...seen);
	const secret = concat(shared, linkKey);
	const [host, guest] = await derive(secret, transcript, 2);
	const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
	const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: transcript, info: text.encode('code') }, base, 64));
	const code = String(new DataView(bits.buffer).getBigUint64(0) % 1_000_000n).padStart(6, '0');
	return { sealer: side === 'host' ? new Sealer(host!, guest!) : new Sealer(guest!, host!), code, transcript };
}

/** Sends one message to the other side, and waits for one. */
export interface Exchange {
	send(message: unknown): Promise<void>;
	receive(): Promise<Record<string, unknown>>;
}

const field = (message: Record<string, unknown>, name: string, length: number): Bytes => {
	const value = message[name];
	const bytes = typeof value === 'string' ? fromBase64Url(value) : undefined;
	if (bytes?.length !== length) throw new Error('The other side sent something unexpected');
	return bytes;
};

export async function agreeAsGuest(exchange: Exchange, linkKey: Bytes): Promise<Agreement> {
	const own = await once();
	const commit = await sha256(own.pub, own.nonce);
	await exchange.send({ v: 1, commit: toBase64Url(commit) });
	const answer = await exchange.receive();
	const pub = field(answer, 'pub', 65);
	const nonce = field(answer, 'nonce', 16);
	await exchange.send({ pub: toBase64Url(own.pub), nonce: toBase64Url(own.nonce) });
	return agree('guest', own, pub, linkKey, [commit, pub, nonce, own.pub, own.nonce]);
}

export async function agreeAsHost(exchange: Exchange, linkKey: Bytes): Promise<Agreement> {
	const hello = await exchange.receive();
	if (hello.v !== 1) throw new Error('The other side has another version of CreaCore. Update both.');
	const commit = field(hello, 'commit', 32);
	const own = await once();
	await exchange.send({ pub: toBase64Url(own.pub), nonce: toBase64Url(own.nonce) });
	const shown = await exchange.receive();
	const pub = field(shown, 'pub', 65);
	const nonce = field(shown, 'nonce', 16);
	if (!same(commit, await sha256(pub, nonce))) throw new Error('The other side changed its key');
	return agree('host', own, pub, linkKey, [commit, own.pub, own.nonce, pub, nonce]);
}

// ---- who somebody is, over time ----

const SIGN = { name: 'ECDSA', namedCurve: 'P-256' } as const;

/** A key pair of this device; the private half cannot be read, not even by the app. */
export function newIdentity(): Promise<CryptoKeyPair> {
	return crypto.subtle.generateKey(SIGN, false, ['sign', 'verify']);
}

export async function signIdentity(keys: CryptoKeyPair, side: 'host' | 'guest', transcript: Bytes): Promise<{ id: string; proof: string }> {
	const proof = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, concat(text.encode(side), transcript));
	return { id: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))), proof: toBase64Url(new Uint8Array(proof)) };
}

/** The device's lasting id, if it can prove that it has the key. */
export async function checkIdentity(message: Record<string, unknown>, side: 'host' | 'guest', transcript: Bytes): Promise<string | undefined> {
	try {
		if (typeof message.id !== 'string' || typeof message.proof !== 'string') return undefined;
		const key = await crypto.subtle.importKey('raw', fromBase64Url(message.id), SIGN, false, ['verify']);
		const fine = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64Url(message.proof), concat(text.encode(side), transcript));
		return fine ? message.id : undefined;
	} catch {
		return undefined;
	}
}
