import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { unzip } from './unzip';

/** A zip file with one entry. */
function zip(name: string, contents: Uint8Array): Uint8Array {
	const data = deflateRawSync(contents);
	const title = Buffer.from(name);
	const local = Buffer.alloc(30);
	local.writeUInt32LE(0x04034b50, 0);
	local.writeUInt16LE(8, 8);
	local.writeUInt16LE(title.length, 26);
	const entry = Buffer.alloc(46);
	entry.writeUInt32LE(0x02014b50, 0);
	entry.writeUInt16LE(8, 10);
	entry.writeUInt32LE(data.length, 20);
	entry.writeUInt32LE(contents.length, 24);
	entry.writeUInt16LE(title.length, 28);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(1, 10);
	end.writeUInt32LE(46 + title.length, 12);
	end.writeUInt32LE(30 + title.length + data.length, 16);
	return new Uint8Array(Buffer.concat([local, title, data, entry, title, end]));
}

describe('unzip', () => {
	it('reads a compressed file', async () => {
		const files = await unzip(zip('a.txt', new TextEncoder().encode('hello')));
		expect(new TextDecoder().decode(files.get('a.txt'))).toBe('hello');
	});
	it('stops at a file that unpacks to too much', async () => {
		await expect(unzip(zip('zeros', new Uint8Array(1_000_000)), 100_000)).rejects.toThrow('more than can be unpacked');
	});
});
