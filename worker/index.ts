/**
 * The only server code of CreaCore: finding each other with a Live Share
 * link (room.ts, docs/decisions/0073). Everything else on the site is a
 * static file, which is served without running this (wrangler.jsonc).
 */
import { Room, type RoomPlace, type RoomRecord, type RoomSocket, type Who } from './room';

// ---- the parts of Cloudflare's runtime that are used here ----

interface CfSocket {
	send(text: string): void;
	close(code: number, reason: string): void;
	serializeAttachment(value: unknown): void;
	deserializeAttachment(): unknown;
}
declare const WebSocketPair: new () => { 0: CfSocket; 1: CfSocket };
interface State {
	storage: {
		get<T>(key: string): Promise<T | undefined>;
		put(key: string, value: unknown): Promise<void>;
		deleteAll(): Promise<void>;
		setAlarm(at: number): Promise<void>;
	};
	acceptWebSocket(socket: CfSocket): void;
	getWebSockets(): CfSocket[];
}
interface Env {
	ROOMS: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
	LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
	/** Set by `wrangler dev` only: lets the development server in. */
	DEV?: string;
}

/** The site, and the desktop and phone app. Keeps other websites from using a visitor's browser for this. */
const ORIGINS = ['https://creacore.kablan.nl', 'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'];

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const id = /^\/api\/live\/([\w-]{22})$/.exec(new URL(request.url).pathname)?.[1];
		if (!id) return new Response('Not found', { status: 404 });
		if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const origin = request.headers.get('Origin') ?? '';
		if (!ORIGINS.includes(origin) && !(env.DEV && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin))) return new Response('Forbidden', { status: 403 });
		const { success } = await env.LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
		if (!success) return new Response('Too many requests', { status: 429 });
		return env.ROOMS.get(env.ROOMS.idFromName(id)).fetch(request);
	}
};

function wrap(ws: CfSocket): RoomSocket {
	return {
		// Kept with the socket, as this object is gone while the room sleeps.
		get who() {
			return (ws.deserializeAttachment() as Who | null) ?? { count: 0 };
		},
		set who(value: Who) {
			ws.serializeAttachment(value);
		},
		send: (text) => ws.send(text),
		close: (code, reason) => {
			try {
				ws.close(code, reason);
			} catch {
				// Already closed.
			}
		}
	};
}

/** One room per link. It sleeps between messages, which costs nothing. */
export class LiveRoom {
	#room: Room;

	constructor(private readonly state: State) {
		const place: RoomPlace = {
			read: () => state.storage.get<RoomRecord>('room'),
			write: (record) => (record ? state.storage.put('room', record) : state.storage.deleteAll()),
			sockets: () => state.getWebSockets().map(wrap),
			wake: (at) => state.storage.setAlarm(at),
			now: () => Date.now()
		};
		this.#room = new Room(place);
	}

	async fetch(): Promise<Response> {
		const pair = new WebSocketPair();
		this.state.acceptWebSocket(pair[1]);
		await this.#room.opened();
		return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
	}

	webSocketMessage(ws: CfSocket, data: unknown): Promise<void> {
		return this.#room.message(wrap(ws), data);
	}

	webSocketClose(ws: CfSocket): void {
		this.#room.closed(wrap(ws));
	}

	webSocketError(ws: CfSocket): void {
		this.#room.closed(wrap(ws));
	}

	alarm(): Promise<void> {
		return this.#room.alarm();
	}
}
