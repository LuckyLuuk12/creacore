import { describe, expect, it } from 'vitest';
import { checkIdentity, newIdentity, Sealer, signIdentity } from './crypto';
import { formatLink, newLink, parseLink, type ShareLink } from './link';
import { cleanName, cleanPicture, canRun } from './protocol';
import { nameMatches, SharedFolder } from './shared-folder';
import { Line, meet } from './signal';

/** Two lines that are connected; `between` sees, and can change, what is passed on. */
async function lines(link: ShareLink, between = (sealed: string, _from: 'host' | 'guest') => sealed) {
	const host: Line = new Line(await Sealer.fromLink(link.key, 'host'), (d) => guest.push(between(d, 'host')));
	const guest: Line = new Line(await Sealer.fromLink(link.key, 'guest'), (d) => host.push(between(d, 'guest')));
	return { host, guest };
}

describe('meeting through a link', () => {
	it('shows both the same code, and tells who the other is', async () => {
		const link = newLink();
		const seen: string[] = [];
		const { host, guest } = await lines(link, (d) => (seen.push(d), d));
		const [hostKeys, guestKeys] = await Promise.all([newIdentity(), newIdentity()]);
		const [h, g] = await Promise.all([meet('host', host, link, hostKeys, { name: 'Ada' }), meet('guest', guest, link, guestKeys, { name: 'Grace\u202e' })]);
		expect(h.code).toMatch(/^\d{6}$/);
		expect(g.code).toBe(h.code);
		expect([h.profile.name, g.profile.name]).toEqual(['Grace', 'Ada']);
		expect([h.id, g.id]).toEqual([(await signIdentity(guestKeys, 'guest', h.transcript)).id, (await signIdentity(hostKeys, 'host', h.transcript)).id]);
		// The link service sees nothing of it.
		expect(seen.map((d) => atob(d.replaceAll('-', '+').replaceAll('_', '/'))).join()).not.toMatch(/Ada|Grace|name/);
		await host.send({ sdp: 'address' });
		expect(await guest.receive()).toEqual({ sdp: 'address' });
	});

	it('shows other codes when somebody with the link is in between', async () => {
		const link = newLink();
		const [a, b] = [await lines(link), await lines(link)];
		const keys = await newIdentity();
		const [h, , , g] = await Promise.all([
			meet('host', a.host, link, keys, { name: 'Ada' }),
			meet('guest', a.guest, link, keys, { name: 'Grace' }),
			meet('host', b.host, link, keys, { name: 'Ada' }),
			meet('guest', b.guest, link, keys, { name: 'Grace' })
		]);
		expect(h.code).not.toBe(g.code);
	});

	it('stops when a message was changed, repeated or sealed with another key', async () => {
		const link = newLink();
		const own = await Sealer.fromLink(link.key, 'host');
		const [first, second] = [await own.seal({ a: 1 }), await own.seal({ a: 2 })];
		const reader = async () => Sealer.fromLink(link.key, 'guest');
		expect(await (await reader()).open(first)).toEqual({ a: 1 });
		await expect((await reader()).open(second)).rejects.toThrow();
		await expect((await reader()).open(`${first.slice(0, -4)}AAAA`)).rejects.toThrow();
		await expect((await Sealer.fromLink(newLink().key, 'guest')).open(first)).rejects.toThrow();
		const again = await reader();
		await again.open(first);
		await expect(again.open(first)).rejects.toThrow();
	});

	it('refuses a guest that shows another key than it committed to', async () => {
		const link = newLink();
		const { host, guest } = await lines(link);
		const meeting = meet('host', host, link, await newIdentity(), { name: 'Ada' });
		await guest.send({ v: 1, commit: 'A'.repeat(43) });
		await guest.receive();
		await guest.send({ pub: 'A'.repeat(87), nonce: 'A'.repeat(22) });
		await expect(meeting).rejects.toThrow('changed its key');
	});

	it('knows a device only when it can prove it', async () => {
		const [keys, transcript] = [await newIdentity(), new Uint8Array(32)];
		const proof = await signIdentity(keys, 'guest', transcript);
		expect(await checkIdentity(proof, 'guest', transcript)).toBe(proof.id);
		expect(await checkIdentity(proof, 'host', transcript)).toBeUndefined();
		expect(await checkIdentity(proof, 'guest', new Uint8Array(32).fill(1))).toBeUndefined();
		expect(await checkIdentity({ ...proof, id: (await signIdentity(await newIdentity(), 'guest', transcript)).id }, 'guest', transcript)).toBeUndefined();
	});
});

describe('what comes from others', () => {
	it('reads links', () => {
		const link = newLink();
		expect(parseLink(` ${formatLink(link)}\n`)).toEqual(link);
		expect([parseLink('https://creacore.kablan.nl/site/join'), parseLink('#abc.def'), parseLink('')]).toEqual([undefined, undefined, undefined]);
	});

	it('cleans names and pictures', () => {
		expect(cleanName('  Ada\u0000\u202e \n Lovelace\u200b ')).toBe('Ada Lovelace');
		expect([...cleanName('x'.repeat(100))]).toHaveLength(32);
		expect([cleanName(5), cleanName('\u200b')]).toEqual(['Guest', 'Guest']);
		expect(cleanPicture('data:image/png;base64,AAAA')).toBeDefined();
		for (const bad of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', `data:image/png;base64,${'A'.repeat(30_000)}`, 'data:image/png;base64,AA" onerror="x']) expect(cleanPicture(bad)).toBeUndefined();
	});

	it('hides files by name', async () => {
		for (const [pattern, name, fits] of [['.env*', '.env.local', true], ['*.PEM', 'my.pem', true], ['a*b*c', 'a1b2c', true], ['a*b*c', 'a1c', false], ['ab*ba', 'aba', false], ['', 'x', false], ['*', 'x', true]] as const) expect(nameMatches(pattern, name)).toBe(fits);
		const folder = new SharedFolder({ root: '/web/a', hidden: ['.env*'] });
		expect(['src/a.ts', '.env', 'x/.ENV.local/y', '.git/config', 'a/.GIT'].map((p) => folder.shows(p))).toEqual([true, false, false, false, false]);
		for (const path of ['../b', 'a/../../b', 'a\\b', '.git/config', '']) await expect(folder.check(path)).rejects.toThrow();
		const one = new SharedFolder({ root: '/web/a', only: 'a.txt', hidden: [] });
		expect(['a.txt', 'b.txt', 'sub/a.txt'].map((p) => one.shows(p))).toEqual([true, false, false]);
	});

	it('points out files that can run something', () => {
		expect(['package.json', 'src/a.py', '.vscode/tasks.json', 'vite.config.ts', 'readme.md', 'a.png'].map(canRun)).toEqual([true, true, true, true, false, false]);
	});
});
