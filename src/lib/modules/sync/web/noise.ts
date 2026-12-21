/**
 * The Noise protocol as the desktop and phone apps speak it
 * (src-tauri/src/net/channel.rs): Noise_XX (connecting) and Noise_XXpsk3
 * (pairing) with X25519, ChaCha20-Poly1305 and BLAKE2s. A browser always
 * starts the connection, so only the initiator's side is here.
 */
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { blake2s } from '@noble/hashes/blake2.js';
import { hmac } from '@noble/hashes/hmac.js';

export const enum Mode {
	Connect = 1,
	Pair = 2
}

const NAMES = { [Mode.Connect]: 'Noise_XX_25519_ChaChaPoly_BLAKE2s', [Mode.Pair]: 'Noise_XXpsk3_25519_ChaChaPoly_BLAKE2s' };
const PROLOGUE = 'creacore-net/1';
const TAG = 16;
const EMPTY = new Uint8Array(0);

export interface KeyPair {
	secretKey: Uint8Array;
	publicKey: Uint8Array;
}

export function generateKeyPair(): KeyPair {
	const secretKey = x25519.utils.randomSecretKey();
	return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

export function publicKeyOf(secretKey: Uint8Array): Uint8Array {
	return x25519.getPublicKey(secretKey);
}

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

function hkdf(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array, Uint8Array] {
	const temp = hmac(blake2s, ck, ikm);
	const one = hmac(blake2s, temp, Uint8Array.of(1));
	const two = hmac(blake2s, temp, concat(one, Uint8Array.of(2)));
	return [one, two, hmac(blake2s, temp, concat(two, Uint8Array.of(3)))];
}

/** 32 bits of zeros, then the counter (little-endian). */
function nonce(n: number): Uint8Array {
	const out = new Uint8Array(12);
	new DataView(out.buffer).setBigUint64(4, BigInt(n), true);
	return out;
}

/** One direction of an established connection. */
export class CipherState {
	#n = 0;
	constructor(readonly key: Uint8Array) {}

	encrypt(plain: Uint8Array, ad: Uint8Array = EMPTY): Uint8Array {
		return chacha20poly1305(this.key, nonce(this.#n++), ad).encrypt(plain);
	}

	/** Throws when the message was not encrypted by the other side (or was changed). */
	decrypt(sealed: Uint8Array, ad: Uint8Array = EMPTY): Uint8Array {
		const plain = chacha20poly1305(this.key, nonce(this.#n), ad).decrypt(sealed);
		this.#n++;
		return plain;
	}
}

export interface Established {
	/** The other device's long-term public key, proven by the handshake. */
	remoteStatic: Uint8Array;
	/** Both sides derive the same verification code from it. */
	hash: Uint8Array;
	send: CipherState;
	receive: CipherState;
}

/**
 * The dialing side of the handshake: `-> e`, `<- e, ee, s, es`, `-> s, se`
 * (and the invitation's secret when pairing). `ephemeral` is for tests only.
 */
export class Initiator {
	#h: Uint8Array;
	#ck: Uint8Array;
	#k: CipherState | undefined;
	#e: KeyPair;
	#re: Uint8Array | undefined;
	#rs: Uint8Array | undefined;

	constructor(
		readonly mode: Mode,
		readonly local: KeyPair,
		readonly psk?: Uint8Array,
		ephemeral?: Uint8Array
	) {
		if (mode === Mode.Pair && psk?.length !== 32) throw new Error('Pairing needs a secret');
		const name = new TextEncoder().encode(NAMES[mode]);
		this.#h = name.length <= 32 ? concat(name, new Uint8Array(32 - name.length)) : blake2s(name);
		this.#ck = this.#h;
		this.#mixHash(concat(new TextEncoder().encode(PROLOGUE), Uint8Array.of(mode)));
		const secretKey = ephemeral ?? x25519.utils.randomSecretKey();
		this.#e = { secretKey, publicKey: x25519.getPublicKey(secretKey) };
	}

	#mixHash(data: Uint8Array): void {
		this.#h = blake2s(concat(this.#h, data));
	}

	#mixKey(ikm: Uint8Array): void {
		const [ck, k] = hkdf(this.#ck, ikm);
		this.#ck = ck;
		this.#k = new CipherState(k);
	}

	#encryptAndHash(plain: Uint8Array): Uint8Array {
		const out = this.#k ? this.#k.encrypt(plain, this.#h) : plain;
		this.#mixHash(out);
		return out;
	}

	#decryptAndHash(data: Uint8Array): Uint8Array {
		const out = this.#k ? this.#k.decrypt(data, this.#h) : data;
		this.#mixHash(data);
		return out;
	}

	/** The first message: this side's ephemeral key. */
	first(): Uint8Array {
		const e = this.#e.publicKey;
		this.#mixHash(e);
		if (this.mode === Mode.Pair) this.#mixKey(e);
		return concat(e, this.#encryptAndHash(EMPTY));
	}

	/** Reads the reply: the other side's ephemeral and long-term keys. */
	second(message: Uint8Array): void {
		if (message.length < 32 + 32 + TAG + TAG) throw new Error('The other device sent a malformed handshake');
		const re = message.subarray(0, 32);
		this.#re = re;
		this.#mixHash(re);
		if (this.mode === Mode.Pair) this.#mixKey(re);
		this.#mixKey(x25519.getSharedSecret(this.#e.secretKey, re));
		this.#rs = this.#decryptAndHash(message.subarray(32, 32 + 32 + TAG));
		this.#mixKey(x25519.getSharedSecret(this.#e.secretKey, this.#rs));
		this.#decryptAndHash(message.subarray(32 + 32 + TAG));
	}

	/** The last message: this side's long-term key (and the secret when pairing). */
	third(): { message: Uint8Array; established: Established } {
		if (!this.#re || !this.#rs) throw new Error('Handshake out of order');
		const s = this.#encryptAndHash(this.local.publicKey);
		this.#mixKey(x25519.getSharedSecret(this.local.secretKey, this.#re));
		if (this.mode === Mode.Pair) {
			const [ck, h, k] = hkdf(this.#ck, this.psk!);
			this.#ck = ck;
			this.#mixHash(h);
			this.#k = new CipherState(k);
		}
		const payload = this.#encryptAndHash(EMPTY);
		const [send, receive] = hkdf(this.#ck, EMPTY);
		return {
			message: concat(s, payload),
			established: { remoteStatic: this.#rs, hash: this.#h, send: new CipherState(send), receive: new CipherState(receive) }
		};
	}
}

/** Six digits both devices show while pairing ("123 456"), from the handshake. */
export function verificationCode(hash: Uint8Array): string {
	const n = new DataView(hash.buffer, hash.byteOffset, 4).getUint32(0) % 1_000_000;
	return `${String(Math.floor(n / 1000)).padStart(3, '0')} ${String(n % 1000).padStart(3, '0')}`;
}
