import type { ContextKeyService } from '#lib/core/context/context-key-service.ts';
import { DisposableStore, toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { Rescan } from '#lib/core/events/rescan.ts';
import type { Logger } from '#lib/core/logging/log-service.ts';
import { listFiles } from './native-project';
import type { ProjectService } from './project.svelte';

type Test = (path: string) => boolean;

/** Which tests hold for at least one of the files. */
export function findKinds(files: readonly string[], tests: ReadonlyMap<string, Test>): Set<string> {
	const left = new Map(tests);
	const found = new Set<string>();
	for (const file of files) {
		if (!left.size) break;
		const path = file.toLowerCase();
		for (const [kind, test] of left) {
			if (!test(path)) continue;
			found.add(kind);
			left.delete(kind);
		}
	}
	return found;
}

/**
 * Knows what kinds of files the open folder has, as context keys such as
 * `folderHas.media`, so that buttons without use there can be left out.
 * Kinds are registered by modules. A folder that cannot be looked through
 * to the end counts as having what was not found.
 */
export class FolderContents implements Disposable {
	#tests = new Map<string, Test>();
	#subs = new DisposableStore();
	#scan = new Rescan(() => this.#look());

	constructor(
		private readonly project: ProjectService,
		private readonly context: ContextKeyService,
		private readonly log?: Logger
	) {
		this.#subs.add(project.onDidChange(() => this.#scan.now()));
		this.#subs.add(project.onDidChangeFiles(() => this.#scan.later()));
	}

	/** `test` gets each file's path from the folder, in lower case and with "/". */
	register(kind: string, test: Test): Disposable {
		this.#tests.set(kind, test);
		this.#scan.now();
		return toDisposable(() => {
			this.#tests.delete(kind);
			this.context.set(`folderHas.${kind}`, undefined);
		});
	}

	async #look(): Promise<void> {
		const { root } = this.project;
		const began = performance.now();
		const { files, truncated } = root ? await listFiles(root).catch(() => ({ files: [] as string[], truncated: true })) : { files: [], truncated: false };
		if (root !== this.project.root) return;
		const took = performance.now() - began;
		if (took > 2000) this.log?.info(`Looking through ${root} for its kinds of files took ${(took / 1000).toFixed(1)} s (${files.length}${truncated ? ' or more' : ''} files)`);
		const found = findKinds(files, this.#tests);
		for (const kind of this.#tests.keys()) this.context.set(`folderHas.${kind}`, truncated || found.has(kind));
	}

	dispose(): void {
		this.#scan.cancel();
		this.#subs.dispose();
	}
}
