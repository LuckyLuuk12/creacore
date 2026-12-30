import { t } from '#lib/i18n/index.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { git, nativeErrorMessage, type GitBranch, type GitChange, type GitRemoteAction, type GitStatus } from '#lib/app/native-project.ts';
import { isLivePath, isRemotePath } from '#lib/app/remote-fs.ts';
import type { FileDecoration } from '#lib/core/decorations/file-decorations.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import { basename, dirname, isUnder, samePath } from '#lib/core/paths/paths.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { publishRepository } from './publish';

export type ChangeGroup = 'conflicts' | 'staged' | 'changes';

export interface ChangeItem {
	change: GitChange;
	group: ChangeGroup;
	/** Status letter shown for this group. */
	letter: string;
	color: string;
}

const COLORS: Record<string, string> = {
	A: 'var(--cc-git-added)',
	M: 'var(--cc-git-modified)',
	T: 'var(--cc-git-modified)',
	D: 'var(--cc-git-deleted)',
	R: 'var(--cc-git-added)',
	C: 'var(--cc-git-added)',
	U: 'var(--cc-git-untracked)',
	'!': 'var(--cc-git-conflict)'
};

const LABELS: Record<string, string> = {
	A: 'Added',
	M: 'Modified',
	T: 'Type changed',
	D: 'Deleted',
	R: 'Renamed',
	C: 'Copied',
	U: 'Untracked',
	'!': 'Conflict'
};

export function describeLetter(letter: string): string {
	return LABELS[letter] ?? letter;
}

/** Splits porcelain changes into the panel's groups. */
export function groupChanges(changes: GitChange[]): ChangeItem[] {
	const items: ChangeItem[] = [];
	for (const change of changes) {
		if (change.conflict) {
			items.push({ change, group: 'conflicts', letter: '!', color: COLORS['!']! });
			continue;
		}
		if (change.index !== '.' && change.index !== '?') {
			items.push({ change, group: 'staged', letter: change.index, color: COLORS[change.index] ?? COLORS.M! });
		}
		if (change.worktree === '?') items.push({ change, group: 'changes', letter: 'U', color: COLORS.U! });
		else if (change.worktree !== '.') items.push({ change, group: 'changes', letter: change.worktree, color: COLORS[change.worktree] ?? COLORS.M! });
	}
	return items;
}

/** One repository: its state and the message being written for it. */
export class Repository {
	status = $state<GitStatus | undefined>(undefined);
	branches = $state<GitBranch[]>([]);
	remotes = $state<{ name: string; url: string }[]>([]);
	message = $state('');
	/** Name of the running operation (shown as busy). */
	busy = $state<string | undefined>(undefined);
	/** Repositories inside this one. Git lists them (the web version: their files) as new; they are not this one's to commit. */
	inner = $state.raw<string[]>([]);
	readonly items: ChangeItem[] = $derived(groupChanges((this.status?.changes ?? []).filter((c) => c.worktree !== '?' || !this.inner.some((i) => isUnder(c.path, i)))));
	/** Changed files; one that is partly staged counts once. */
	readonly changed: number = $derived(new Set(this.items.map((i) => i.change.path)).size);

	/** Counts the times it was looked at, so that a slow answer does not go over a newer one. */
	looked = 0;

	constructor(readonly root: string) {}

	get name(): string {
		return basename(this.root);
	}

	get branch(): string | undefined {
		return this.status?.branch ?? (this.status?.head ? this.status.head.slice(0, 8) : undefined);
	}
}

/** For long lists: those with something to commit or sync first, and only those with `filter` in their path. */
export function sorted(repositories: readonly Repository[], filter: string): Repository[] {
	const wanted = filter.trim().toLowerCase().replace(/\\/g, '/');
	const waiting = (r: Repository) => Number(r.changed > 0 || !!r.status?.ahead || !!r.status?.behind);
	return repositories.filter((r) => r.root.toLowerCase().replace(/\\/g, '/').includes(wanted)).sort((a, b) => waiting(b) - waiting(a));
}

