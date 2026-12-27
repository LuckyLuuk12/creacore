/**
 * Git in the web version (docs/decisions/0044): isomorphic-git working on
 * the files in browser storage and picked folders, through a small
 * Node-style file system over `web-fs.ts`. It covers the work on one
 * device: create a repository, see changes, stage, commit, diff, history,
 * branches and stashes. Fetching, pulling and pushing need the desktop
 * app: git hosts do not let web pages reach them (no CORS), and a relay
 * server would see every repository and token.
 */
import type { GitBranch, GitChange, GitCommit, GitFileCommit, GitInfo, GitRemoteAction, GitStatus } from './native-project';
import * as web from './web-fs';

type Git = typeof import('isomorphic-git');

let loaded: Promise<Git> | undefined;

/** isomorphic-git expects Node's Buffer as a global. */
function load(): Promise<Git> {
	loaded ??= (async () => {
		const { Buffer } = await import('buffer');
		(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;
		return (await import('isomorphic-git')).default as unknown as Git;
	})();
	return loaded;
}

// ---- file system ------------------------------------------------------------------

function fsError(code: string, path: string): Error {
	return Object.assign(new Error(`${code}: ${path}`), { code });
}

/** "a/./b" and "a/x/../b" as "a/b": isomorphic-git joins paths without cleaning them. */
export function clean(path: string): string {
	const out: string[] = [];
	for (const part of path.split('/')) {
		if (part === '.' || (part === '' && out.length)) continue;
		if (part === '..') out.length > 1 && out.pop();
		else out.push(part);
	}
	return out.join('/') || '/';
}

async function entry(path: string) {
	const found = await web.stat(path).catch(() => null);
	if (!found) throw fsError('ENOENT', path);
	return found;
}

const utf8 = (options: unknown) => options === 'utf8' || (options as { encoding?: string } | undefined)?.encoding === 'utf8';

/** The subset of `fs.promises` isomorphic-git uses. Paths are app paths ("/Browser Storage/..."). */
export const gitFs = {
	promises: {
		async readFile(path: string, options?: unknown) {
			path = clean(path);
			if ((await entry(path)).isDir) throw fsError('EISDIR', path);
			const bytes = new Uint8Array(await web.readBytes(path));
			return utf8(options) ? new TextDecoder().decode(bytes) : bytes;
		},
		async writeFile(path: string, data: Uint8Array | string) {
			path = clean(path);
			await web.writeBytes(path, typeof data === 'string' ? new TextEncoder().encode(data) : data);
		},
		async unlink(path: string) {
			path = clean(path);
			if ((await entry(path)).isDir) throw fsError('EISDIR', path);
			await web.remove([path]);
		},
		async readdir(path: string) {
			path = clean(path);
			if (!(await entry(path)).isDir) throw fsError('ENOTDIR', path);
			return (await web.list(path, { showHidden: true })).map((e) => e.name);
		},
		async mkdir(path: string) {
			path = clean(path);
			if (await web.stat(path).catch(() => null)) throw fsError('EEXIST', path);
			const parent = path.slice(0, path.lastIndexOf('/'));
			if (parent && !(await web.stat(parent).catch(() => null))) throw fsError('ENOENT', parent);
			await web.create(path, true);
		},
		async rmdir(path: string) {
			path = clean(path);
			if (!(await entry(path)).isDir) throw fsError('ENOTDIR', path);
			if ((await web.list(path, { showHidden: true })).length) throw fsError('ENOTEMPTY', path);
			await web.remove([path]);
		},
		async stat(path: string) {
			path = clean(path);
			const e = await entry(path);
			const time = e.modified ?? 0;
			return {
				type: e.isDir ? 'dir' : 'file',
				mode: e.isDir ? 0o40000 : 0o100644,
				size: e.size,
				ino: 0,
				uid: 1,
				gid: 1,
				dev: 1,
				mtimeMs: time,
				ctimeMs: time,
				isFile: () => !e.isDir,
				isDirectory: () => e.isDir,
				isSymbolicLink: () => false
			};
		},
		lstat(path: string) {
			return gitFs.promises.stat(path);
		},
		async readlink(path: string): Promise<never> {
			throw fsError('ENOENT', path);
		},
		async symlink(_target: string, path: string): Promise<never> {
			throw fsError('EPERM', path);
		},
		async chmod() {}
	}
};

// ---- status -----------------------------------------------------------------------

const rel = (root: string, path: string) => (path === root ? '.' : path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path);

/**
 * Status letters from one row of isomorphic-git's status matrix
 * ([HEAD, WORKDIR, STAGE]: 0 absent, 1 as in HEAD, 2 as in the working
 * tree, 3 different from both), in the shape of `git status --porcelain`.
 */
export function lettersOf(head: number, workdir: number, stage: number): { index: string; worktree: string } | undefined {
	if (head === 1 && workdir === 1 && stage === 1) return undefined;
	let index = head === 0 ? (stage === 0 ? '?' : 'A') : stage === 0 ? 'D' : stage === 1 ? '.' : 'M';
	let worktree: string;
	if (stage === 0) worktree = workdir === 0 ? '.' : '?';
	else if (workdir === 0) worktree = 'D';
	else if (stage === 1) worktree = workdir === 1 ? '.' : 'M';
	else if (stage === 2) worktree = '.';
	else worktree = 'M';
	if (index === '?' && worktree === '.') return undefined;
	if (worktree === '?' && index === '.') index = '?';
	return { index, worktree };
}

/** Ignored files and folders (a folder stands for everything in it), without entering ignored folders. */
async function ignoredPaths(g: Git, root: string): Promise<string[]> {
	const out: string[] = [];
	const visit = async (folder: string, depth: number): Promise<void> => {
		const entries = await web.list(folder, { showHidden: true }).catch(() => []);
		for (const e of entries) {
			if (e.name === '.git' && folder === root) continue;
			const path = rel(root, e.path);
			// A folder rule ("build/") only matches with the slash.
			if (await g.isIgnored({ fs: gitFs, dir: root, filepath: e.isDir ? `${path}/` : path }).catch(() => false)) out.push(e.path);
			else if (e.isDir && depth < 24 && out.length < 5000) await visit(e.path, depth + 1);
		}
	};
	await visit(root, 0);
	return out;
}

async function headOid(g: Git, root: string): Promise<string | undefined> {
	return g.resolveRef({ fs: gitFs, dir: root, ref: 'HEAD' }).catch(() => undefined);
}

/** The id of `path`'s staged copy, if it is in the index. */
async function indexOid(g: Git, root: string, path: string): Promise<string | undefined> {
	const results = (await g.walk({
		fs: gitFs,
		dir: root,
		trees: [g.STAGE()],
		map: async (filepath, [e]) => {
			if (filepath === '.' || path.startsWith(`${filepath}/`)) return true;
			if (filepath === path && e) return (await e.type()) === 'blob' ? e.oid() : null;
			return null;
		}
	})) as unknown[];
	return results.find((r): r is string => typeof r === 'string');
}

async function headBlob(g: Git, root: string, path: string): Promise<Uint8Array | undefined> {
	const oid = await headOid(g, root);
	if (!oid) return undefined;
	return g
		.readBlob({ fs: gitFs, dir: root, oid, filepath: path })
		.then((b) => b.blob)
		.catch(() => undefined);
}

async function indexBlob(g: Git, root: string, path: string): Promise<Uint8Array | undefined> {
	const oid = await indexOid(g, root, path);
	return oid ? (await g.readBlob({ fs: gitFs, dir: root, oid })).blob : undefined;
}

const NOT_SEARCHED = new Set(['node_modules', 'bower_components', 'vendor', 'target', 'dist', 'build', 'out', 'venv']);
const NAME_KEY = 'user.name';
const EMAIL_KEY = 'user.email';

// ---- the facade ---------------------------------------------------------------------

export const webGit = {
	async info(path: string): Promise<GitInfo> {
		const g = await load();
		const root = await g.findRoot({ fs: gitFs, filepath: path }).catch(() => null);
		return { gitVersion: `isomorphic-git ${g.version()}`, root };
	},

	/** Repositories in subfolders, as `git::repositories` finds them in the app. */
	async repositories(root: string, depth: number): Promise<string[]> {
		const found: string[] = [];
		let level = [root];
		for (let d = 0, seen = 0; d < depth && seen < 2000; d++) {
			const lists = await Promise.all(level.map((folder) => web.list(folder).catch(() => [])));
			level = lists.flat().filter((e) => e.isDir && !e.name.startsWith('.')).map((e) => e.path).slice(0, 2000 - seen);
			seen += level.length;
			const heads = await Promise.all(level.map((folder) => web.stat(`${folder}/.git/HEAD`).catch(() => null)));
			found.push(...level.filter((_, i) => heads[i]));
			level = level.filter((folder) => !NOT_SEARCHED.has(folder.slice(folder.lastIndexOf('/') + 1)));
		}
		return found.sort((a, b) => a.localeCompare(b));
	},

	async status(root: string): Promise<GitStatus> {
		const g = await load();
		const [branch, head, matrix, ignored] = await Promise.all([
			g.currentBranch({ fs: gitFs, dir: root }).catch(() => undefined),
			headOid(g, root),
			g.statusMatrix({ fs: gitFs, dir: root }),
			ignoredPaths(g, root)
		]);
		const changes: GitChange[] = [];
		for (const [file, h, w, s] of matrix) {
			const letters = lettersOf(h, w, s);
			if (letters) changes.push({ path: `${root}/${file}`, ...letters, conflict: false });
		}
		return { branch: branch ?? null, head: head ?? null, upstream: null, ahead: 0, behind: 0, changes, ignored };
	},

	async stage(root: string, paths: string[]): Promise<void> {
		const g = await load();
		for (const path of paths) {
			const filepath = rel(root, path);
			if (await web.stat(path).catch(() => null)) await g.add({ fs: gitFs, dir: root, filepath });
			else await g.remove({ fs: gitFs, dir: root, filepath });
		}
	},

	async unstage(root: string, paths: string[]): Promise<void> {
		const g = await load();
		for (const path of paths) await g.resetIndex({ fs: gitFs, dir: root, filepath: rel(root, path) });
	},

	/** Tracked files go back to their staged copy; untracked files are deleted (browsers have no trash). */
	async discard(root: string, tracked: string[], untracked: string[]): Promise<void> {
		const g = await load();
		for (const path of tracked) {
			const blob = (await indexBlob(g, root, rel(root, path))) ?? (await headBlob(g, root, rel(root, path)));
			if (blob) await web.writeBytes(path, blob);
		}
		if (untracked.length) await web.remove(untracked);
	},

	async identity(root: string): Promise<{ name?: string; email?: string }> {
		const g = await load();
		const [name, email] = await Promise.all([
			g.getConfig({ fs: gitFs, dir: root, path: NAME_KEY }).catch(() => undefined),
			g.getConfig({ fs: gitFs, dir: root, path: EMAIL_KEY }).catch(() => undefined)
		]);
		return { name: name || undefined, email: email || undefined };
	},

	async setIdentity(root: string, name: string, email: string): Promise<void> {
		const g = await load();
		await g.setConfig({ fs: gitFs, dir: root, path: NAME_KEY, value: name });
		await g.setConfig({ fs: gitFs, dir: root, path: EMAIL_KEY, value: email });
	},

	async commit(root: string, message: string, options: { amend?: boolean } = {}): Promise<string> {
		const g = await load();
		return g.commit({ fs: gitFs, dir: root, message: message || undefined, amend: !!options.amend });
	},

	async branches(root: string): Promise<GitBranch[]> {
		const g = await load();
		const [names, current] = await Promise.all([g.listBranches({ fs: gitFs, dir: root }), g.currentBranch({ fs: gitFs, dir: root }).catch(() => undefined)]);
		return names.map((name) => ({ name, remote: false, current: name === current, upstream: null }));
	},

	async diff(root: string, path: string, staged: boolean): Promise<string> {
		const g = await load();
		const { createTwoFilesPatch } = await import('diff');
		const file = rel(root, path);
		const index = await indexBlob(g, root, file);
		const before = staged ? await headBlob(g, root, file) : (index ?? (await headBlob(g, root, file)));
		const after = staged ? index : await web.readBytes(path).then((b) => new Uint8Array(b), () => undefined);
		if (!before && !after) return '';
		const binary = [before, after].some((b) => b && b.subarray(0, 8000).includes(0));
		if (binary) return `diff --git a/${file} b/${file}\nBinary files differ\n`;
		const text = (b?: Uint8Array) => (b ? new TextDecoder().decode(b) : '');
		const oldText = text(before);
		const newText = text(after);
		if (oldText === newText) return '';
		return createTwoFilesPatch(before ? `a/${file}` : '/dev/null', after ? `b/${file}` : '/dev/null', oldText, newText, undefined, undefined, { context: 3 });
	},

	async log(root: string, limit = 50): Promise<GitCommit[]> {
		const g = await load();
		const commits = await g.log({ fs: gitFs, dir: root, depth: limit }).catch(() => []);
		return commits.map((c) => ({ hash: c.oid, subject: c.commit.message.split('\n')[0] ?? '', author: c.commit.author.name, date: c.commit.author.timestamp }));
	},

	async fileLog(root: string, path: string, limit = 200): Promise<GitFileCommit[]> {
		const g = await load();
		const filepath = rel(root, path);
		const commits = await g.log({ fs: gitFs, dir: root, depth: limit, filepath, force: true }).catch(() => []);
		return commits.map((c) => ({ hash: c.oid, subject: c.commit.message.split('\n')[0] ?? '', author: c.commit.author.name, date: c.commit.author.timestamp, path: filepath }));
	},

	async show(root: string, hash: string, path: string): Promise<string> {
		const g = await load();
		return new TextDecoder().decode((await g.readBlob({ fs: gitFs, dir: root, oid: hash, filepath: path })).blob);
	},

	async commitDiff(root: string, hash: string, path: string): Promise<string> {
		const g = await load();
		const { createTwoFilesPatch } = await import('diff');
		const { commit } = await g.readCommit({ fs: gitFs, dir: root, oid: hash });
		const at = (oid?: string) => (oid ? g.readBlob({ fs: gitFs, dir: root, oid, filepath: path }).then((b) => b.blob, () => undefined) : undefined);
		const [before, after] = [await at(commit.parent[0]), await at(hash)];
		if ([before, after].some((b) => b?.subarray(0, 8000).includes(0))) return '';
		const text = (b?: Uint8Array) => (b ? new TextDecoder().decode(b) : '');
		return createTwoFilesPatch(before ? `a/${path}` : '/dev/null', after ? `b/${path}` : '/dev/null', text(before), text(after), undefined, undefined, { context: 3 });
	},

	async remotes(root: string): Promise<{ name: string; url: string }[]> {
		const g = await load();
		return (await g.listRemotes({ fs: gitFs, dir: root })).map((r) => ({ name: r.remote, url: r.url }));
	},

	async remote(root: string, action: GitRemoteAction, branch?: string): Promise<string> {
		const g = await load();
		const need = () => {
			if (!branch) throw { kind: 'invalidArgument', message: 'branch required' };
			return branch;
		};
		switch (action) {
			case 'init':
				await g.init({ fs: gitFs, dir: root, defaultBranch: 'main' });
				return '';
			case 'checkout':
				await g.checkout({ fs: gitFs, dir: root, ref: need() });
				return '';
			case 'createBranch':
				await g.branch({ fs: gitFs, dir: root, ref: need(), checkout: true });
				return '';
			case 'stash':
				await g.stash({ fs: gitFs, dir: root, op: 'push' });
				return '';
			case 'stashPop':
				await g.stash({ fs: gitFs, dir: root, op: 'pop' });
				return '';
			default:
				throw {
					kind: 'unsupported',
					message: 'Fetching, pulling and pushing need the desktop app: git hosts do not let web pages reach them. Your commits stay here until then.'
				};
		}
	}
};
