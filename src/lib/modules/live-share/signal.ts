import { t } from '#lib/i18n/index.ts';
import { agreeAsGuest, agreeAsHost, checkIdentity, Sealer, signIdentity, type Agreement, type Exchange } from './crypto';
import { serviceUrl, type ShareLink } from './link';
import { cleanProfile, type Profile } from './protocol';

/** Steps that the app does by itself. */
const STEP = 30_000;
const MOST_WAITING = 20;

/** Messages between one guest and the host, through the link service: sealed, and read in order. */
export class Line implements Exchange {
	#waiting: string[] = [];
	#wake: (() => void) | undefined;
	#error: Error | undefined;
	#sending: Promise<void> = Promise.resolve();

	constructor(
		public sealer: Sealer,
		private readonly pass: (sealed: string) => void
	) {}

	push(sealed: string): void {
		if (this.#waiting.length >= MOST_WAITING) return this.fail(new Error('Too many messages'));
		this.#waiting.push(sealed);
		this.#wake?.();
	}

	fail(error: Error): void {
		this.#error ??= error;
		this.#wake?.();
	}

	send(message: unknown): Promise<void> {
		const { sealer } = this;
		return (this.#sending = this.#sending.then(async () => this.pass(await sealer.seal(message))));
	}

	async receive(time = STEP): Promise<Record<string, unknown>> {
		const until = Date.now() + time;
		while (!this.#waiting.length) {
			if (this.#error) throw this.#error;
			const left = until - Date.now();
			if (left <= 0) throw new Error(t('The other side does not answer'));
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, left);
				this.#wake = () => (clearTimeout(timer), resolve());
			});
		}
		return this.sealer.open(this.#waiting.shift()!);
	}
}

export interface Met extends Agreement {
	profile: Profile;
	/** Lasting id of the other device, when it proved to have the key. */
	id?: string;
}

/** Agrees on keys, then says who is who. After this both show the same code. */
export async function meet(side: 'host' | 'guest', line: Line, link: ShareLink, keys: CryptoKeyPair, own: Profile): Promise<Met> {
	const agreement = await (side === 'host' ? agreeAsHost : agreeAsGuest)(line, link.key);
	line.sealer = agreement.sealer;
	const say = async () => line.send({ name: own.name, picture: own.picture, ...(await signIdentity(keys, side, agreement.transcript)) });
	const other = side === 'host' ? 'guest' : 'host';
	if (side === 'guest') await say();
	const theirs = await line.receive();
	if (side === 'host') await say();
	return { ...agreement, profile: cleanProfile(theirs), id: await checkIdentity(theirs, other, agreement.transcript) };
}

const reason = (code: number): string =>
	code === 4404 || code === 4410
		? t('This link does not work any more. Ask for a new one.')
		: code === 4429
			? t('Too many people are waiting. Try again in a moment.')
			: code === 4403 || code === 4400
				? t('The link service refused this.')
				: t('The link service cannot be reached. Check the internet connection.');

function connect(link: ShareLink, hello: unknown, onmessage: (m: Record<string, unknown>) => void, onclose: (code: number) => void): WebSocket {
	const socket = new WebSocket(serviceUrl(link.room));
	socket.onopen = () => socket.send(JSON.stringify(hello));
	socket.onmessage = (event) => {
		try {
			onmessage(JSON.parse(String(event.data)) as Record<string, unknown>);
		} catch {
			socket.close();
		}
	};
	socket.onclose = (event) => onclose(event.code);
	return socket;
}

/** The host's side of a link: every guest that comes gets a line. */
export class HostSignal {
	#socket: WebSocket | undefined;
	#lines = new Map<number, Line>();
	#secret = crypto.randomUUID() + crypto.randomUUID();
	#over = false;
	#retry: ReturnType<typeof setTimeout> | undefined;
	#until = 0;

	constructor(
		private readonly link: ShareLink,
		private readonly minutes: number,
		private readonly on: { guest(n: number, line: Line): void; gone(n: number): void; ended(): void }
	) {}

	/** Until when people can join. */
	start(): Promise<number> {
		return new Promise((resolve, reject) => {
			this.#connect(
				(left) => {
					this.#until = Date.now() + left;
					resolve(this.#until);
				},
				(code) => reject(new Error(reason(code)))
			);
		});
	}

	#connect(ready: (left: number) => void, failed: (code: number) => void): void {
		let open = false;
		this.#socket = connect(
			this.link,
			{ t: 'host', secret: this.#secret, minutes: this.minutes },
			(m) => {
				if (m.t === 'ok') {
					open = true;
					ready(Number(m.left));
				} else if (m.t === 'msg' && typeof m.from === 'number' && typeof m.d === 'string') void this.#message(m.from, m.d);
				else if (m.t === 'gone' && typeof m.from === 'number') {
					this.#lines.get(m.from)?.fail(new Error(t('They left')));
					this.#lines.delete(m.from);
					this.on.gone(m.from);
				}
			},
			(code) => {
				if (this.#over) return;
				if (!open && !this.#until) return failed(code);
				// A short interruption: the link still belongs to who has its secret.
				if (Date.now() < this.#until && code < 4000) this.#retry = setTimeout(() => this.#connect(() => undefined, () => undefined), 3000);
				else this.on.ended();
			}
		);
	}

	#sealers = new Map<number, Promise<Line>>();
	async #message(n: number, sealed: string): Promise<void> {
		let line = this.#sealers.get(n);
		if (!line) {
			line = Sealer.fromLink(this.link.key, 'host').then((sealer) => {
				const made = new Line(sealer, (d) => this.#send({ t: 'msg', to: n, d }));
				this.#lines.set(n, made);
				this.on.guest(n, made);
				return made;
			});
			this.#sealers.set(n, line);
		}
		(await line).push(sealed);
	}

	#send(message: unknown): void {
		if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
	}

	drop(n: number): void {
		this.#send({ t: 'drop', to: n });
	}

	/** The link stops working at once. */
	end(): void {
		this.#over = true;
		clearTimeout(this.#retry);
		this.#send({ t: 'end' });
		this.#socket?.close();
		for (const line of this.#lines.values()) line.fail(new Error(t('The link was ended')));
	}
}

/** The guest's side of a link. */
export async function guestLine(link: ShareLink): Promise<{ line: Line; close(): void }> {
	let socket: WebSocket | undefined;
	const line = new Line(await Sealer.fromLink(link.key, 'guest'), (d) => socket?.send(JSON.stringify({ t: 'msg', d })));
	await new Promise<void>((resolve, reject) => {
		socket = connect(
			link,
			{ t: 'guest' },
			(m) => {
				if (m.t === 'ok') resolve();
				else if (m.t === 'msg' && typeof m.d === 'string') line.push(m.d);
			},
			(code) => {
				const error = new Error(code === 1000 ? t('The host closed the link') : reason(code));
				reject(error);
				line.fail(error);
			}
		);
	});
	return { line, close: () => socket?.close() };
}
