import type { Application } from '#lib/app/application.svelte.ts';
import { listFiles, nativeErrorMessage } from '#lib/app/native-project.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'search.exclude': string[];
	}
}

export const DEFAULT_SEARCH_EXCLUDE = ['node_modules', 'target', 'dist', 'build', '.svelte-kit', '.next', '.venv', '__pycache__'];

/**
 * All files of the open project for Quick Open, loaded on first use and
 * reloaded (debounced) when files change. Reactive: Quick Open updates when
 * the list arrives.
 */
export class ProjectFileIndex implements Disposable {
	files = $state<string[] | undefined>(undefined);
	truncated = $state(false);
	loading = $state(false);

	#stale = true;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#subscriptions: Disposable[];

	constructor(private readonly app: Application) {
		this.#subscriptions = [
			app.project.onDidChange(() => {
				this.files = undefined;
				this.#stale = true;
			}),
			app.project.onDidChangeFiles(() => {
				this.#stale = true;
				// Only keep the list fresh when someone already used it.
				if (this.files && !this.#timer) this.#timer = setTimeout(() => ((this.#timer = undefined), void this.refresh()), 1000);
			}),
			app.settings.watch('search.exclude', () => (this.#stale = true))
		];
	}

	/** The cached list; starts loading it when missing or out of date. */
	get(): string[] | undefined {
		// Called while Quick Open derives its items, where state must not change: load afterwards.
		if (this.#stale && !this.#queued) {
			this.#queued = true;
			queueMicrotask(() => {
				this.#queued = false;
				if (this.#stale && !this.loading) void this.refresh();
			});
		}
		return this.files;
	}

	#queued = false;

	async refresh(): Promise<void> {
		const root = this.app.project.root;
		if (!root) return;
		this.#stale = false;
		this.loading = true;
		try {
			const exclude = [...(this.app.settings.get('explorer.exclude') ?? []), ...(this.app.settings.get('search.exclude') ?? [])];
			const result = await listFiles(root, { showHidden: true, exclude, root });
			if (root !== this.app.project.root) return;
			this.files = result.files;
			this.truncated = result.truncated;
		} catch (error) {
			this.app.logs.scoped('quick-open').warn(`Listing project files failed: ${nativeErrorMessage(error)}`);
		} finally {
			this.loading = false;
		}
	}

	dispose(): void {
		if (this.#timer) clearTimeout(this.#timer);
		for (const s of this.#subscriptions) s.dispose();
	}
}
