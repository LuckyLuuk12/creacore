import { beforeEach, describe, expect, it, vi } from 'vitest';

/** In-memory stand-ins for the browser's file system handles (origin private file system). */
class FakeFile {
	readonly kind = 'file';
	bytes = new Uint8Array();
	modified = 1_700_000_000_000;
	constructor(readonly name: string) {}
	async getFile() {
		return new File([this.bytes], this.name, { lastModified: this.modified });
	}
	async createWritable() {
		const chunks: Uint8Array[] = [];
		return {
			write: async (data: Uint8Array) => void chunks.push(new Uint8Array(data)),
			close: async () => {
				this.bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
				let at = 0;
				for (const c of chunks) {
					this.bytes.set(c, at);
					at += c.length;
				}
			}
		};
	}
	async isSameEntry(other: unknown) {
		return other === this;
	}
}

class FakeDir {
	readonly kind = 'directory';
	children = new Map<string, FakeDir | FakeFile>();
	constructor(readonly name: string) {}
	async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
		const found = this.children.get(name);
		if (found instanceof FakeDir) return found;
		if (found) throw new DOMException('file', 'TypeMismatchError');
		if (!options.create) throw new DOMException('missing', 'NotFoundError');
		const dir = new FakeDir(name);
		this.children.set(name, dir);
		return dir;
	}
	async getFileHandle(name: string, options: { create?: boolean } = {}) {
		const found = this.children.get(name);
		if (found instanceof FakeFile) return found;
		if (found) throw new DOMException('folder', 'TypeMismatchError');
		if (!options.create) throw new DOMException('missing', 'NotFoundError');
		const file = new FakeFile(name);
		this.children.set(name, file);
		return file;
	}
	async removeEntry(name: string) {
		if (!this.children.delete(name)) throw new DOMException('missing', 'NotFoundError');
	}
	async *values() {
		yield* this.children.values();
	}
	async isSameEntry(other: unknown) {
		return other === this;
	}
}

let opfs: FakeDir;

beforeEach(() => {
	vi.resetModules();
	opfs = new FakeDir('');
	vi.stubGlobal('navigator', { storage: { getDirectory: async () => opfs, persist: async () => true } });
	vi.stubGlobal('queueMicrotask', (fn: () => void) => fn());
});

const load = () => import('./web-fs');
const text = (s: string) => new TextEncoder().encode(s);
const read = async (fs: Awaited<ReturnType<typeof load>>, path: string) => new TextDecoder().decode(await fs.readBytes(path));

