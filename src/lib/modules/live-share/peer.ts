/** A direct, encrypted connection between two browsers or apps (WebRTC). No server sees what goes over it. */

export type Lane = 'live' | 'files';

export interface Wire {
	send(lane: Lane, message: unknown): void;
	/** Hands over what comes in, also what came before this was called. */
	listen(onmessage: (lane: Lane, message: Record<string, unknown>) => void): void;
	onclose: (() => void) | undefined;
	close(): void;
}

/** Bytes per piece: what every browser takes. */
const PIECE = 16 * 1024;
const MAX_MESSAGE = 24 * 1024 * 1024;
const FULL = 1024 * 1024;
const GATHER = 4000;
const CONNECT = 30_000;

export function canConnect(): boolean {
	return typeof RTCPeerConnection === 'function';
}

export class DirectWire implements Wire {
	onclose: Wire['onclose'];
	#hear: Parameters<Wire['listen']>[0] | undefined;
	#pc: RTCPeerConnection;
	#lanes: Record<Lane, { channel: RTCDataChannel; queue: Uint8Array<ArrayBuffer>[]; parts: Uint8Array[]; size: number }>;
	#closed = false;
	/** Until somebody listens. */
	#early: [Lane, Record<string, unknown>][] = [];

	constructor(iceServers: RTCIceServer[]) {
		this.#pc = new RTCPeerConnection({ iceServers });
		// Two lanes, so that a large file does not hold up typing.
		const lane = (id: number, name: Lane) => {
			const channel = this.#pc.createDataChannel(name, { negotiated: true, id, ordered: true });
			channel.binaryType = 'arraybuffer';
			channel.bufferedAmountLowThreshold = FULL / 2;
			channel.onbufferedamountlow = () => this.#flush(name);
			channel.onclose = () => this.close();
			channel.onmessage = (event) => this.#take(name, event.data as unknown);
			return { channel, queue: [], parts: [], size: 0 };
		};
		this.#lanes = { live: lane(0, 'live'), files: lane(1, 'files') };
		this.#pc.onconnectionstatechange = () => {
			if (this.#pc.connectionState === 'failed' || this.#pc.connectionState === 'closed') this.close();
		};
	}

	/** Offers and answers hold this device's addresses: they are only sent sealed, once the host said yes. */
	async offer(): Promise<string> {
		await this.#pc.setLocalDescription(await this.#pc.createOffer());
		return this.#described();
	}

	async answer(offer: string): Promise<string> {
		await this.#pc.setRemoteDescription({ type: 'offer', sdp: offer });
		await this.#pc.setLocalDescription(await this.#pc.createAnswer());
		return this.#described();
	}

	async accept(answer: string): Promise<void> {
		await this.#pc.setRemoteDescription({ type: 'answer', sdp: answer });
	}

	/** Waits until messages can be sent. */
	async connected(): Promise<void> {
		const open = (channel: RTCDataChannel) => new Promise<void>((resolve) => (channel.readyState === 'open' ? resolve() : channel.addEventListener('open', () => resolve(), { once: true })));
		let timer: ReturnType<typeof setTimeout> | undefined;
		const failed = new Promise<never>((_, reject) => {
			const no = () => reject(new Error('No direct connection could be made. Some networks (of companies, schools and phones) do not allow it. Try another network, or set your own relay server in the settings of Live Share.'));
			timer = setTimeout(no, CONNECT);
			this.#pc.addEventListener('connectionstatechange', () => ['failed', 'closed'].includes(this.#pc.connectionState) && no());
		});
		try {
			await Promise.race([Promise.all([open(this.#lanes.live.channel), open(this.#lanes.files.channel)]), failed]);
		} catch (error) {
			this.close();
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}

	async #described(): Promise<string> {
		if (this.#pc.iceGatheringState !== 'complete')
			await new Promise<void>((resolve) => {
				// One slow network card should not hold up the rest.
				setTimeout(resolve, GATHER);
				this.#pc.addEventListener('icegatheringstatechange', () => this.#pc.iceGatheringState === 'complete' && resolve());
			});
		return this.#pc.localDescription!.sdp;
	}

	listen(onmessage: Parameters<Wire['listen']>[0]): void {
		this.#hear = onmessage;
		for (const [lane, message] of this.#early.splice(0)) onmessage(lane, message);
	}

	send(lane: Lane, message: unknown): void {
		if (this.#closed) return;
		const bytes = new TextEncoder().encode(JSON.stringify(message));
		for (let at = 0; at < bytes.length; at += PIECE) {
			const part = bytes.subarray(at, at + PIECE);
			const piece = new Uint8Array(part.length + 1);
			piece[0] = at + PIECE >= bytes.length ? 1 : 0;
			piece.set(part, 1);
			this.#lanes[lane].queue.push(piece);
		}
		this.#flush(lane);
	}

	#flush(lane: Lane): void {
		const { channel, queue } = this.#lanes[lane];
		while (queue.length && channel.readyState === 'open' && channel.bufferedAmount < FULL) channel.send(queue.shift()!);
	}

	#take(lane: Lane, data: unknown): void {
		if (!(data instanceof ArrayBuffer) || !data.byteLength) return;
		const piece = new Uint8Array(data);
		const state = this.#lanes[lane];
		state.parts.push(piece.subarray(1));
		state.size += piece.length - 1;
		if (state.size > MAX_MESSAGE) return this.close();
		if (piece[0] !== 1) return;
		const all = new Uint8Array(state.size);
		let at = 0;
		for (const part of state.parts) {
			all.set(part, at);
			at += part.length;
		}
		state.parts = [];
		state.size = 0;
		let message: unknown;
		try {
			message = JSON.parse(new TextDecoder().decode(all));
		} catch {
			return this.close();
		}
		if (!message || typeof message !== 'object') return this.close();
		if (this.#hear) this.#hear(lane, message as Record<string, unknown>);
		else this.#early.push([lane, message as Record<string, unknown>]);
	}

	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		// What was just said (goodbye) still goes out.
		setTimeout(() => this.#pc.close(), 300);
		this.onclose?.();
	}
}
