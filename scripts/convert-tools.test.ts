import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readManifest, splitTools, type ToolDefinition } from './convert-tools.ts';

const tool: ToolDefinition = { id: 'demo', label: 'Demo', description: '', handlers: ['demo'], files: [/^assets\/big-[^/]*\.wasm$/, /^external\/demo\//] };

describe('splitTools', () => {
	let folder: string;
	const build = (name: string, wasm: string) => {
		const out = join(folder, name);
		mkdirSync(join(out, 'assets'), { recursive: true });
		mkdirSync(join(out, 'external/demo/fonts'), { recursive: true });
		writeFileSync(join(out, 'index.html'), 'page');
		writeFileSync(join(out, 'assets', wasm), 'wasm');
		writeFileSync(join(out, 'external/demo/fonts/a.otf'), 'font');
		return out;
	};
	beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), 'creacore-tools-'))));
	afterEach(() => rmSync(folder, { recursive: true, force: true }));

	it('moves the files out of the build and describes them', async () => {
		const out = build('a', 'big-1.wasm');
		const optional = join(folder, 'optional');
		const manifest = await splitTools(out, optional, [tool]);
		expect(existsSync(join(out, 'index.html'))).toBe(true);
		expect(existsSync(join(out, 'assets/big-1.wasm'))).toBe(false);
		expect(existsSync(join(optional, 'files/external/demo/fonts/a.otf'))).toBe(true);
		expect(readManifest(out)).toEqual(manifest);
		const entry = manifest.tools[0]!;
		expect(entry.files.map((f) => f.path).sort()).toEqual(['assets/big-1.wasm', 'external/demo/fonts/a.otf']);
		expect(entry.size).toBe(8);
		const zip = readFileSync(join(optional, entry.asset));
		expect(zip.length).toBe(entry.download);
		// Entries carry the checksum of their contents as name (src-tauri/src/convert_tools.rs reads them).
		for (const file of entry.files) expect(zip.includes(file.sha256)).toBe(true);
	});

	it('names the download after its contents, not after the names in the build', async () => {
		const first = await splitTools(build('a', 'big-1.wasm'), join(folder, 'x'), [tool]);
		const second = await splitTools(build('b', 'big-2.wasm'), join(folder, 'y'), [tool]);
		expect(second.tools[0]!.asset).toBe(first.tools[0]!.asset);
	});

	it('says so when a tool has no files any more', async () => {
		const out = build('a', 'renamed.wasm');
		await expect(splitTools(out, join(folder, 'x'), [tool])).rejects.toThrow('p2r3/convert changed');
	});
});
