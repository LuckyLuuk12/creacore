/**
 * A byte pipe from this browser to a desktop or phone running CreaCore,
 * over a WebRTC data channel and with no server in between ("WebRTC direct",
 * src-tauri/src/net/webrtc.rs). The other device is ICE-lite with a fixed
 * certificate, so its addresses, port and certificate fingerprint (from the
 * pairing invitation) are all this side needs: the answer it would have sent
 * is written here instead.
 *
 * What goes through the pipe is already Noise-encrypted (./noise.ts), so
 * WebRTC's own encryption is only a second layer.
 */

export interface Target {
	addresses: string[];
	port: number;
	/** SHA-256 of the other device's WebRTC certificate (hex). */
	fingerprint: string;
}

const OPEN_TIMEOUT = 10_000;
const CHUNK = 16 * 1024;
const HIGH_WATER = 1024 * 1024;

export function webRtcAvailable(): boolean {
	return typeof RTCPeerConnection === 'function';
}

/** The ICE username and password: what the other device expects, then random letters and digits. */
function randomUfrag(): string {
	const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
	const bytes = crypto.getRandomValues(new Uint8Array(29));
	return `cc1${Array.from(bytes, (b) => letters[b % letters.length]).join('')}`;
}

function colonHex(hex: string): string {
	return (hex.toUpperCase().match(/../g) ?? []).join(':');
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** The answer the other device would give: ICE-lite, its certificate, one host candidate per address. */
export function answerSdp(target: Target, ufrag: string): string {
	const addresses = target.addresses.filter((a) => IPV4.test(a)).slice(0, 16);
	const candidates = addresses.map((address, i) => `a=candidate:${i + 1} 1 UDP ${2130706431 - i} ${address} ${target.port} typ host`);
	return (
		[
			'v=0',
			'o=- 0 0 IN IP4 0.0.0.0',
			's=-',
			't=0 0',
			'a=ice-lite',
			`m=application ${target.port} UDP/DTLS/SCTP webrtc-datachannel`,
			'c=IN IP4 0.0.0.0',
			'a=mid:0',
			`a=ice-ufrag:${ufrag}`,
			`a=ice-pwd:${ufrag}`,
			`a=fingerprint:sha-256 ${colonHex(target.fingerprint)}`,
			'a=setup:passive',
			'a=sctp-port:5000',
			'a=max-message-size:262144',
			...candidates,
			'a=end-of-candidates'
		].join('\r\n') + '\r\n'
	);
}

/** This side's offer, with the ICE username and password the other device will expect. */
export function mungeOffer(sdp: string, ufrag: string): string {
	return sdp.replace(/^a=ice-ufrag:.*$/gm, `a=ice-ufrag:${ufrag}`).replace(/^a=ice-pwd:.*$/gm, `a=ice-pwd:${ufrag}`);
}

/** Bytes in order, read exactly as many as asked for. */
export class Link {
	#chunks: Uint8Array[] = [];
	#buffered = 0;
	#waiting: (() => void) | undefined;
	#closed = false;
	onClose: (() => void) | undefined;

	constructor(
		readonly pc: RTCPeerConnection,
		readonly channel: RTCDataChannel
	) {
		channel.binaryType = 'arraybuffer';
		channel.bufferedAmountLowThreshold = HIGH_WATER / 2;
		channel.onmessage = (event) => {
			const data = new Uint8Array(event.data as ArrayBuffer);
			this.#chunks.push(data);
			this.#buffered += data.length;
			this.#wake();
		};
		const closed = () => this.close();
		channel.onclose = closed;
		channel.onerror = closed;
		pc.onconnectionstatechange = () => {
			if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') closed();
		};
	}

	get closed(): boolean {
		return this.#closed;
	}

	#wake(): void {
		const waiting = this.#waiting;
		this.#waiting = undefined;
		waiting?.();
	}

	async read(length: number, timeoutMs?: number): Promise<Uint8Array> {
		const deadline = timeoutMs === undefined ? undefined : Date.now() + timeoutMs;
		while (this.#buffered < length) {
			if (this.#closed) throw new Error('The device disconnected');
			let timer: ReturnType<typeof setTimeout> | undefined;
			await new Promise<void>((resolve, reject) => {
				this.#waiting = resolve;
				if (deadline !== undefined) timer = setTimeout(() => reject(new Error('The device did not answer in time')), Math.max(0, deadline - Date.now()));
			}).finally(() => clearTimeout(timer));
		}
		const out = new Uint8Array(length);
		let at = 0;
		while (at < length) {
			const first = this.#chunks[0]!;
			const take = Math.min(first.length, length - at);
			out.set(first.subarray(0, take), at);
			at += take;
			if (take === first.length) this.#chunks.shift();
			else this.#chunks[0] = first.subarray(take);
		}
		this.#buffered -= length;
		return out;
	}

	async write(bytes: Uint8Array): Promise<void> {
		for (let at = 0; at < bytes.length; at += CHUNK) {
			if (this.#closed || this.channel.readyState !== 'open') throw new Error('The device disconnected');
			if (this.channel.bufferedAmount > HIGH_WATER) {
				await new Promise<void>((resolve) => {
					this.channel.addEventListener('bufferedamountlow', () => resolve(), { once: true });
					this.channel.addEventListener('close', () => resolve(), { once: true });
				});
				if (this.#closed) throw new Error('The device disconnected');
			}
			this.channel.send(bytes.slice(at, at + CHUNK));
		}
	}

	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		try {
			this.channel.close();
			this.pc.close();
		} catch {
			// Already closed.
		}
		this.#wake();
		this.onClose?.();
	}
}

/** Opens a pipe to the device, trying all its addresses at once. */
export async function openLink(target: Target): Promise<Link> {
	if (!webRtcAvailable()) throw new Error('This browser cannot make direct connections (WebRTC).');
	if (!/^[0-9a-f]{64}$/i.test(target.fingerprint)) throw new Error('The pairing code is damaged.');
	const pc = new RTCPeerConnection({ iceServers: [] });
	const channel = pc.createDataChannel('creacore', { ordered: true });
	const link = new Link(pc, channel);
	try {
		const ufrag = randomUfrag();
		const offer = await pc.createOffer();
		await pc.setLocalDescription({ type: 'offer', sdp: mungeOffer(offer.sdp ?? '', ufrag) });
		await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp(target, ufrag) });
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('Cannot reach the device (are both on the same network, with sync turned on?)')), OPEN_TIMEOUT);
			channel.addEventListener('open', () => (clearTimeout(timer), resolve()), { once: true });
			link.onClose = () => (clearTimeout(timer), reject(new Error('Cannot reach the device (are both on the same network, with sync turned on?)')));
		});
		link.onClose = undefined;
		return link;
	} catch (e) {
		link.close();
		throw e;
	}
}
