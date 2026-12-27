/**
 * The tools of the converter (p2r3/convert) that are not in the installer:
 * large ones, and ones antivirus programs may object to. The build script
 * takes their files out of the build and packs them; the app downloads a pack
 * when someone needs it and checks every file against the manifest it ships
 * with. See docs/decisions/0069.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zip } from '../src/lib/modules/resource-pack/zip.ts';

export interface ToolDefinition {
	id: string;
	label: string;
	description: string;
	/** Something to know before downloading it. */
	caution?: string;
	/** p2r3/convert's tools that need these files. */
	handlers: string[];
	/** The files, by path in the build. Each pattern has to match one. */
	files: RegExp[];
}

export interface ToolFile {
	path: string;
	size: number;
	sha256: string;
}

export interface ToolEntry extends Omit<ToolDefinition, 'files'> {
	/** File name of the download, named after its contents. */
	asset: string;
	/** Size of the download. */
	download: number;
	/** Size on disk. */
	size: number;
	files: ToolFile[];
}

export interface ToolManifest {
	tools: ToolEntry[];
}

/** File name of the manifest in the converter's build. */
export const MANIFEST = 'creacore-tools.json';

/** The programs p2r3/convert puts a page or script into: requirement and handler. */
export const STUBS = [
	{ requirement: 'htmltoexe', handler: 'htmlToExe' },
	{ requirement: 'battoexe', handler: 'batToExe' },
	{ requirement: 'shtoelf', handler: 'shToElf' }
];

export const TOOLS: ToolDefinition[] = [
	{
		id: 'programs',
		label: 'Program maker',
		description: 'Turns HTML pages and batch files into Windows programs (.exe), and shell scripts into Linux programs (.elf).',
		caution: 'Antivirus programs may block this download or the programs it makes, because few people use them. Only continue if you need such a program.',
		handlers: STUBS.map((s) => s.handler),
		files: [/^assets\/stub-[^/]*\.exe$/, /^assets\/stub-[^/]*\.elf$/]
	},
	{
		id: 'pandoc',
		label: 'Pandoc',
		description: 'Converts documents: Word, OpenDocument, Markdown, LaTeX, wikis, e-books and more.',
		handlers: ['pandoc'],
		files: [/^assets\/pandoc-[^/]*\.wasm$/]
	},
	{
		id: 'typst',
		label: 'Typst',
		description: 'Lays out documents as PDF or SVG.',
		handlers: ['typst'],
		files: [/^assets\/typst_ts_web_compiler[^/]*\.wasm$/, /^assets\/typst_ts_renderer[^/]*\.wasm$/, /^external\/typst\//]
	},
	{
		id: 'gopherjs',
		label: 'GopherJS',
		description: 'Turns Go source files into JavaScript.',
		handlers: ['gopherJs'],
		files: [/^external\/gopherjs\//]
	}
];

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** Every file below `root`, as paths with forward slashes. */
function filesIn(root: string, folder = ''): string[] {
	return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
		const path = folder ? `${folder}/${entry.name}` : entry.name;
		return entry.isDirectory() ? filesIn(root, path) : [path];
	});
}

/**
 * Moves the files of `tools` from the build in `out` to `optional`: one zip
 * per tool to publish, and the files themselves for the dev server. Entries
 * of a zip are named after their contents, because the names in the build
 * can differ between platforms. Writes the manifest into the build.
 */
export async function splitTools(out: string, optional: string, tools: ToolDefinition[]): Promise<ToolManifest> {
	rmSync(optional, { recursive: true, force: true });
	mkdirSync(optional, { recursive: true });
	const all = filesIn(out);
	const entries: ToolEntry[] = [];
	for (const { files: patterns, ...tool } of tools) {
		for (const pattern of patterns) if (!all.some((path) => pattern.test(path))) throw new Error(`No file of ${tool.label} matches ${pattern}: p2r3/convert changed.`);
		const contents = new Map<string, Uint8Array>();
		const files = all
			.filter((path) => patterns.some((pattern) => pattern.test(path)))
			.map((path): ToolFile => {
				const bytes = new Uint8Array(readFileSync(join(out, path)));
				const hash = sha256(bytes);
				contents.set(hash, bytes);
				const copy = join(optional, 'files', path);
				mkdirSync(join(copy, '..'), { recursive: true });
				writeFileSync(copy, bytes);
				rmSync(join(out, path));
				return { path, size: bytes.length, sha256: hash };
			});
		const asset = `${tool.id}-${sha256([...contents.keys()].sort().join('\n')).slice(0, 16)}.zip`;
		const packed = await zip([...contents].map(([name, bytes]) => ({ name, bytes: async () => bytes })));
		writeFileSync(join(optional, asset), new Uint8Array(await packed.arrayBuffer()));
		entries.push({ ...tool, asset, download: packed.size, size: files.reduce((sum, f) => sum + f.size, 0), files });
	}
	const manifest = { tools: entries };
	writeFileSync(join(out, MANIFEST), JSON.stringify(manifest));
	return manifest;
}

export function readManifest(out: string): ToolManifest | undefined {
	const file = join(out, MANIFEST);
	return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ToolManifest) : undefined;
}
