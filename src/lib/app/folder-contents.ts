import type { ContextKeyService } from '#lib/core/context/context-key-service.ts';
import { DisposableStore, toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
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
	#timer: ReturnType<typeof setTimeout> | undefined;
	#took = 0;
	#run = 0;

	constructor(
		private readonly project: ProjectService,
		private readonly context: ContextKeyService
	) {
		this.#subs.add(project.onDidChange(() => this.#later(0)));
		// Not after every change: a large folder takes a moment to look through.
		this.#subs.add(project.onDidChangeFiles(() => this.#later(Math.max(1500, this.#took * 20))));
	}

	/** `test` gets each file's path from the folder, in lower case and with "/". */
	register(kind: string, test: Test): Disposable {
		this.#tests.set(kind, test);
		this.#later(0);
		return toDisposable(() => {
			this.#tests.delete(kind);
			this.context.set(`folderHas.${kind}`, undefined);
		});
	}

	#later(delay: number): void {
		if (this.#timer !== undefined && delay) return;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.#look();
		}, delay);
	}

	async #look(): Promise<void> {
		const run = ++this.#run;
		const { root } = this.project;
		const began = performance.now();
		const { files, truncated } = root ? await listFiles(root).catch(() => ({ files: [] as string[], truncated: true })) : { files: [], truncated: false };
		if (run !== this.#run) return;
		this.#took = performance.now() - began;
		const found = findKinds(files, this.#tests);
		for (const kind of this.#tests.keys()) this.context.set(`folderHas.${kind}`, truncated || found.has(kind));
	}

	dispose(): void {
		clearTimeout(this.#timer);
		this.#run++;
		this.#subs.dispose();
	}
}
