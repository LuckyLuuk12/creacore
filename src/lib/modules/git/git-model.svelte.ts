import type { Application } from '#lib/app/application.svelte.ts';
import { git, nativeErrorMessage, type GitBranch, type GitChange, type GitRemoteAction, type GitStatus } from '#lib/app/native-project.ts';
import type { FileDecoration } from '#lib/core/decorations/file-decorations.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import { dirname, isUnder, samePath } from '#lib/core/paths/paths.ts';
import { isTauri } from '#lib/core/platform/platform.ts';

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

/**
 * Repository state for the open project folder: status, branches and the
 * commit message, refreshed when files change. Also decorates files in
 * the explorer.
 */
export class GitModel {
	/** Repository root, when the project is inside a repository. */
	root = $state<string | undefined>(undefined);
	gitVersion = $state<string | undefined>(undefined);
	status = $state<GitStatus | undefined>(undefined);
	branches = $state<GitBranch[]>([]);
	remotes = $state<{ name: string; url: string }[]>([]);
	message = $state('');
	/** Name of the running operation (shown as busy). */
	busy = $state<string | undefined>(undefined);
	checked = $state(false);

	#disposables = new DisposableStore();
	#timer: ReturnType<typeof setTimeout> | undefined;
	#fetchTimer: ReturnType<typeof setInterval> | undefined;
	#decorations = new Map<string, FileDecoration>();
	#folders = new Map<string, string>();

	constructor(private readonly app: Application) {
		this.#disposables.add(app.project.onDidChange(() => void this.detect()));
		this.#disposables.add(app.project.onDidChangeFiles(() => this.scheduleRefresh()));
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
		void this.detect();
	}

	get items(): ChangeItem[] {
		return groupChanges(this.status?.changes ?? []);
	}

	get branch(): string | undefined {
		return this.status?.branch ?? (this.status?.head ? this.status.head.slice(0, 8) : undefined);
	}

