import { isTauri } from '#lib/core/platform/platform.ts';
import { unzip } from './unzip';

/**
 * Open VSX and the installed extensions. The desktop app goes through the
 * native side (downloads, unpacking into the data folder); the browser
 * preview asks Open VSX directly and keeps installs in memory.
 */

export const REGISTRY = 'https://open-vsx.org';

export interface RegistryExtension {
	namespace: string;
	name: string;
	version: string;
	displayName?: string;
	description?: string;
	downloadCount?: number;
	averageRating?: number;
	verified?: boolean;
	deprecated?: boolean;
	files: { download?: string; icon?: string; readme?: string; changelog?: string; manifest?: string; license?: string };
}

export interface RegistryDetails extends RegistryExtension {
	categories?: string[];
	tags?: string[];
	license?: string;
	repository?: string;
	homepage?: string;
	timestamp?: string;
	namespaceDisplayName?: string;
	allVersions?: Record<string, string>;
}

export interface SearchResult {
	offset: number;
	totalSize: number;
	extensions: RegistryExtension[];
}

export type SortBy = 'relevance' | 'downloads' | 'rating' | 'date';

/** A VS Code extension manifest (package.json); only what CreaCore reads. */
export interface ExtensionManifest {
	publisher: string;
	name: string;
	version: string;
	displayName?: string;
	description?: string;
	icon?: string;
	main?: string;
	browser?: string;
	engines?: { vscode?: string };
	activationEvents?: string[];
	contributes?: Record<string, unknown>;
	extensionDependencies?: string[];
	extensionPack?: string[];
	categories?: string[];
}

export interface InstalledExtension {
	/** `publisher.name`, lower-cased. */
	id: string;
	path: string;
	manifest: ExtensionManifest;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args);
}

const encode = encodeURIComponent;

async function fetchJson<T>(url: string): Promise<T> {
	const response = await fetch(url);
	if (response.status === 404) throw new Error('not found on Open VSX');
	if (!response.ok) throw new Error(`Open VSX answered ${response.status}`);
	return (await response.json()) as T;
}

const SORT = { relevance: 'relevance', downloads: 'downloadCount', rating: 'rating', date: 'timestamp' } as const;

export function search(query: string, options: { offset?: number; size?: number; sort?: SortBy; category?: string } = {}): Promise<SearchResult> {
	const { offset = 0, size = 30, sort = 'relevance', category } = options;
	if (isTauri()) return invoke('extensions_search', { query, category, offset, size, sort });
	let url = `${REGISTRY}/api/-/search?query=${encode(query)}&offset=${offset}&size=${size}&sortBy=${SORT[sort]}&sortOrder=desc`;
	if (category) url += `&category=${encode(category)}`;
	return fetchJson(url);
}

/** `namespace.name` in lower case, as installed extensions are named. */
export const keyOf = (e: { namespace: string; name: string }) => `${e.namespace}.${e.name}`.toLowerCase();

/** A list with the next page added. The order can change between two pages, so an extension may come again. */
export function withPage(known: readonly RegistryExtension[], page: readonly RegistryExtension[]): RegistryExtension[] {
	const seen = new Set(known.map(keyOf));
	return [...known, ...page.filter((e) => !seen.has(keyOf(e)) && seen.add(keyOf(e)))];
}

export function details(namespace: string, name: string): Promise<RegistryDetails> {
	if (isTauri()) return invoke('extensions_details', { namespace, name });
	return fetchJson(`${REGISTRY}/api/${encode(namespace)}/${encode(name)}`);
}

export async function text(url: string): Promise<string> {
	if (isTauri()) return invoke('extensions_text', { url });
	if (!url.startsWith(`${REGISTRY}/`)) throw new Error('not an Open VSX address');
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Open VSX answered ${response.status}`);
	return response.text();
}

// ---- installed (the browser preview keeps them in memory) ------------------------

const memory = new Map<string, { manifest: ExtensionManifest; files: Map<string, Uint8Array> }>();

const idOf = (m: ExtensionManifest) => `${m.publisher}.${m.name}`.toLowerCase();

async function installBytes(bytes: Uint8Array): Promise<InstalledExtension> {
	const entries = await unzip(bytes);
	const files = new Map<string, Uint8Array>();
	for (const [name, data] of entries) if (name.startsWith('extension/')) files.set(name.slice('extension/'.length), data);
	const raw = files.get('package.json');
	if (!raw) throw new Error('the package has no extension/package.json');
	const manifest = JSON.parse(new TextDecoder().decode(raw)) as ExtensionManifest;
	const id = idOf(manifest);
	memory.set(id, { manifest, files });
	return { id, path: `/extensions/${id}`, manifest };
}

export async function install(namespace: string, name: string, version?: string): Promise<InstalledExtension> {
	if (isTauri()) return invoke('extensions_install', { namespace, name, version });
	const info = await details(namespace, name);
	if (!info.files.download) throw new Error(`${namespace}.${name} has no download`);
	const response = await fetch(info.files.download);
	if (!response.ok) throw new Error(`download failed (${response.status})`);
	return installBytes(new Uint8Array(await response.arrayBuffer()));
}

export async function installFile(path: string): Promise<InstalledExtension> {
	if (isTauri()) return invoke('extensions_install_file', { path });
	const { readBytes } = await import('#lib/app/native-project.ts');
	return installBytes(new Uint8Array(await readBytes(path)));
}

export async function list(): Promise<InstalledExtension[]> {
	if (isTauri()) return invoke('extensions_list');
	return [...memory].map(([id, e]) => ({ id, path: `/extensions/${id}`, manifest: e.manifest })).sort((a, b) => a.id.localeCompare(b.id));
}

export async function uninstall(id: string): Promise<void> {
	if (isTauri()) return invoke('extensions_uninstall', { id });
	memory.delete(id);
}

export async function readFile(id: string, path: string): Promise<Uint8Array> {
	const clean = path.replace(/^\.?[\\/]+/, '').replace(/\\/g, '/');
	if (isTauri()) return new Uint8Array(await invoke<ArrayBuffer>('extensions_read', { id, path: clean }));
	const bytes = memory.get(id)?.files.get(normalize(clean));
	if (!bytes) throw new Error(`${path} is not part of ${id}`);
	return bytes;
}

export async function readText(id: string, path: string): Promise<string> {
	return new TextDecoder().decode(await readFile(id, path));
}

/** "a/./b/../c" → "a/c". */
export function normalize(path: string): string {
	const out: string[] = [];
	for (const part of path.replace(/\\/g, '/').split('/')) {
		if (!part || part === '.') continue;
		if (part === '..') out.pop();
		else out.push(part);
	}
	return out.join('/');
}
