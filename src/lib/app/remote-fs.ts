/**
 * Files on another device, reached through device sync (docs/decisions/0043).
 * They have paths like `/@device/<id>/<shared folder>/<path inside it>`, so
 * folder windows and editors use them like local paths: the functions in
 * native-project.ts send these to the device instead of this file system.
 *
 * The other device decides what is allowed; this side only asks.
 */
import type { FsEntry } from './native-project';

export const DEVICE_ROOT = '/@device';
/** Pieces of a file per request (the other device reads at most 4 MiB at a time). */
const CHUNK = 4 * 1024 * 1024;

export interface RemotePath {
	device: string;
	/** Empty for the device itself (its list of shared folders). */
	share: string;
	/** Path inside the shared folder, with "/", without a leading "/". */
	rel: string;
}

export function isRemotePath(path: string): boolean {
	return path === DEVICE_ROOT || path.startsWith(`${DEVICE_ROOT}/`);
}

/** Files of the host of a Live Share session (docs/decisions/0073), which are only there as long as it lasts. */
export function isLivePath(path: string): boolean {
	return path.startsWith(`${DEVICE_ROOT}/live-`);
}

type Call = (device: string, method: string, params: Record<string, unknown>) => Promise<unknown>;
let liveCall: Call | undefined;

/** Set while this window is a guest of a Live Share session. */
export function setLiveCall(call: Call | undefined): void {
	liveCall = call;
}

export function deviceRoot(id: string): string {
	return `${DEVICE_ROOT}/${id}`;
}

export function parseRemotePath(path: string): RemotePath | undefined {
	if (!isRemotePath(path)) return undefined;
	const [device = '', share = '', ...rest] = path.slice(DEVICE_ROOT.length + 1).split('/').filter(Boolean);
	if (!device) return undefined;
	return { device, share, rel: rest.join('/') };
}

async function call<T>(device: string, method: string, params: Record<string, unknown>): Promise<T> {
	if (device.startsWith('live-')) {
		if (!liveCall) throw new Error('This Live Share session has ended.');
		return (await liveCall(device, method, params)) as T;
	}
	const { remoteCall } = await import('#lib/modules/sync/api.ts');
	return remoteCall<T>(device, method, params);
}

function need(path: string, what = 'a file in a shared folder'): RemotePath & { share: string } {
	const parsed = parseRemotePath(path);
	if (!parsed?.share) throw new Error(`Not ${what}: ${path}`);
	return parsed;
}

interface RemoteEntry {
	name: string;
	isDir: boolean;
	size: number;
	modified?: number;
}

const toEntry = (folder: string, e: RemoteEntry): FsEntry => ({
	name: e.name,
	path: `${folder.replace(/\/+$/, '')}/${e.name}`,
	isDir: e.isDir,
	isSymlink: false,
	size: e.size,
	modified: e.modified ?? undefined
});

export async function remoteList(path: string, showHidden = false): Promise<FsEntry[]> {
	const p = parseRemotePath(path);
	if (!p) throw new Error(`Not a device path: ${path}`);
	if (!p.share) {
		const shares = await call<string[]>(p.device, 'fs.shares', {});
		return shares.map((name) => ({ name, path: `${deviceRoot(p.device)}/${name}`, isDir: true, isSymlink: false, size: 0 }));
	}
	const entries = await call<RemoteEntry[]>(p.device, 'fs.list', { share: p.share, path: p.rel, showHidden });
	// A name is one step in a path; a device that sends more than that is up to something.
	return entries.filter((e) => typeof e?.name === 'string' && e.name && !/[\\/]|^\.\.?$/.test(e.name)).map((e) => toEntry(path, e));
}

export async function remoteStat(path: string): Promise<FsEntry | null> {
	const p = parseRemotePath(path);
	if (!p) return null;
	if (!p.share) return { name: p.device, path, isDir: true, isSymlink: false, size: 0 };
	const entry = await call<RemoteEntry | null>(p.device, 'fs.stat', { share: p.share, path: p.rel });
	return entry ? { ...toEntry(path, entry), path } : null;
}

function fromBase64(text: string): Uint8Array {
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

export function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

/** The whole file (or `limit` bytes from `start`), read in pieces. */
export async function remoteReadBytes(path: string, limit = Infinity, start = 0): Promise<ArrayBuffer> {
	const p = need(path);
	const parts: Uint8Array[] = [];
	let offset = 0;
	while (offset < limit) {
		const length = Math.min(CHUNK, limit - offset);
		const { data } = await call<{ data: string }>(p.device, 'fs.read', { share: p.share, path: p.rel, offset: start + offset, length });
		const part = fromBase64(data);
		parts.push(part);
		offset += part.length;
		if (part.length < length) break;
	}
	const out = new Uint8Array(offset);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out.buffer;
}

/** Writes in pieces; the other device puts the file in place after the last one. */
export async function remoteWriteBytes(path: string, bytes: Uint8Array): Promise<void> {
	const p = need(path);
	let offset = 0;
	do {
		const part = bytes.subarray(offset, offset + CHUNK);
		const last = offset + part.length >= bytes.length;
		await call(p.device, 'fs.write', { share: p.share, path: p.rel, data: toBase64(part), first: offset === 0, last });
		offset += part.length;
	} while (offset < bytes.length);
}

export async function remoteCreate(path: string, dir: boolean): Promise<void> {
	const p = need(path);
	if (dir) await call(p.device, 'fs.mkdir', { share: p.share, path: p.rel });
	else await remoteWriteBytes(path, new Uint8Array());
}

export async function remoteRename(from: string, to: string): Promise<void> {
	const a = need(from);
	const b = need(to);
	if (a.device !== b.device || a.share !== b.share) throw new Error('Items can only be moved within the same shared folder.');
	await call(a.device, 'fs.rename', { share: a.share, from: a.rel, to: b.rel });
}

export async function remoteDelete(paths: string[]): Promise<void> {
	const groups = new Map<string, { device: string; share: string; rels: string[] }>();
	for (const path of paths) {
		const p = need(path);
		const key = `${p.device}/${p.share}`;
		const group = groups.get(key) ?? { device: p.device, share: p.share, rels: [] };
		group.rels.push(p.rel);
		groups.set(key, group);
	}
	for (const g of groups.values()) await call(g.device, 'fs.delete', { share: g.share, paths: g.rels });
}

export const remoteUnsupported = (what: string) => new Error(`${what} is not available for files on another device.`);
