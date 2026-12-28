import { describe, expect, it } from 'vitest';
import { Closed, GRACE, Room, type RoomRecord, type RoomSocket } from './room';

const SECRET = 's'.repeat(43);

function setup() {
	let record: RoomRecord | undefined;
	let time = 1_000_000;
	let alarm = 0;
	let sockets: (RoomSocket & { got: Record<string, unknown>[]; code?: number })[] = [];
	const room = new Room({
		read: async () => record && { ...record },
		write: async (r) => void (record = r && { ...r }),
		sockets: () => sockets,
		wake: async (at) => void (alarm = at),
		now: () => time
	});
	const connect = async (hello: unknown) => {
		const socket = {
			who: { count: 0 } as RoomSocket['who'],
			got: [] as Record<string, unknown>[],
			code: undefined as number | undefined,
			send(text: string) {
				this.got.push(JSON.parse(text) as Record<string, unknown>);
			},
			close(code: number) {
				if (this.code !== undefined) return;
				this.code = code;
				sockets = sockets.filter((s) => s !== this);
				room.closed(this);
			}
		};
		sockets.push(socket);
		await room.opened();
		await room.message(socket, JSON.stringify(hello));
		return socket;
	};
	return { room, connect, pass: (ms: number) => (time += ms), alarm: () => alarm, record: () => record };
}
const host = { t: 'host', secret: SECRET, minutes: 5 };

describe('a share link', () => {
	it('passes messages between the host and each guest', async () => {
		const { room, connect } = setup();
		const h = await connect(host);
		const [a, b] = [await connect({ t: 'guest' }), await connect({ t: 'guest' })];
		await room.message(a, JSON.stringify({ t: 'msg', d: 'from a' }));
		await room.message(h, JSON.stringify({ t: 'msg', to: 2, d: 'to b' }));
		expect(h.got.at(-1)).toEqual({ t: 'msg', from: 1, d: 'from a' });
		expect(b.got.at(-1)).toEqual({ t: 'msg', d: 'to b' });
		expect(a.got).toHaveLength(1);
	});

	it('stores no messages and no secret', async () => {
		const { room, connect, record } = setup();
		await connect(host);
		const g = await connect({ t: 'guest' });
		await room.message(g, JSON.stringify({ t: 'msg', d: 'address' }));
		expect(Object.keys(record()!)).toEqual(['secret', 'expiresAt', 'guests']);
		expect(JSON.stringify(record())).not.toMatch(/address|ssss/);
	});

	it('only its host can take it over or end it', async () => {
		const { room, connect, record } = setup();
		const h = await connect(host);
		expect((await connect({ ...host, secret: 'x'.repeat(43) })).code).toBe(Closed.taken);
		const g = await connect({ t: 'guest' });
		await room.message(g, JSON.stringify({ t: 'end' }));
		expect(record()).toBeDefined();
		const again = await connect(host);
		expect([h.code, again.code]).toEqual([1000, undefined]);
		await room.message(again, JSON.stringify({ t: 'end' }));
		expect([record(), g.code]).toEqual([undefined, 1000]);
	});

	it('ends in time, but not for who already asked', async () => {
		const { room, connect, pass, alarm } = setup();
		const h = await connect({ ...host, minutes: 999 });
		const early = await connect({ t: 'guest' });
		pass(15 * 60_000);
		expect((await connect({ t: 'guest' })).code).toBe(Closed.gone);
		await room.message(h, JSON.stringify({ t: 'msg', to: 1, d: 'come in' }));
		expect(early.got.at(-1)).toEqual({ t: 'msg', d: 'come in' });
		pass(GRACE);
		expect(alarm()).toBe(1_000_000 + 15 * 60_000 + GRACE);
		await room.alarm();
		expect([h.code, early.code]).toEqual([Closed.expired, Closed.expired]);
	});

	it('refuses what is too much or makes no sense', async () => {
		const { room, connect } = setup();
		expect((await connect({ t: 'guest' })).code).toBe(Closed.gone);
		expect((await connect({ t: 'host', secret: 'short' })).code).toBe(Closed.bad);
		await connect(host);
		const guests = [];
		for (let i = 0; i < 9; i++) guests.push(await connect({ t: 'guest' }));
		expect(guests.map((g) => g.code).filter(Boolean)).toEqual([Closed.busy]);
		for (let i = 0; i < 21; i++) await room.message(guests[0]!, JSON.stringify({ t: 'msg', d: 'x' }));
		expect(guests[0]!.code).toBe(Closed.busy);
		await room.message(guests[1]!, 'x'.repeat(70_000));
		expect(guests[1]!.code).toBe(Closed.bad);
	});
});
