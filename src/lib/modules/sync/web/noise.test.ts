import { describe, expect, it } from 'vitest';
import { CipherState, Initiator, Mode, publicKeyOf, verificationCode } from './noise';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const bytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const fill = (n: number) => new Uint8Array(32).fill(n);

// From the desktop app's Noise library (snow), with fixed keys:
// `cargo test print_noise_vectors -- --ignored --nocapture` in src-tauri.
const VECTORS = [
	{ mode: 1, msg1: '5dfedd3b6bd47f6fa28ee15d969d5bb0ea53774d488bdaf9df1c6e0124b3ef22', msg2: 'ac01b2209e86354fb853237b5de0f4fab13c7fcbf433a61c019369617fecf10ba008df889bb35e8223335723afaf9154defd8da5df240cc3592090c2fb4518e001d5f3e642fa024686357ced70b6a138ca9ed812d8f37ec58c2bd4a236258305', msg3: 'b7cdf8c991735a27cbc64fb59293bea96330d41179052f565b352ffad9b79b875138e402b76a42b9eb975e650bbd3d691aaac82bc7b43d40041232f5c0cfb8fe', hash: '8b83ca5b50c385aa7707b30691de66700acaf463030ca799deacc2f4e1c74439', fromInitiator: '080be1478366f34f9ec00f50d66049f7f86e60fd31', fromResponder: '3ab620cecf20963421bdae14e9710f494d105f1467' },
	{ mode: 2, msg1: '5dfedd3b6bd47f6fa28ee15d969d5bb0ea53774d488bdaf9df1c6e0124b3ef22e8c2da6c84662cb81a01996a36ee27ad', msg2: 'ac01b2209e86354fb853237b5de0f4fab13c7fcbf433a61c019369617fecf10b19794d8866f80e4afacf45c12839ff50413eb406698076397836429492edcdde234a7d2e8bb10bbdf081d3b424b4b5c1c93be97688c2a065534d6f66000c66ae', msg3: 'fa687cc9b18c33bb46eacb8f44d144e01beef36f744f6dd97cf2b0b694dafc763982ff90e744e8f463a3320186bac2a470389ff301a9f99d59cf4a858327b340', hash: '724e1207a856130435a6ccaf4b89a986ca4d67821fca4ecc61c6ce3c970fa778', fromInitiator: '813fd7ac22c2c70c68d6cf32975ad5ffcce57e853d', fromResponder: 'bbe82735a361379a363a3271acbebacfeaa22d86a6' }
];

describe('noise', () => {
	for (const v of VECTORS) {
		it(`matches the desktop app (mode ${v.mode})`, () => {
			const local = { secretKey: fill(1), publicKey: publicKeyOf(fill(1)) };
			const noise = new Initiator(v.mode as Mode, local, v.mode === Mode.Pair ? fill(7) : undefined, fill(3));
			expect(hex(noise.first())).toBe(v.msg1);
			noise.second(bytes(v.msg2));
			const { message, established } = noise.third();
			expect(hex(message)).toBe(v.msg3);
			expect(hex(established.hash)).toBe(v.hash);
			expect(hex(established.remoteStatic)).toBe(hex(publicKeyOf(fill(2))));
			expect(hex(established.send.encrypt(new TextEncoder().encode('hello')))).toBe(v.fromInitiator);
			expect(new TextDecoder().decode(established.receive.decrypt(bytes(v.fromResponder)))).toBe('world');
		});
	}

	it('a wrong pairing secret changes the last message, which the other device then refuses', () => {
		const v = VECTORS[1]!;
		const local = { secretKey: fill(1), publicKey: publicKeyOf(fill(1)) };
		const noise = new Initiator(Mode.Pair, local, fill(8), fill(3));
		noise.first();
		noise.second(bytes(v.msg2));
		expect(hex(noise.third().message)).not.toBe(v.msg3);
	});

	it('refuses changed messages', () => {
		const a = new CipherState(fill(9));
		const b = new CipherState(fill(9));
		const sealed = a.encrypt(Uint8Array.of(1, 2, 3));
		sealed[0]! ^= 1;
		expect(() => b.decrypt(sealed)).toThrow();
	});

	it('derives the six-digit code like the desktop app', () => {
		expect(verificationCode(Uint8Array.of(0, 0, 0x30, 0x39, 9))).toBe('012 345');
	});
});
