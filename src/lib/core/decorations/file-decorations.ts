import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';

/** How a file or folder is marked in lists such as the explorer. */
export interface FileDecoration {
	/** CSS color, usually a token such as `var(--cc-git-modified)`. */
	color?: string;
	/** Short badge text, e.g. `M` or `2`. */
	badge?: string;
	tooltip?: string;
	strikethrough?: boolean;
	/** Shown dimmed (e.g. ignored files). */
	faded?: boolean;
}

export interface FileDecorationProvider {
	id: string;
	/** Decoration of a file, or of a folder (for example "contains changes"). */
	provide(path: string, isFolder: boolean): FileDecoration | undefined;
}

/**
 * Decorations contributed by modules (git status, problems, ...) and shown
 * by views that list files. Providers call `refresh()` when their data
 * changes; views re-read decorations reactively.
 */
export class FileDecorationRegistry {
	#providers: FileDecorationProvider[] = [];
	#tracker = new ChangeTracker();

	register(provider: FileDecorationProvider): Disposable {
		this.#providers = [...this.#providers, provider];
		this.#tracker.notify();
		return toDisposable(() => {
			this.#providers = this.#providers.filter((p) => p !== provider);
			this.#tracker.notify();
		});
	}

	refresh(): void {
		this.#tracker.notify();
	}

	/** Merged decoration; the first provider that sets a field wins. */
	get(path: string, isFolder: boolean): FileDecoration | undefined {
		this.#tracker.track();
		let result: FileDecoration | undefined;
		for (const provider of this.#providers) {
			const d = provider.provide(path, isFolder);
			if (!d) continue;
			result = { ...d, ...result };
			const badges = [result.badge, d.badge].filter(Boolean);
			if (badges.length > 1) result.badge = [...new Set(badges)].join(' ');
		}
		return result;
	}
}