describe('web file system', () => {
	it('tells its paths apart from others', async () => {
		const fs = await load();
		expect(fs.isWebPath('/Browser Storage')).toBe(true);
		expect(fs.isWebPath('/Browser Storage/a.txt')).toBe(true);
		expect(fs.isWebPath('/@folder/site/index.html')).toBe(true);
		expect(fs.isWebPath('/Browser Storage2')).toBe(false);
		expect(fs.isWebPath('C:\\work')).toBe(false);
		expect(fs.isWebPath('/@device/abc')).toBe(false);
	});

	it('does not put a folder into itself', async () => {
		const fs = await load();
		await fs.writeBytes('/Browser Storage/a/x.txt', text('x'));
		await expect(fs.rename('/Browser Storage/a', '/Browser Storage/a/b')).rejects.toBeTruthy();
		await expect(fs.copy('/Browser Storage/a', '/Browser Storage/a/b')).rejects.toBeTruthy();
		expect(await read(fs, '/Browser Storage/a/x.txt')).toBe('x');
	});

	it('writes, lists, reads and stats files in browser storage', async () => {
		const fs = await load();
		await fs.writeBytes('/Browser Storage/notes/today.md', text('# Today'));
		expect(await read(fs, '/Browser Storage/notes/today.md')).toBe('# Today');
		expect(new TextDecoder().decode(await fs.readBytes('/Browser Storage/notes/today.md', 3))).toBe('# T');
		const entries = await fs.list('/Browser Storage');
		expect(entries).toEqual([{ name: 'notes', path: '/Browser Storage/notes', isDir: true, isSymlink: false, size: 0 }]);
		expect(await fs.stat('/Browser Storage/notes/today.md')).toMatchObject({ isDir: false, size: 7, modified: 1_700_000_000_000 });
		expect(await fs.stat('/Browser Storage/missing.md')).toBeNull();
	});

	it('hides dot files and excluded names unless asked', async () => {
		const fs = await load();
		await fs.writeBytes('/Browser Storage/.env', text('x'));
		await fs.writeBytes('/Browser Storage/node_modules/a.js', text('x'));
		await fs.writeBytes('/Browser Storage/a.txt', text('x'));
		const names = async (o: object) => (await fs.list('/Browser Storage', o)).map((e) => e.name).sort();
		expect(await names({ showHidden: false, exclude: ['node_modules'] })).toEqual(['a.txt']);
		expect(await names({ showHidden: true })).toEqual(['.env', 'a.txt', 'node_modules']);
		expect((await fs.listFiles('/Browser Storage', { showHidden: true })).files).toEqual(['.env', 'a.txt', 'node_modules/a.js']);
	});

	it('marks empty and single-child folders for compact folders', async () => {
		const fs = await load();
		await fs.create('/Browser Storage/empty', true);
		await fs.writeBytes('/Browser Storage/src/lib/index.ts', text(''));
		const entries = await fs.list('/Browser Storage', { lookahead: true });
		expect(entries.find((e) => e.name === 'empty')?.empty).toBe(true);
		const src = entries.find((e) => e.name === 'src');
		expect(src?.onlyChild?.path).toBe('/Browser Storage/src/lib');
		expect(src?.onlyChild?.onlyChild?.path).toBe('/Browser Storage/src/lib/index.ts');
	});

	it('refuses to create what exists and to leave its folder', async () => {
		const fs = await load();
		await fs.create('/Browser Storage/a.txt', false);
		await expect(fs.create('/Browser Storage/a.txt', false)).rejects.toMatchObject({ kind: 'invalidArgument' });
		await expect(fs.readBytes('/Browser Storage/../x')).rejects.toMatchObject({ kind: 'invalidArgument' });
		await expect(fs.readBytes('/Browser Storage/nope.txt')).rejects.toMatchObject({ kind: 'notFound' });
	});

	it('copies to a free "copy" name and renames across folders', async () => {
		const fs = await load();
		await fs.writeBytes('/Browser Storage/a.txt', text('A'));
		expect(await fs.copy('/Browser Storage/a.txt', '/Browser Storage/a.txt')).toBe('/Browser Storage/a copy.txt');
		expect(await fs.copy('/Browser Storage/a.txt', '/Browser Storage/a.txt')).toBe('/Browser Storage/a copy 2.txt');
		await fs.rename('/Browser Storage/a copy.txt', '/Browser Storage/moved/b.txt');
		expect(await read(fs, '/Browser Storage/moved/b.txt')).toBe('A');
		expect(await fs.stat('/Browser Storage/a copy.txt')).toBeNull();
		await expect(fs.rename('/Browser Storage/a.txt', '/Browser Storage/moved/b.txt')).rejects.toMatchObject({ kind: 'invalidArgument' });
	});

	it('renames folders with their contents and changes only the case of a name', async () => {
		const fs = await load();
		await fs.writeBytes('/Browser Storage/old/deep/x.txt', text('X'));
		await fs.rename('/Browser Storage/old', '/Browser Storage/new');
		expect(await read(fs, '/Browser Storage/new/deep/x.txt')).toBe('X');
		expect(await fs.stat('/Browser Storage/old')).toBeNull();
		await fs.rename('/Browser Storage/new/deep/x.txt', '/Browser Storage/new/deep/X.txt');
		expect((await fs.list('/Browser Storage/new/deep')).map((e) => e.name)).toEqual(['X.txt']);
	});

	it('deletes files and folders, and imports without overwriting', async () => {
		const fs = await load();
		expect(await fs.importBytes(text('1'), 'photo.png')).toBe('/Browser Storage/Uploads/photo.png');
		expect(await fs.importBytes(text('2'), 'photo.png')).toBe('/Browser Storage/Uploads/photo copy.png');
		await fs.remove(['/Browser Storage/Uploads']);
		expect(await fs.stat('/Browser Storage/Uploads')).toBeNull();
		await expect(fs.remove(['/Browser Storage'])).rejects.toMatchObject({ kind: 'invalidArgument' });
	});

	it('reports changes to watchers of the folder', async () => {
		const fs = await load();
		const seen: string[][] = [];
		const stop = fs.watch('/Browser Storage', (folders) => seen.push(folders));
		await fs.create('/Browser Storage/a.txt', false);
		stop();
		await fs.create('/Browser Storage/b.txt', false);
		expect(seen).toEqual([['/Browser Storage/a.txt', '/Browser Storage']]);
	});
});
