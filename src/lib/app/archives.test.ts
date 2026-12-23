import { expect, it } from 'vitest';
import type { Application } from './application.svelte';
import { isInsideArchive, isLockedInArchive } from './archives';

it('knows what is in an archive', () => {
	const app = (change?: boolean) => ({ settings: { get: (key: string) => (key === 'explorer.changeArchives' ? change : undefined) } }) as unknown as Application;
	expect(isInsideArchive(app(), 'C:\\work\\lib.jar/com/Main.java')).toBe(true);
	expect(isInsideArchive(app(), '/a/b.tar.gz/c.txt')).toBe(true);
	expect(isInsideArchive(app(), '/a/b.gz/c.txt')).toBe(false);
	expect(isInsideArchive(app(), '/a/.zip/c.txt')).toBe(false);
	expect(isInsideArchive(app(), '/a/b.zip')).toBe(false);
	expect(isLockedInArchive(app(), '/a/b.zip/c')).toBe(false);
	expect(isLockedInArchive(app(false), '/a/b.zip/c')).toBe(true);
	for (const name of ['b.tar', 'b.tar.xz', 'b.tgz', 'b.7z', 'b.rar']) expect(isLockedInArchive(app(), `/a/${name}/c`), name).toBe(true);
});