	#key(path: string): string {
		return path.replace(/\\/g, '/').toLowerCase();
	}

	async detect(): Promise<void> {
		const folder = this.app.project.root;
		this.root = undefined;
		this.status = undefined;
		this.branches = [];
		this.remotes = [];
		this.checked = false;
		this.#rebuildDecorations();
		if (!folder || !git.available()) {
			this.checked = true;
			return;
		}
		try {
			const info = await git.info(folder);
			if (folder !== this.app.project.root) return;
			this.gitVersion = info.gitVersion ?? undefined;
			this.root = info.root ?? undefined;
		} catch (error) {
			this.app.logs.scoped('git').warn(`git detection failed: ${nativeErrorMessage(error)}`);
		}
		this.checked = true;
		this.app.context.set('gitRepository', !!this.root);
		await this.refresh();
		this.#scheduleAutoFetch();
	}

	scheduleRefresh(): void {
		if (!this.root) return;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.refresh();
		}, 300);
	}

	async refresh(): Promise<void> {
		const root = this.root;
		if (!root) return;
		try {
			const [status, branches, remotes] = await Promise.all([git.status(root), git.branches(root), git.remotes(root).catch(() => [])]);
			if (root !== this.root) return;
			this.status = status;
			this.branches = branches;
			this.remotes = remotes;
			this.app.context.set('gitHasRemote', remotes.length > 0);
			this.#rebuildDecorations();
		} catch (error) {
			this.app.logs.scoped('git').warn(`git status failed: ${nativeErrorMessage(error)}`);
		}
	}

	#rebuildDecorations(): void {
		this.#decorations.clear();
		this.#folders.clear();
		this.#ignored = (this.status?.ignored ?? []).map((p) => this.#key(p));
		for (const item of this.items) {
			// Staged-only files show their index letter; working-tree changes win otherwise.
			const key = this.#key(item.change.path);
			if (item.group === 'staged' && this.#decorations.has(key)) continue;
			this.#decorations.set(key, {
				color: item.color,
				badge: item.letter,
				tooltip: `${describeLetter(item.letter)}${item.group === 'staged' ? ' (staged)' : ''}`,
				strikethrough: item.letter === 'D'
			});
			for (let folder = dirname(item.change.path); this.root && isUnder(folder, this.root) && !samePath(folder, this.root); folder = dirname(folder)) {
				const k = this.#key(folder);
				if (!this.#folders.has(k) || item.letter === '!') this.#folders.set(k, item.color);
			}
		}
		this.app.fileDecorations.refresh();
	}

	#ignored: string[] = [];

	/** Ignored files, and everything inside ignored folders, are shown faded. */
	#ignoredDecoration(path: string): FileDecoration | undefined {
		if (!this.#ignored.length || !this.app.settings.get('git.fadeIgnored')) return undefined;
		const key = this.#key(path);
		const hit = this.#ignored.some((i) => key === i || key.startsWith(`${i}/`));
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
		if (!this.root || !isTauri()) return;
		const minutes = this.app.settings.get('git.autoFetch');
		if (!minutes) return;
		this.#fetchTimer = setInterval(() => void this.remote('autoFetch', undefined, { quiet: true }), minutes * 60_000);
	}

	/** Runs an operation with a busy state and error reporting. */
	async run<T>(label: string, task: (root: string) => Promise<T>, options: { quiet?: boolean } = {}): Promise<T | undefined> {
		const root = this.root ?? this.app.project.root;
		if (!root) return undefined;
		this.busy = label;
		try {
			return await task(root);
		} catch (error) {
			const message = nativeErrorMessage(error);
			const auth = /terminal prompts disabled|could not read Username|Authentication failed|403|401|Permission denied/i.test(message);
			if (!options.quiet) {
				this.app.notifications.error(
					`Git: ${label} failed`,
					auth ? `${message}\n\nSign in with "Accounts: Sign In…" (the person icon in the toolbar), then try again.` : message
				);
			}
			return undefined;
		} finally {
			this.busy = undefined;
			await this.refresh();
		}
	}

	stage(paths: string[]) {
		return this.run('Stage', (root) => git.stage(root, paths));
	}

	unstage(paths: string[]) {
		return this.run('Unstage', (root) => git.unstage(root, paths));
	}

	async discard(items: ChangeItem[]): Promise<void> {
		if (!items.length) return;
		const untracked = items.filter((i) => i.letter === 'U').map((i) => i.change.path);
		const tracked = items.filter((i) => i.letter !== 'U').map((i) => i.change.path);
		const names = items.length === 1 ? `"${items[0]!.change.path.split(/[\\/]/).pop()}"` : `${items.length} files`;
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
		await this.run('Discard', (root) => git.discard(root, tracked, untracked));
	}

	/** Commits staged changes; with nothing staged, optionally stages everything first. */
	async commit(options: { amend?: boolean } = {}): Promise<void> {
		const message = this.message.trim();
		if (!message && !options.amend) {
			this.app.notifications.info('Enter a commit message first');
			return;
		}
		const items = this.items;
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
		if (!isTauri() && !(await this.#ensureIdentity())) return;
		const done = await this.run('Commit', async (root) => {
			if (stageAll) await git.stage(root, items.map((i) => i.change.path));
			return git.commit(root, message || '', { amend: options.amend });
		});
		if (done !== undefined) {
			this.message = '';
			this.app.notifications.success(options.amend ? 'Commit amended' : 'Committed', message.split('\n')[0]);
		}
	}

	/**
	 * Web version: git needs a name and email for commits. The command line
	 * asks for them; here the panel does, once per repository.
	 */
	async #ensureIdentity(): Promise<boolean> {
		const root = this.root;
		if (!root) return false;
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

	async remote(action: GitRemoteAction, branch?: string, options: { quiet?: boolean } = {}): Promise<boolean> {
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
		if (action === 'init' && result !== undefined) await this.detect();
		return result !== undefined;
	}

	/** Pull, then push; publishes a branch without upstream. */
	async sync(): Promise<void> {
		const status = this.status;
		if (!status?.branch) return;
		if (!status.upstream) {
			await this.remote('publish', status.branch);
			return;
		}
		if (status.behind > 0 && !(await this.remote('pull'))) return;
		if (status.ahead > 0 || status.behind === 0) await this.remote('push');
	}

	dispose(): void {
		if (this.#timer) clearTimeout(this.#timer);
		if (this.#fetchTimer) clearInterval(this.#fetchTimer);
		this.#disposables.dispose();
		this.app.context.set('gitRepository', false);
	}
}