/** The innermost of `repositories` that a path is in. */
export function innermost<T extends { root: string }>(repositories: readonly T[], path: string): T | undefined {
	let best: T | undefined;
	for (const r of repositories) if (isUnder(path, r.root) && (!best || r.root.length > best.root.length)) best = r;
	return best;
}

/** How many repositories are looked at together. */
const TOGETHER = 4;
/** At least this long between searches for new repositories. */
const REST = 15_000;
/** And between looks at all of them when the window gets focus: a folder can hold a hundred. */
const REST_ALL = 60_000;

/**
 * The repositories of the open project folder: the one it is in, and those
 * in its subfolders. One is chosen; the panel and the commands are about
 * that one. Refreshed when files change. Also decorates files in the
 * explorer.
 */
export class GitModel {
	repositories = $state.raw<Repository[]>([]);
	active = $state.raw<Repository | undefined>(undefined);
	gitVersion = $state<string | undefined>(undefined);
	/** What git says about a repository it does not want to use. */
	problem = $state<string | undefined>(undefined);
	checked = $state(false);

	#disposables = new DisposableStore();
	#timer: ReturnType<typeof setTimeout> | undefined;
	#searchTimer: ReturnType<typeof setTimeout> | undefined;
	#fetchTimer: ReturnType<typeof setInterval> | undefined;
	#fetching = false;
	#decorations = new Map<string, FileDecoration>();
	#folders = new Map<string, string>();
	/** Repositories by key, innermost first, with what they ignore. */
	#owners: { key: string; ignored: string[] }[] = [];
	/** Changed since the last refresh. */
	#stale = new Set<Repository>();
	#allSeen = performance.now();
	#searched = 0;
	#search = 0;
	#starting = $state<string | undefined>(undefined);
	/** The chosen repository per project folder. */
	#choices: PersistedDocument<{ chosen: Record<string, string> }>;

