/**
 * Sending files to a paired device: "Send to Device" and the backup of a
 * phone's photos (docs/decisions/0043). The other device's user agrees first,
 * and that device decides where the files go and under which names.
 */
import { t } from '#lib/i18n/index.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { listDir, readBytes, statPath, type FsEntry } from '#lib/app/native-project.ts';
import { isRemotePath, toBase64 } from '#lib/app/remote-fs.ts';
import { basename, extname } from '#lib/core/paths/paths.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { net, remoteCall, type PeerStatus, type SendResult } from './api';
import { sync } from './state.svelte';

/** The native side takes this many files per offer. */
export const MAX_FILES = 1000;
const PIECE = 1024 * 1024;
const CAMERA_FOLDER = '/storage/emulated/0/DCIM';
const PHOTO_TYPES = new Set(['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'dng', 'avif', 'mp4', 'mov', 'mkv', 'webm', '3gp']);

interface Progress {
	transfer: number;
	sent: number;
	total: number;
	file: string;
}

const text = (e: unknown) => String((e as { message?: string })?.message ?? e);

/** What to tell when it did not work, for the reasons people can do something about. */
export function sendError(error: unknown, device: string): string {
	const reason = text(error);
	return /unknown request: send\./.test(reason) ? t(`CreaCore on "${device}" is too old for this: update it there.`) : reason;
}

/** One line on how it went. */
export function outcome(result: SendResult, device: string): { severity: 'success' | 'warning' | 'info'; title: string } {
	const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
	if (!result.accepted) return { severity: 'info', title: `"${device}" did not accept the files` };
	if (result.cancelled) return { severity: 'info', title: `Stopped after ${files(result.sent)}` };
	if (result.failed.length) return { severity: 'warning', title: `${files(result.failed.length)} could not be sent to "${device}"` };
	if (!result.sent) return { severity: 'success', title: `"${device}" has all of them already` };
	return { severity: 'success', title: `${files(result.sent)} sent to "${device}"` };
}

/** The web version's side of a send: the same requests the native side makes. */
async function sendFromWeb(id: string, paths: string[], onProgress: (p: Omit<Progress, 'transfer'>) => void, signal: AbortSignal): Promise<SendResult> {
	const entries: FsEntry[] = [];
	for (const path of paths) {
		const entry = await statPath(path);
		if (!entry || entry.isDir) throw new Error(`"${basename(path)}" is not a file`);
		entries.push(entry);
	}
	const files = entries.map((e) => ({ name: e.name, size: e.size, modified: e.modified === undefined ? null : Math.round(e.modified) }));
	const reply = await remoteCall<{ accepted: boolean; id: number; wanted: number[] }>(id, 'send.offer', { files, backup: false });
	const result: SendResult = { accepted: reply.accepted, sent: 0, already: 0, failed: [], cancelled: false };
	if (!reply.accepted) return result;
	const total = files.reduce((sum, f) => sum + f.size, 0);
	let sent = 0;
	try {
		for (const index of reply.wanted) {
			const bytes = new Uint8Array(await readBytes(paths[index]!));
			let offset = 0;
			do {
				if (signal.aborted) {
					result.cancelled = true;
					return result;
				}
				const part = bytes.subarray(offset, offset + PIECE);
				offset += part.length;
				await remoteCall(id, 'send.data', { id: reply.id, file: index, data: toBase64(part), last: offset >= bytes.length });
				sent += part.length;
				onProgress({ sent, total, file: files[index]!.name });
			} while (offset < bytes.length);
			result.sent++;
		}
	} finally {
		await remoteCall(id, 'send.done', { id: reply.id }).catch(() => undefined);
	}
	return result;
}

/** Sends files with progress the user can stop. Undefined when it was stopped before the other device answered. */
async function transfer(app: Application, peer: PeerStatus, paths: string[], backup: boolean, title: string): Promise<SendResult | undefined> {
	const id = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
	return app.notifications.withProgress({ title, cancellable: true }, async (progress, signal) => {
		if (!backup || !peer.connected) progress.report({ message: `Waiting for "${peer.name}" to accept` });
		const show = (p: Omit<Progress, 'transfer'>) => progress.report({ fraction: p.total ? p.sent / p.total : 1, message: p.file });
		const stopped = new Promise<undefined>((done) => signal.addEventListener('abort', () => done(undefined), { once: true }));
		if (!isTauri()) return Promise.race([sendFromWeb(peer.id, paths, show, signal), stopped]);
		const unlisten = await net.listen<Progress>('transfer', (p) => {
			if (p.transfer === id) show(p);
		});
		const cancel = () => void net.cancelSend(id);
		signal.addEventListener('abort', cancel, { once: true });
		try {
			return await Promise.race([net.sendFiles(peer.id, paths, backup, id), stopped]);
		} finally {
			unlisten();
		}
	});
}

/** The device to send to: asks when several are connected. */
async function chooseDevice(app: Application, showDevices: () => void): Promise<PeerStatus | undefined> {
	await sync.refresh();
	const peers = sync.status?.peers.filter((p) => p.connected) ?? [];
	if (!peers.length) {
		app.notifications.notify({
			title: 'No device is connected',
			message: 'Pair your phone or computer in Devices, and open CreaCore on it.',
			actions: [{ label: 'Open Devices', run: showDevices }]
		});
		return undefined;
	}
	if (peers.length === 1) return peers[0];
	const picked = await app.quickInput.show({ placeholder: 'Send to which device?', items: peers.map((p) => ({ id: p.id, label: p.name })) });
	return peers.find((p) => p.id === picked?.id);
}

export async function sendFiles(app: Application, chosen: string[], showDevices: () => void, to?: PeerStatus): Promise<void> {
	const entries = await Promise.all(chosen.filter((p) => !isRemotePath(p)).map((p) => statPath(p).catch(() => null)));
	const paths = chosen.filter((p) => entries.some((e) => e && !e.isDir && e.path === p));
	if (!paths.length) return void app.notifications.info('Select files to send', 'Folders cannot be sent: pack them into a ZIP archive first.');
	if (paths.length > MAX_FILES) return void app.notifications.warn(`At most ${MAX_FILES} files can be sent at a time`);
	const peer = to ?? (await chooseDevice(app, showDevices));
	if (!peer) return;
	const what = paths.length === 1 ? `"${basename(paths[0]!)}"` : t(`${paths.length} files`);
	try {
		const result = await transfer(app, peer, paths, false, `Sending ${what} to "${peer.name}"`);
		if (result) app.notifications.notify({ ...outcome(result, peer.name), message: result.failed.slice(0, 5).join(', ') || undefined });
	} catch (error) {
		app.notifications.error('The files were not sent', sendError(error, peer.name));
	}
}

async function photosIn(folder: string, depth = 0): Promise<string[]> {
	const out: string[] = [];
	for (const entry of await listDir(folder)) {
		// Hidden folders hold thumbnails.
		if (entry.name.startsWith('.') || entry.isSymlink) continue;
		if (entry.isDir) {
			if (depth < 6) out.push(...(await photosIn(entry.path, depth + 1).catch(() => [])));
		} else if (PHOTO_TYPES.has(extname(entry.path).toLowerCase())) out.push(entry.path);
	}
	return out;
}

let backingUp = false;

/** Copies the phone's camera pictures and videos the other device does not have yet. */
export async function backUpPhotos(app: Application, peer: PeerStatus, quiet = false): Promise<boolean> {
	if (backingUp) return false;
	backingUp = true;
	const total: SendResult = { accepted: true, sent: 0, already: 0, failed: [], cancelled: false };
	try {
		const photos = await photosIn(CAMERA_FOLDER);
		if (!photos.length) {
			if (!quiet) app.notifications.info('No photos found', `Looked in ${CAMERA_FOLDER}.`);
			return true;
		}
		for (let at = 0; at < photos.length; at += MAX_FILES) {
			const result = await transfer(app, peer, photos.slice(at, at + MAX_FILES), true, `Backing up photos to "${peer.name}"`);
			if (!result) return false;
			total.sent += result.sent;
			total.already += result.already;
			total.failed.push(...result.failed);
			total.accepted = result.accepted;
			total.cancelled = result.cancelled;
			if (!result.accepted || result.cancelled) break;
		}
		if (!quiet || total.sent || total.failed.length) {
			app.notifications.notify({ ...outcome(total, peer.name), message: total.failed.slice(0, 5).join(', ') || undefined });
		}
		return total.accepted && !total.cancelled;
	} catch (error) {
		if (!quiet) app.notifications.error('The photos were not backed up', sendError(error, peer.name));
		return false;
	} finally {
		backingUp = false;
	}
}
