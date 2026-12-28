import { Emitter } from '#lib/core/events/emitter.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { Logger } from '#lib/core/logging/log-service.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import type { StateStorage } from '#lib/core/persistence/state-storage.ts';
import { basename, isUnder, relative, samePath } from '#lib/core/paths/paths.ts';
import { statPath, stopListing, watchProject } from './native-project';
import { isLivePath } from './remote-fs';

interface ProjectData {
	/** Folder that was open when the app closed. */
	current?: string;
	/** Most recent first. */
	recent: string[];
	/** Starred folders, in the order they were starred. */
	favorites?: string[];
}

const MAX_RECENT = 40;

/**
 * The folder opened as the workspace ("project"), like a VS Code folder.
 * Explorer, git, terminal and others read it from here. The open folder
 * and the recent list are persisted; the last folder reopens at startup.
 * A recursive watcher reports changed folders through `onDidChangeFiles`.
 */
export class ProjectService implements Disposable {
	root = $state<string | undefined>(undefined);
	recent = $state<string[]>([]);
	favorites = $state<string[]>([]);

	#store: PersistedDocument<ProjectData>;
	#unwatch: (() => void) | undefined;
	#watching: Promise<void> = Promise.resolve();
	#onDidChange = new Emitter<string | undefined>();
	#onDidChangeFiles = new Emitter<string[]>();

	/** Fires with the new root (undefined when the folder is closed). */
	readonly onDidChange = this.#onDidChange.event;
	/** Fires with folders whose listing may have changed (from the watcher and from app file operations). */
	readonly onDidChangeFiles = this.#onDidChangeFiles.event;

	constructor(
		storage: StateStorage,
		private readonly log: Logger
	) {
		this.#store = new PersistedDocument<ProjectData>(storage, {
			key: 'project',
			version: 1,
			defaults: () => ({ recent: [] }),
			onError: (error, phase) => log.error(`Project state ${phase} failed`, error)
		});
	}

	get name(): string | undefined {
		return this.root ? basename(this.root) : undefined;
	}

	async load(): Promise<void> {
		await this.#store.load();
		this.recent = [...this.#store.value.recent];
		this.favorites = [...(this.#store.value.favorites ?? [])];
	}

	/** Reopens the folder from the previous session, if it still exists. */
	async restore(): Promise<void> {
		const current = this.#store.value.current;
		if (!current) return;
		const entry = await statPath(current).catch(() => null);
		if (entry?.isDir) await this.open(current);
		else this.log.info(`Previous folder ${current} is gone`);
	}

	async open(folder: string): Promise<void> {
		this.#unwatch?.();
		this.#unwatch = undefined;
		if (this.root && this.root !== folder) stopListing(this.root);
		this.root = folder;
		// The folder of a Live Share session is gone when that ends: the next start opens the one before.
		if (!isLivePath(folder)) {
			this.recent = [folder, ...this.recent.filter((r) => !samePath(r, folder))].slice(0, MAX_RECENT);
			this.#store.update((d) => {
				d.current = folder;
				d.recent = [...this.recent];
			});
		}
		// The watcher starts in the background: opening the folder never waits for it.
		// Starts are chained so a slow one cannot replace the watcher of a later folder.
		this.#watching = this.#watching.then(async () => {
			if (this.root !== folder || this.#unwatch) return;
			try {
				const unwatch = await watchProject(folder, (folders) => this.#onDidChangeFiles.fire(folders));
				if (this.root === folder && !this.#unwatch) this.#unwatch = unwatch;
				else unwatch();
			} catch (error) {
				this.log.warn(`File watcher unavailable for ${folder}: ${String(error)}`);
			}
		});
		this.log.info(`Opened folder ${folder}`);
		this.#onDidChange.fire(folder);
	}

	close(): void {
		if (!this.root) return;
		this.#unwatch?.();
		this.#unwatch = undefined;
		stopListing(this.root);
		this.log.info(`Closed folder ${this.root}`);
		this.root = undefined;
		this.#store.update((d) => {
			d.current = undefined;
		});
		this.#onDidChange.fire(undefined);
	}

	removeRecent(folder: string): void {
		this.recent = this.recent.filter((r) => !samePath(r, folder));
		this.#store.update((d) => {
			d.recent = [...this.recent];
		});
	}

	isFavorite(folder: string): boolean {
		return this.favorites.some((f) => samePath(f, folder));
	}

	/** Stars or unstars a folder; starred folders are listed apart from the recent ones. */
	toggleFavorite(folder: string): void {
		this.favorites = this.isFavorite(folder) ? this.favorites.filter((f) => !samePath(f, folder)) : [...this.favorites, folder];
		this.#store.update((d) => {
			d.favorites = [...this.favorites];
		});
	}

	contains(path: string): boolean {
		return !!this.root && isUnder(path, this.root);
	}

	/** Root-relative path with forward slashes, or the path itself outside the project. */
	relative(path: string): string {
		return (this.root && relative(this.root, path)) || path;
	}

	/** Tells listeners that folders changed (used after the app's own file operations). */
	notifyChanged(folders: string[]): void {
		this.#onDidChangeFiles.fire(folders);
	}

	flush(): Promise<void> {
		return this.#store.flush();
	}

	dispose(): void {
		this.#unwatch?.();
		this.#onDidChange.dispose();
		this.#onDidChangeFiles.dispose();
	}
}