	constructor(private readonly app: Application) {
		this.#choices = new PersistedDocument(app.storage, { key: 'git', version: 1, defaults: () => ({ chosen: {} }), onError: (error) => app.logs.scoped('git').warn(`Chosen repositories: ${String(error)}`) });
		this.#disposables.add(app.project.onDidChange(() => void this.detect()));
		this.#disposables.add(app.project.onDidChangeFiles((folders) => this.#filesChanged(folders)));
		this.#disposables.add(
			app.fileDecorations.register({
				id: 'git',
				provide: (path, isFolder) =>
					this.#ignoredDecoration(path) ?? (isFolder ? this.#folderDecoration(path) : this.#decorations.get(this.#key(path)))
			})
		);
		const onFocus = () => this.scheduleRefresh();
		window.addEventListener('focus', onFocus);
		this.#disposables.add({ dispose: () => window.removeEventListener('focus', onFocus) });
		this.#disposables.add(app.settings.watch('git.autoFetch', () => this.#scheduleAutoFetch()));
		this.#disposables.add(app.settings.watch('git.fadeIgnored', () => app.fileDecorations.refresh()));
		this.#disposables.add(app.settings.watch('git.searchDepth', () => void this.detect(true)));
		void this.#choices.load().finally(() => this.detect());
	}

	// What the panel and the commands show: the chosen repository.
	get root(): string | undefined {
		return this.active?.root;
	}
	get status(): GitStatus | undefined {
		return this.active?.status;
	}
	get branches(): GitBranch[] {
		return this.active?.branches ?? [];
	}
	get remotes(): { name: string; url: string }[] {
		return this.active?.remotes ?? [];
	}
	get items(): ChangeItem[] {
		return this.active?.items ?? [];
	}
	get branch(): string | undefined {
		return this.active?.branch;
	}
	get busy(): string | undefined {
		return this.active ? this.active.busy : this.#starting;
	}
	get message(): string {
		return this.active?.message ?? '';
	}
	set message(value: string) {
		if (this.active) this.active.message = value;
	}

	/** The repository a file belongs to. */
	repositoryOf(path: string): Repository | undefined {
		return innermost(this.repositories, path);
	}

	/** Makes a repository the one the panel and the commands are about. */
	select(repo: Repository): void {
		const folder = this.app.project.root;
		if (folder) {
			this.#choices.update((d) => {
				const { [this.#key(folder)]: _, ...others } = d.chosen;
				d.chosen = Object.fromEntries([...Object.entries(others).slice(-49), [this.#key(folder), repo.root]]);
			});
		}
		this.#activate(repo);
		void this.refresh(repo);
	}

	#activate(repo: Repository | undefined): void {
		this.active = repo;
		this.app.context.set('gitRepository', !!repo);
		this.app.context.set('gitHasRemote', !!repo?.remotes.length);
	}

	#key(path: string): string {
		return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
	}

	/** Looks for repositories. `again` keeps what is known, for a folder that is still open. */
	async detect(again = false): Promise<void> {
		const search = ++this.#search;
		const folder = this.app.project.root;
		if (!again) {
			this.repositories = [];
			this.#activate(undefined);
			this.checked = false;
			this.#rebuildDecorations();
		}
		if (!folder || isLivePath(folder) || !git.available()) {
			this.checked = true;
			return;
		}
		this.#searched = performance.now();
		let own: string | undefined;
		try {
			const info = await git.info(folder);
			if (search !== this.#search) return;
			this.gitVersion = info.gitVersion ?? undefined;
			own = info.root ?? undefined;
			this.problem = info.problem ?? undefined;
		} catch (error) {
			this.app.logs.scoped('git').warn(`git detection failed: ${nativeErrorMessage(error)}`);
		}
		if (search !== this.#search) return;
		this.app.context.set('gitFolderRepository', !!own && samePath(own, folder));
		const before = this.active;
		// Shown at once; searching subfolders can take a moment.
		if (own && !again) this.#found([own]);
		const depth = this.app.settings.get('git.searchDepth');
		if (this.gitVersion && depth > 0 && !isRemotePath(folder)) {
			const inside = await git.repositories(folder, depth).catch((error) => {
				this.app.logs.scoped('git').warn(`searching for repositories failed: ${nativeErrorMessage(error)}`);
				return [] as string[];
			});
			if (search !== this.#search) return;
			this.#found([...(own ? [own] : []), ...inside.filter((r) => !own || !samePath(r, own))], again || (!!before && this.active !== before));
		} else if (again) this.#found(own ? [own] : [], true);
		// Resting starts at the end: another search before that would throw this one away.
		this.#searched = performance.now();
		this.checked = true;
		this.#scheduleAutoFetch();
	}

	/** Looks at everything again: which repositories there are, and all of them. */
	async reload(): Promise<void> {
		await this.detect(true);
		await this.#refreshAll(this.repositories);
	}

	/** Takes over a list of repositories, keeping what is known about each. */
	#found(roots: string[], keepChoice = false): void {
		const known = this.repositories;
		const before = this.active;
		const list = roots.map((root) => known.find((r) => samePath(r.root, root)) ?? new Repository(root));
		for (const r of list) r.inner = roots.filter((other) => !samePath(other, r.root) && isUnder(other, r.root));
		this.repositories = list;
		if (!keepChoice || !this.active || !list.includes(this.active)) {
			const chosen = this.app.project.root && this.#choices.value.chosen[this.#key(this.app.project.root)];
			const open = this.app.editorArea.activeDocument?.resource;
			const own = list.find((r) => this.app.project.root && isUnder(this.app.project.root, r.root));
			this.#activate((chosen && list.find((r) => samePath(r.root, chosen))) || own || (open && innermost(list, open)) || list[0]);
		}
		this.app.context.set('gitRepositories', list.length > 1);
		this.checked = true;
		this.#rebuildDecorations();
		void this.#refreshAll(list.filter((r) => !known.includes(r) || (r === this.active && r !== before)));
	}

	#filesChanged(folders: string[]): void {
		if (!this.gitVersion) return;
		const touched = this.repositories.filter((r) => folders.some((f) => isUnder(f, r.root)));
		if (touched.length) this.#schedule(touched);
		// Outside every repository: one may have been cloned or removed there.
		if (this.app.project.root && folders.some((f) => !this.repositories.some((r) => isUnder(f, r.root)))) {
			this.#searchTimer ??= setTimeout(
				() => {
					this.#searchTimer = undefined;
					void this.detect(true);
				},
				Math.max(1000, REST - (performance.now() - this.#searched))
			);
		}
	}

	/** The chosen repository, and now and then the others too. */
	scheduleRefresh(): void {
		const all = performance.now() - this.#allSeen > REST_ALL;
		if (all) this.#allSeen = performance.now();
		this.#schedule(all ? this.repositories : this.active ? [this.active] : []);
	}

	#schedule(repos: Repository[]): void {
		for (const r of repos) this.#stale.add(r);
		if (!this.#stale.size) return;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			const stale = [...this.#stale].filter((r) => this.repositories.includes(r));
			this.#stale.clear();
			void this.#refreshAll(stale);
		}, 300);
	}

	/** Several at a time; the chosen one first. */
	async #refreshAll(repos: Repository[]): Promise<void> {
		const queue = [...repos].sort((a, b) => Number(b === this.active) - Number(a === this.active));
		await Promise.all(
			Array.from({ length: TOGETHER }, async () => {
				for (let r = queue.shift(); r; r = queue.shift()) await this.refresh(r);
			})
		);
	}

	/** Branches and remotes are only read for the chosen repository, or with `all`. */
	async refresh(repo = this.active, all = repo === this.active): Promise<void> {
		if (!repo) return;
		const { root } = repo;
		const turn = ++repo.looked;
		try {
			const [status, branches, remotes] = await Promise.all([git.status(root), all ? git.branches(root) : undefined, all ? git.remotes(root).catch(() => []) : undefined]);
			if (turn === repo.looked) repo.status = status;
			if (branches) repo.branches = branches;
			if (remotes) repo.remotes = remotes;
			if (!this.repositories.includes(repo)) return;
			if (repo === this.active) this.app.context.set('gitHasRemote', repo.remotes.length > 0);
			this.#rebuildDecorations();
		} catch (error) {
			this.app.logs.scoped('git').warn(`git status failed in ${root}: ${nativeErrorMessage(error)}`);
		}
	}

	#rebuildDecorations(): void {
		this.#decorations.clear();
		this.#folders.clear();
		this.#owners = this.repositories.map((r) => ({ key: this.#key(r.root), ignored: (r.status?.ignored ?? []).map((p) => this.#key(p)) })).sort((a, b) => b.key.length - a.key.length);
		const top = this.app.project.root;
		for (const item of this.repositories.flatMap((r) => r.items)) {
			// Staged-only files show their index letter; working-tree changes win otherwise.
			const key = this.#key(item.change.path);
			if (item.group === 'staged' && this.#decorations.has(key)) continue;
			this.#decorations.set(key, {
				color: item.color,
				badge: item.letter,
				tooltip: `${describeLetter(item.letter)}${item.group === 'staged' ? ' (staged)' : ''}`,
				strikethrough: item.letter === 'D'
			});
			for (let folder = dirname(item.change.path); top && isUnder(folder, top) && !samePath(folder, top); folder = dirname(folder)) {
				const k = this.#key(folder);
				// The folders above have it as well.
				if (this.#folders.has(k) && item.letter !== '!') break;
				this.#folders.set(k, item.color);
			}
		}
		this.app.fileDecorations.refresh();
	}

	/** Ignored files, and everything inside ignored folders, are shown faded. A repository in an ignored folder is not. */
	#ignoredDecoration(path: string): FileDecoration | undefined {
		if (!this.#owners.length || !this.app.settings.get('git.fadeIgnored')) return undefined;
		const key = this.#key(path);
		const owner = this.#owners.find((o) => key === o.key || key.startsWith(`${o.key}/`));
		const hit = owner?.ignored.some((i) => key === i || key.startsWith(`${i}/`));
		return hit ? { faded: true, tooltip: 'Ignored by git (.gitignore)' } : undefined;
	}

	#folderDecoration(path: string): FileDecoration | undefined {
		const color = this.#folders.get(this.#key(path));
		return color ? { color, badge: '•', tooltip: 'Contains changes' } : undefined;
	}

	#scheduleAutoFetch(): void {
		if (this.#fetchTimer) clearInterval(this.#fetchTimer);
		this.#fetchTimer = undefined;
		// The web version cannot reach remotes (web-git.ts).
		if (!this.repositories.length || !isTauri()) return;
		const minutes = this.app.settings.get('git.autoFetch');
		if (!minutes) return;
		this.#fetchTimer = setInterval(() => void this.#fetchAll(), minutes * 60_000);
	}

	async #fetchAll(): Promise<void> {
		if (this.#fetching) return;
		this.#fetching = true;
		try {
			for (const repo of this.repositories) if (!repo.busy) await this.remote('autoFetch', undefined, { quiet: true, repo });
		} finally {
			this.#fetching = false;
		}
	}

	/** Runs an operation on a repository (the chosen one by default) with a busy state and error reporting. */
	async run<T>(label: string, task: (root: string) => Promise<T>, options: { quiet?: boolean; repo?: Repository } = {}): Promise<T | undefined> {
		const repo = options.repo ?? this.active;
		if (!repo) return undefined;
		repo.busy = label;
		try {
			return await task(repo.root);
		} catch (error) {
			const message = nativeErrorMessage(error);
			const auth = /terminal prompts disabled|could not read Username|Authentication failed|403|401|Permission denied/i.test(message);
			if (!options.quiet) {
				this.app.notifications.error(
					`Git: ${label} failed${this.repositories.length > 1 ? ` in ${repo.name}` : ''}`,
					auth ? `${message}\n\nSign in with "Accounts: Sign In…" (the person icon in the toolbar), then try again.` : message
				);
			}
			return undefined;
		} finally {
			repo.busy = undefined;
			await this.refresh(repo);
		}
	}

	stage(paths: string[], repo?: Repository) {
		return this.run('Stage', (root) => git.stage(root, paths), { repo });
	}

	unstage(items: ChangeItem[]) {
		// A renamed file is two changes to git: without the old name, that one stays staged as deleted.
		const paths = items.flatMap(({ change }) => (change.origPath && change.index === 'R' ? [change.path, change.origPath] : [change.path]));
		return this.run('Unstage', (root) => git.unstage(root, paths));
	}

	async discard(items: ChangeItem[]): Promise<void> {
		const repo = this.active;
		if (!items.length || !repo) return;
		const untracked = items.filter((i) => i.letter === 'U').map((i) => i.change.path);
		const tracked = items.filter((i) => i.letter !== 'U').map((i) => i.change.path);
		const names = items.length === 1 ? `"${items[0]!.change.path.split(/[\\/]/).pop()}"` : t(`${items.length} files`);
		const choice = await this.app.dialogs.confirm({
			title: `Discard changes in ${names}?`,
			message: untracked.length
				? isTauri()
					? 'Changes are lost. Untracked files are moved to the trash.'
					: 'Changes are lost. Untracked files are deleted for good.'
				: 'Your changes are lost and the files go back to their last staged or committed state.',
			buttons: [
				{ id: 'discard', label: 'Discard Changes', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'discard') return;
		for (const { change } of items) await this.app.files.beforeWrite(change.path, 'discard');
		await this.run('Discard', (root) => git.discard(root, tracked, untracked), { repo });
	}

	/** Commits staged changes; with nothing staged, optionally stages everything first. `push` sends them on. */
	async commit(options: { amend?: boolean; push?: boolean } = {}): Promise<void> {
		const repo = this.active;
		if (!repo || repo.busy) return;
		const message = repo.message.trim();
		if (!message && !options.amend) {
			this.app.notifications.info('Enter a commit message first');
			return;
		}
		const items = repo.items;
		const staged = items.some((i) => i.group === 'staged');
		if (items.some((i) => i.group === 'conflicts')) {
			this.app.notifications.warn('Resolve the merge conflicts before committing');
			return;
		}
		let stageAll = false;
		if (!staged && !options.amend) {
			if (!items.length) {
				this.app.notifications.info('There are no changes to commit');
				return;
			}
			const smart = this.app.settings.get('git.smartCommit');
			if (!smart) {
				const choice = await this.app.dialogs.confirm({
					title: 'There are no staged changes',
					message: 'Stage all changes and commit them?',
					buttons: [
						{ id: 'yes', label: 'Stage All and Commit', kind: 'primary' },
						{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
					],
					cancelId: 'cancel'
				});
				if (choice !== 'yes') return;
			}
			stageAll = true;
		}
		if (!isTauri() && !(await this.#ensureIdentity(repo.root))) return;
		const done = await this.run('Commit', async (root) => {
			if (stageAll) await git.stage(root, items.map((i) => i.change.path));
			return git.commit(root, message || '', { amend: options.amend });
		}, { repo });
		if (done === undefined) return;
		repo.message = '';
		const pushed = options.push && (await this.push(repo));
		this.app.notifications.success(options.amend ? 'Commit amended' : pushed ? 'Committed and pushed' : 'Committed', message.split('\n')[0]);
	}

	/**
	 * Web version: git needs a name and email for commits. The command line
	 * asks for them; here the panel does, once per repository.
	 */
	async #ensureIdentity(root: string): Promise<boolean> {
		const known = await git.identity(root).catch(() => ({}) as { name?: string; email?: string });
		if (known.name && known.email) return true;
		const name = await this.app.dialogs.prompt({
			title: 'Your name for commits',
			message: 'Git records who made each commit. This is saved in this repository only.',
			value: known.name ?? '',
			validate: (v) => (v.trim() ? undefined : 'Enter a name')
		});
		if (!name) return false;
		const email = await this.app.dialogs.prompt({
			title: 'Your email for commits',
			value: known.email ?? '',
			placeholder: 'you@example.com',
			validate: (v) => (/^[^\s@]+@[^\s@]+$/.test(v.trim()) ? undefined : 'Enter an email address')
		});
		if (!email) return false;
		await git.setIdentity(root, name.trim(), email.trim());
		return true;
	}

	async remote(action: GitRemoteAction, branch?: string, options: { quiet?: boolean; repo?: Repository } = {}): Promise<boolean> {
		const labels: Record<GitRemoteAction, string> = {
			fetch: 'Fetch',
			autoFetch: 'Fetch',
			pull: 'Pull',
			pullRebase: 'Pull (rebase)',
			push: 'Push',
			publish: 'Publish Branch',
			checkout: 'Checkout',
			createBranch: 'Create Branch',
			init: 'Initialize Repository',
			stash: 'Stash',
			stashPop: 'Pop Stash'
		};
		const result = await this.run(labels[action], (root) => git.remote(root, action, branch), options);
		return result !== undefined;
	}

	/** Makes the open folder itself a repository. */
	async init(): Promise<void> {
		const folder = this.app.project.root;
		if (!folder || this.#starting) return;
		this.#starting = 'Initialize Repository';
		try {
			await git.remote(folder, 'init');
			this.#choices.update((d) => void (d.chosen = { ...d.chosen, [this.#key(folder)]: folder }));
			await this.detect();
		} catch (error) {
			this.app.notifications.error('Git: Initialize Repository failed', nativeErrorMessage(error));
		} finally {
			this.#starting = undefined;
		}
	}

	/** Pushes; a branch or repository that is not on a remote yet is published. */
	async push(repo = this.active): Promise<boolean> {
		if (!repo) return false;
		if (repo !== this.active) await this.refresh(repo, true);
		if (!repo.remotes.length) return publishRepository(this.app, this, repo);
		if (repo.status?.upstream || !repo.status?.branch) return this.remote('push', undefined, { repo });
		return this.remote('publish', repo.status.branch, { repo });
	}

	/** Pull, then push; publishes a branch without upstream. */
	async sync(repo = this.active): Promise<void> {
		const status = repo?.status;
		if (!status?.branch) return;
		if (!status.upstream) {
			await this.remote('publish', status.branch, { repo });
			return;
		}
		if (status.behind > 0 && !(await this.remote('pull', undefined, { repo }))) return;
		if (status.ahead > 0 || status.behind === 0) await this.remote('push', undefined, { repo });
	}

	dispose(): void {
		if (this.#timer) clearTimeout(this.#timer);
		if (this.#searchTimer) clearTimeout(this.#searchTimer);
		if (this.#fetchTimer) clearInterval(this.#fetchTimer);
		this.#search++;
		void this.#choices.flush();
		this.#disposables.dispose();
		for (const key of ['gitRepository', 'gitRepositories', 'gitFolderRepository']) this.app.context.set(key, false);
	}
}
