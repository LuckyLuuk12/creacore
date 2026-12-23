import { Emitter } from '#lib/core/events/emitter.ts';
import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { basename, dirname, isUnder, rebase, samePath } from '#lib/core/paths/paths.ts';
import type { DocumentService } from '#lib/workspace/documents/document-service.svelte.ts';
import { copyPath, createPath, deletePaths, renamePath } from './native-project';
import type { ProjectService } from './project.svelte';

export interface RenameOperation {
	from: string;
	to: string;
}

/**
 * A rename participant may take over a rename (for example, convert the
 * file when its extension changes).
 * - `'handled'`: the participant produced `to` itself; the default rename is skipped.
 * - `'continue'`: run the default rename.
 * - `'cancel'`: do nothing.
 */
export type RenameParticipant = (operation: RenameOperation) => Promise<'handled' | 'continue' | 'cancel'>;

/** Why a file is about to lose its contents. */
export type OverwriteReason = 'save' | 'replace' | 'discard' | 'restore' | 'delete';

/** Gets a file's path while its old contents are still there (Local History keeps them). */
export type OverwriteParticipant = (path: string, reason: OverwriteReason) => Promise<void>;

/**
 * File operations started from the app (explorer, editors). Keeps open
 * documents pointing at their files after renames and moves, tells the
 * project which folders changed, and lets modules take part in renames.
 */
export class FileOperationService {
	#participants: RenameParticipant[] = [];
	#overwrites = new Set<OverwriteParticipant>();
	#onDidRename = new Emitter<RenameOperation>();
	#onDidDelete = new Emitter<string[]>();

	readonly onDidRename = this.#onDidRename.event;
	readonly onDidDelete = this.#onDidDelete.event;

	constructor(
		private readonly documents: DocumentService,
		private readonly project: ProjectService
	) {}

	registerRenameParticipant(participant: RenameParticipant): Disposable {
		this.#participants.push(participant);
		return toDisposable(() => {
			this.#participants = this.#participants.filter((p) => p !== participant);
		});
	}

	registerOverwriteParticipant(participant: OverwriteParticipant): Disposable {
		this.#overwrites.add(participant);
		return toDisposable(() => this.#overwrites.delete(participant));
	}

	/** Call before the app overwrites or deletes a file. A failing participant never stops the operation. */
	async beforeWrite(path: string, reason: OverwriteReason): Promise<void> {
		await Promise.allSettled([...this.#overwrites].map((p) => p(path, reason)));
	}

	async create(path: string, dir: boolean): Promise<void> {
		await createPath(path, dir);
		this.project.notifyChanged([dirname(path)]);
	}

	/**
	 * Renames or moves `from` to `to`. Returns false when a participant or
	 * the user cancelled.
	 */
	async rename(from: string, to: string, options: { participants?: boolean } = {}): Promise<boolean> {
		if (samePath(from, to) && basename(from) === basename(to)) return true;
		let handled = false;
		if (options.participants !== false) {
			for (const participant of this.#participants) {
				const result = await participant({ from, to });
				if (result === 'cancel') return false;
				if (result === 'handled') {
					handled = true;
					break;
				}
			}
		}
		if (!handled) await renamePath(from, to);
		this.#updateDocuments(from, to, handled);
		this.project.notifyChanged([dirname(from), dirname(to)]);
		this.#onDidRename.fire({ from, to });
		return true;
	}

	async copy(from: string, to: string): Promise<string> {
		const target = await copyPath(from, to);
		this.project.notifyChanged([dirname(target)]);
		return target;
	}

	/** Deletes to the trash unless `permanent`. Open documents of the files stay open as unsaved. */
	async delete(paths: string[], permanent = false): Promise<void> {
		for (const path of paths) await this.beforeWrite(path, 'delete');
		await deletePaths(paths, permanent);
		this.project.notifyChanged(paths.map(dirname));
		this.#onDidDelete.fire(paths);
	}

	#updateDocuments(from: string, to: string, written: boolean): void {
		for (const document of this.documents.all()) {
			if (!document.resource || !isUnder(document.resource, from)) continue;
			const exact = samePath(document.resource, from);
			document.resource = rebase(document.resource, from, to);
			if (exact) document.title = basename(to);
			if (written) void this.documents.restamp(document);
		}
	}

	dispose(): void {
		this.#onDidRename.dispose();
		this.#onDidDelete.dispose();
	}
}
