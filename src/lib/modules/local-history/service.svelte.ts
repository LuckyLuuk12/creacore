import type { Application } from '#lib/app/application.svelte.ts';
import type { OverwriteReason } from '#lib/app/file-operations.ts';
import { historyDelete, historyRead, historyWrite, nativeErrorMessage, readBytes, statPath, writeBytes } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';
import { VersionStore, type FileVersion } from './store';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'localHistory.versions': number;
		'localHistory.maxFileSize': number;
	}
}

const MB = 1024 * 1024;
/** The storage deletes blobs that were not written for a month (see UndoHistoryStore). */
const DAYS = 30;

export const REASONS: Record<OverwriteReason, string> = {
	save: 'Before saving',
	replace: 'Before Replace in Files',
	discard: 'Before discarding changes',
	restore: 'Before restoring',
	delete: 'Deleted'
};

/** Keeps what a file held whenever CreaCore is about to overwrite or delete it. */
export class LocalHistory {
	readonly store: VersionStore;
	/** Counts up when a history changed, so views load it again. */
	revision = $state(0);

	constructor(private readonly app: Application) {
		this.store = new VersionStore({ read: historyRead, write: historyWrite, delete: historyDelete }, () => ({
			versions: app.settings.get('localHistory.versions') ?? 50,
			bytes: 200 * MB,
			days: DAYS
		}));
	}

	async keep(path: string, reason: OverwriteReason): Promise<void> {
		if (isRemotePath(path)) return;
		try {
			const entry = await statPath(path);
			if (!entry || entry.isDir || !entry.size || entry.size > (this.app.settings.get('localHistory.maxFileSize') ?? 25) * MB) return;
			await this.store.add(path, new Uint8Array(await readBytes(path)), reason);
			this.revision++;
		} catch (error) {
			this.app.log.warn(`Local History could not keep ${path}: ${nativeErrorMessage(error)}`);
		}
	}

	/** Puts a version back over its file (or where the deleted file was). */
	async restore(path: string, version: FileVersion): Promise<boolean> {
		const open = this.app.documents.all().filter((d) => d.resource && samePath(d.resource, path) && d.typeId !== 'localHistory.version');
		if (open.some((d) => d.dirty)) {
			const answer = await this.app.dialogs.confirm({
				title: `Restore "${basename(path)}"?`,
				message: 'It has unsaved changes in an editor. They are lost when you restore an earlier version.',
				buttons: [
					{ id: 'cancel', label: 'Cancel' },
					{ id: 'restore', label: 'Restore', kind: 'danger' }
				],
				cancelId: 'cancel'
			});
			if (answer !== 'restore') return false;
		}
		const bytes = await this.store.read(version);
		if (!bytes) {
			this.app.notifications.warn('This version is no longer stored');
			return false;
		}
		// What the file holds now becomes a version itself, so restoring can be undone.
		await this.app.files.beforeWrite(path, 'restore');
		await writeBytes(path, bytes);
		await this.store.restored(path);
		this.revision++;
		this.app.project.notifyChanged([dirname(path)]);
		for (const document of open) {
			const model = document.model as { text?: unknown };
			if (typeof model.text === 'string') {
				model.text = new TextDecoder().decode(bytes);
				document.dirty = false;
				await this.app.documents.restamp(document);
				continue;
			}
			// Other editors read their file when they open.
			for (const view of this.app.editorArea.viewsOfDocument(document.id)) await this.app.editorArea.closeView(view, { force: true });
			await this.app.run('file.openPath', path, document.typeId);
		}
		this.app.notifications.success(`Restored "${basename(path)}"`, 'The version it replaced is in Local History too.');
		return true;
	}
}
