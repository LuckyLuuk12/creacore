/**
 * VS Code's built-in Git extension (`vscode.git`), as far as other
 * extensions build on it: which repositories there are, their branch and
 * remotes, their commits, and a file as it was in one. Reading only: what
 * changes a repository stays with CreaCore's own Git panel.
 */
import type { RepositoryData } from './protocol';
import { Emitter, Uri } from './types';

export interface GitEnvironment {
	/** Undefined while Git is turned off in the app. */
	repositories(): RepositoryData[] | undefined;
	call<T>(method: string, ...args: unknown[]): Promise<T>;
	/** Path of a uri, path or document. */
	pathOf(uri: unknown): string;
	/** Members nobody wrote yet can be called without error, and are reported. */
	soft<T extends object>(name: string, impl: T): T;
}

interface LogOptions {
	maxEntries?: number;
	path?: string;
}

interface LogEntry {
	hash: string;
	subject: string;
	author: string;
	date: number;
}

const keyOf = (path: string) => {
	const p = path.replace(/\\/g, '/').replace(/\/+$/, '');
	return /^[a-z]:/i.test(p) ? p.toLowerCase() : p;
};

export function createGit(env: GitEnvironment) {
	const opened = new Emitter<unknown>();
	const closed = new Emitter<unknown>();
	const known = new Map<string, { repository: object; changed: Emitter<void>; data: RepositoryData }>();

	function create(data: RepositoryData) {
		const changed = new Emitter<void>();
		const entry = { data, changed, repository: {} as object };
		const state = env.soft('git.Repository.state', {
			get HEAD() {
				const { branch, commit, upstream, ahead, behind } = entry.data;
				return { type: 0, name: branch, commit, upstream: upstream ? { remote: upstream.split('/')[0], name: upstream.split('/').slice(1).join('/') } : undefined, ahead, behind };
			},
			get remotes() {
				return entry.data.remotes.map((r) => ({ name: r.name, fetchUrl: r.url, pushUrl: r.url, isReadOnly: false }));
			},
			refs: [],
			submodules: [],
			rebaseCommit: undefined,
			mergeChanges: [],
			indexChanges: [],
			workingTreeChanges: [],
			untrackedChanges: [],
			onDidChange: changed.event
		});
		entry.repository = env.soft('git.Repository', {
			rootUri: Uri.file(data.root),
			inputBox: { value: '' },
			state,
			ui: { selected: true, onDidChange: new Emitter<void>().event },
			onDidCommit: new Emitter<void>().event,
			onDidCheckout: new Emitter<void>().event,
			status: async () => undefined,
			async log(options: LogOptions = {}) {
				const list = await env.call<LogEntry[]>('git.log', data.root, options.path === undefined ? undefined : env.pathOf(options.path), options.maxEntries ?? 32);
				return list.map((c) => ({ hash: c.hash, message: c.subject, parents: [], authorName: c.author, authorDate: new Date(c.date * 1000), commitDate: new Date(c.date * 1000) }));
			},
			show: (ref: string, path: string) => env.call<string>('git.show', data.root, ref, env.pathOf(path))
		});
		return entry;
	}

	/** Takes over what the app knows now, keeping the object of a repository that stays. */
	function update() {
		const list = env.repositories() ?? [];
		const keys = new Set(list.map((r) => keyOf(r.root)));
		for (const [key, entry] of known) {
			if (keys.has(key)) continue;
			known.delete(key);
			closed.fire(entry.repository);
		}
		for (const data of list) {
			const entry = known.get(keyOf(data.root));
			if (!entry) {
				const made = create(data);
				known.set(keyOf(data.root), made);
				opened.fire(made.repository);
			} else if (JSON.stringify(entry.data) !== JSON.stringify(data)) {
				entry.data = data;
				entry.changed.fire();
			}
		}
	}

	const api = env.soft('git', {
		state: 'initialized',
		git: { path: 'git' },
		onDidChangeState: new Emitter<string>().event,
		onDidPublish: new Emitter<unknown>().event,
		onDidOpenRepository: opened.event,
		onDidCloseRepository: closed.event,
		get repositories() {
			return [...known.values()].map((e) => e.repository);
		},
		getRepository(uri: unknown) {
			const path = keyOf(env.pathOf(uri));
			const inside = [...known].filter(([root]) => path === root || path.startsWith(`${root}/`));
			return inside.sort(([a], [b]) => b.length - a.length)[0]?.[1].repository ?? null;
		},
		toGitUri: (uri: Uri, ref: string) => uri.with({ scheme: 'git', query: JSON.stringify({ path: uri.fsPath, ref }) })
	});

	const extension = {
		id: 'vscode.git',
		extensionUri: Uri.file('/vscode.git'),
		extensionPath: '/vscode.git',
		packageJSON: { name: 'git', publisher: 'vscode', displayName: 'Git', version: '1.0.0', contributes: {} },
		extensionKind: 1,
		isActive: true,
		exports: { enabled: true, onDidChangeEnablement: new Emitter<boolean>().event, getAPI: () => api },
		activate: async () => extension.exports
	} as { exports: unknown; [key: string]: unknown };

	return { update, extension: () => (env.repositories() ? extension : undefined) };
}
