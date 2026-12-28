/**
 * One share link of Live Share (docs/decisions/0073): it lets a host and the
 * guests who have the link find each other, and passes on what they say.
 * They encrypt it with a key this service never gets. Nothing they say is
 * stored; only that the link exists, until when, and a hash of what proves
 * that somebody is its host.
 */

/** Longest a link can work. */
export const MAX_MINUTES = 15;
/** Guests who asked in time can still be let in after the link ended. */
export const GRACE = 3 * 60_000;
/** For saying who one is, after connecting. */
export const HELLO_TIME = 30_000;
const MAX_MESSAGE = 64 * 1024;
const MAX_WAITING = 8;
const GUEST_MESSAGES = 20;
const HOST_MESSAGES = 600;

export const Closed = { bad: 4400, gone: 4404, taken: 4403, expired: 4410, busy: 4429 } as const;

export interface Who {
	role?: 'host' | 'guest';
	/** Number of a guest. */
	n?: number;
	/** Messages passed on for it. */
	count: number;
}

export interface RoomSocket {
	who: Who;
	send(text: string): void;
	close(code: number, reason: string): void;
}

export interface RoomRecord {
	secret: string;
	expiresAt: number;
	guests: number;
}

/** What the room needs from where it runs. */
export interface RoomPlace {
	read(): Promise<RoomRecord | undefined>;
	write(record: RoomRecord | undefined): Promise<void>;
	sockets(): RoomSocket[];
	/** Calls `alarm()` at this time, instead of at an earlier set one. */
	wake(at: number): Promise<void>;
	now(): number;
}

async function hash(text: string): Promise<string> {
	const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class Room {
	constructor(private readonly place: RoomPlace) {}

	/** Somebody connected, and still has to say who they are. */
	async opened(): Promise<void> {
		if (!(await this.place.read())) await this.place.wake(this.place.now() + HELLO_TIME);
	}

	async message(socket: RoomSocket, data: unknown): Promise<void> {
		if (typeof data !== 'string' || data.length > MAX_MESSAGE) return socket.close(Closed.bad, 'message');
		let m: Record<string, unknown>;
		try {
			m = JSON.parse(data) as Record<string, unknown>;
		} catch {
			return socket.close(Closed.bad, 'message');
		}
		if (!m || typeof m !== 'object') return socket.close(Closed.bad, 'message');
		const { who } = socket;
		if (!who.role) return m.t === 'host' ? this.#host(socket, m) : m.t === 'guest' ? this.#guest(socket) : socket.close(Closed.bad, 'hello');
		if (who.count >= (who.role === 'host' ? HOST_MESSAGES : GUEST_MESSAGES)) return socket.close(Closed.busy, 'too many messages');
		socket.who = { ...who, count: who.count + 1 };
		if (who.role === 'guest') {
			if (m.t === 'msg' && typeof m.d === 'string') this.#send(this.#hostSocket(), { t: 'msg', from: who.n, d: m.d });
			return;
		}
		const to = this.place.sockets().find((s) => s.who.role === 'guest' && s.who.n === m.to);
		if (m.t === 'msg' && typeof m.d === 'string') this.#send(to, { t: 'msg', d: m.d });
		else if (m.t === 'drop') to?.close(1000, 'done');
		else if (m.t === 'end') await this.#end(1000, 'ended');
	}

	closed(socket: RoomSocket): void {
		if (socket.who.role === 'guest') this.#send(this.#hostSocket(), { t: 'gone', from: socket.who.n });
	}

	async alarm(): Promise<void> {
		const room = await this.place.read();
		if (room && this.place.now() < room.expiresAt + GRACE) return this.place.wake(room.expiresAt + GRACE);
		await this.#end(Closed.expired, 'expired');
	}

	async #host(socket: RoomSocket, m: Record<string, unknown>): Promise<void> {
		if (typeof m.secret !== 'string' || m.secret.length < 32 || m.secret.length > 128) return socket.close(Closed.bad, 'secret');
		const secret = await hash(m.secret);
		let room = await this.place.read();
		if (!room) {
			const minutes = Math.min(MAX_MINUTES, Math.max(1, Number(m.minutes) || 1));
			room = { secret, expiresAt: this.place.now() + minutes * 60_000, guests: 0 };
			await this.place.write(room);
			await this.place.wake(room.expiresAt + GRACE);
		} else if (room.secret !== secret) return socket.close(Closed.taken, 'taken');
		else this.#hostSocket()?.close(1000, 'replaced');
		socket.who = { role: 'host', count: 0 };
		this.#send(socket, { t: 'ok', left: Math.max(0, room.expiresAt - this.place.now()) });
	}

	async #guest(socket: RoomSocket): Promise<void> {
		const room = await this.place.read();
		if (!room || this.place.now() >= room.expiresAt || !this.#hostSocket()) return socket.close(Closed.gone, 'gone');
		if (this.place.sockets().filter((s) => s.who.role === 'guest').length >= MAX_WAITING) return socket.close(Closed.busy, 'busy');
		const n = room.guests + 1;
		// Said first: another guest can come in while this is written down.
		room.guests = n;
		socket.who = { role: 'guest', n, count: 0 };
		await this.place.write(room);
		this.#send(socket, { t: 'ok' });
	}

	#hostSocket(): RoomSocket | undefined {
		return this.place.sockets().find((s) => s.who.role === 'host');
	}

	#send(socket: RoomSocket | undefined, message: unknown): void {
		try {
			socket?.send(JSON.stringify(message));
		} catch {
			// It just closed.
		}
	}

	async #end(code: number, reason: string): Promise<void> {
		await this.place.write(undefined);
		for (const socket of this.place.sockets()) socket.close(code, reason);
	}
}
