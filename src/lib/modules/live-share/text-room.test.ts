import { ChangeSet, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import type { LiveView } from '#lib/modules/text-files/model.svelte.ts';
import { TextPeer } from './text-peer';
import { TextRoom, type WireUpdate } from './text-room';

/** A code editor: it only knows the changes it is told about. */
class View implements LiveView {
	doc: Text;
	constructor(text: string) {
		this.doc = Text.of(text.split('\n'));
	}
	text = () => this.doc.toString();
	apply(changes: ChangeSet) {
		this.doc = changes.apply(this.doc);
	}
	type(peer: TextPeer, from: number, to: number, insert: string) {
		const changes = ChangeSet.of({ from, to, insert }, this.doc.length);
		this.doc = changes.apply(this.doc);
		peer.edit(changes, this);
	}
}

/** A room and peers whose messages arrive when `step` is called. */
function session(names: string[], text: string) {
	const room = new TextRoom(text);
	const toRoom: (() => void)[] = [];
	const inbox = new Map<string, WireUpdate[][]>(names.map((n) => [n, []]));
	const peers = names.map((me) => {
		const peer = new TextPeer({ me, version: 0, text, changed: () => {}, push: (version, changes) => toRoom.push(() => deliver(room.push(me, version, changes))) });
		const view = new View(text);
		peer.show(view);
		return { me, peer, view };
	});
	const deliver = (updates: WireUpdate[]) => inbox.forEach((list) => list.push(updates));
	const step = (pick: number) => {
		const waiting = [...(toRoom.length ? [() => toRoom.shift()!()] : []), ...peers.filter((p) => inbox.get(p.me)!.length).map((p) => () => p.peer.receive(inbox.get(p.me)!.shift()!))];
		waiting[pick % waiting.length]?.();
		return waiting.length > 0;
	};
	return { room, peers, step, deliver };
}

describe('editing one text together', () => {
	it('keeps edits made at the same time', () => {
		const { room, peers, step } = session(['a', 'b'], 'one two');
		peers[0]!.view.type(peers[0]!.peer, 0, 3, '1');
		peers[1]!.view.type(peers[1]!.peer, 7, 7, ' three');
		while (step(0));
		expect(room.doc.toString()).toBe('1 two three');
		expect(peers.map((p) => p.view.text())).toEqual(['1 two three', '1 two three']);
	});

	it('ends with the same text for everybody, whatever arrives when', () => {
		let seed = 7;
		const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
		for (let round = 0; round < 400; round++) {
			const { room, peers, step, deliver } = session(['a', 'b', 'c'], 'line 1\nline 2\nline 3');
			for (let i = 0; i < 80; i++) {
				const action = random(5);
				if (action < 2) {
					const { peer, view } = peers[random(3)]!;
					const from = random(view.doc.length + 1);
					view.type(peer, from, Math.min(view.doc.length, from + random(4)), ['x', 'yz', '\n', ''][random(4)]!);
				} else if (action === 2 && random(6) === 0) deliver(room.replace('disk', `${room.doc.toString()}!`));
				else step(random(4));
			}
			while (step(random(4)));
			const text = room.doc.toString();
			for (const { peer, view } of peers) {
				expect(peer.text).toBe(text);
				expect(view.text()).toBe(text);
				expect(peer.waiting).toBe(false);
			}
		}
	});

	it('refuses edits that do not fit, and stays as it was', () => {
		const room = new TextRoom('abc');
		const fine = ChangeSet.of({ from: 0, insert: 'x' }, 3).toJSON() as unknown;
		const bad = ChangeSet.of({ from: 0, insert: 'x' }, 99).toJSON() as unknown;
		for (const [version, changes] of [[0, [bad]], [0, [fine, bad]], [5, [fine]], [-1, [fine]], [0, ['nonsense']], [0, [[-3]]]] as const) expect(() => room.push('g', version, changes)).toThrow();
		expect([room.doc.toString(), room.version]).toEqual(['abc', 0]);
	});

	it('starts again from the text of the host', () => {
		const peer = new TextPeer({ me: 'a', version: 0, text: 'mine', changed: () => {}, push: () => {} });
		const view = new View('mine');
		peer.show(view);
		view.type(peer, 0, 0, 'not allowed ');
		peer.reset(4, 'theirs');
		expect([peer.text, view.text(), peer.waiting]).toEqual(['theirs', 'theirs', false]);
	});

	it('takes line breaks of any kind for the same', () => {
		const room = new TextRoom('a\r\nb');
		expect(room.replace('host', 'a\nb')).toEqual([]);
	});
});
