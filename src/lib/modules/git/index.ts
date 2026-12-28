import { t } from '#lib/i18n/index.ts';
import GitBranch from '@lucide/svelte/icons/git-branch';
import GitCompare from '@lucide/svelte/icons/git-compare';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { textDocument, textSession } from '#lib/modules/text-files/index.ts';
import History from '@lucide/svelte/icons/history';
import GitMerge from '@lucide/svelte/icons/git-merge';
import UserPen from '@lucide/svelte/icons/user-pen';
import { gitState, type DiffModel, type FileHistoryModel } from './state.svelte';
import { publishRepository } from './publish';
import { isMobile } from '#lib/core/platform/platform.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'git.autoFetch': number;
		'git.smartCommit': boolean;
		'git.fadeIgnored': boolean;
		'git.searchDepth': number;
		'git.commitButton': 'commit' | 'commitPush';
	}
}

export const GIT_PANEL = 'git.panel';
export const GIT_DIFF = 'git.diff';
export const GIT_MERGE = 'git.merge';
export const GIT_HISTORY = 'git.history';
export const GIT_BLAME = 'git.blame';

/**
 * Source control for the open project through the git command line:
 * status, stage, commit, branches, pull, push and diffs, like VS Code.
 */
export const gitModule: ModuleDefinition = {
	id: 'git',
	name: 'Source Control',
	category: 'Tools',
	description: 'Git status, staging, commits, branches, pull and push for the open project folder.',
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.settings.register([
				{
					key: 'git.autoFetch',
					title: 'Auto Fetch',
					description: 'Fetch from the remote every few minutes. 0 turns it off.',
					category: 'Source Control',
					type: 'number',
					default: 0,
					min: 0,
					max: 120,
					step: 1
				},
				{
					key: 'git.fadeIgnored',
					title: 'Fade Ignored Files',
					description: 'Show files and folders that git ignores (.gitignore) dimmed in the explorer.',
					category: 'Source Control',
					type: 'boolean',
					default: true
				},
				{
					key: 'git.smartCommit',
					title: 'Smart Commit',
					description: 'When nothing is staged, commit all changes without asking.',
					category: 'Source Control',
					type: 'boolean',
					default: false
				},
				{
					key: 'git.commitButton',
					title: 'Commit Button',
					description: 'What the Commit button and Ctrl+Enter do. The arrow next to the button changes it too. The web version cannot push.',
					category: 'Source Control',
					type: 'enum',
					default: 'commit',
					options: [
						{ value: 'commit', label: 'Commit' },
						{ value: 'commitPush', label: 'Commit & Push' }
					]
				},
				{
					key: 'git.searchDepth',
					title: 'Search Subfolders for Repositories',
					description: 'How many folders deep to look for Git repositories in the open folder. 0 only uses the open folder itself.',
					category: 'Source Control',
					type: 'number',
					default: 4,
					min: 0,
					max: 8,
					step: 1
				}
			])
		);
		subs.add(
			app.panels.register({
				id: GIT_PANEL,
				title: 'Source Control',
				icon: GitBranch,
				defaultLocation: 'left',
				toggleKeybinding: 'Mod+Shift+G',
				owner: id,
				component: () => import('./GitPanel.svelte')
			})
		);
		subs.add(
			app.toolbar.register({
				id: 'git.toggle',
				situational: true, hiddenByDefault: isMobile, needs: 'gitRepository || gitRepositories', needsText: 'no Git repository in this folder',
				label: 'Source Control',
				zone: ToolbarZones.start,
				order: 16,
				icon: GitBranch,
				command: `workbench.panel.${GIT_PANEL}.toggle`,
				toggled: `panelShown.${GIT_PANEL}`,
				owner: id
			})
		);
		subs.add(
			app.editors.register({
				typeId: GIT_DIFF,
				label: 'Diff',
				icon: GitCompare,
				owner: id,
				component: () => import('./DiffEditor.svelte'),
				session: {
					save: (document) => document.model,
					restore: (state) => {
						const s = state as Partial<DiffModel>;
						if (typeof s?.root !== 'string' || typeof s.path !== 'string') return undefined;
						return diffDocument({ root: s.root, path: s.path, staged: s.staged === true });
					}
				}
			})
		);

		subs.add(app.editors.register({ typeId: GIT_MERGE, label: 'Merge Conflicts', icon: GitMerge, owner: id, component: () => import('./MergeEditor.svelte'), session: textSession(app, GIT_MERGE) }));
		const restoreHistory = (type: string) => (state: unknown) => {
			const s = state as Partial<FileHistoryModel>;
			return typeof s?.root === 'string' && typeof s.path === 'string' ? historyDocument(type, { root: s.root, path: s.path }) : undefined;
		};
		subs.add(app.editors.register({ typeId: GIT_HISTORY, label: 'File History', icon: History, owner: id, component: () => import('./HistoryEditor.svelte'), session: { save: (d) => d.model, restore: restoreHistory(GIT_HISTORY) } }));
		subs.add(app.editors.register({ typeId: GIT_BLAME, label: 'Lines by Author', icon: UserPen, owner: id, component: () => import('./BlameEditor.svelte'), session: { save: (d) => d.model, restore: restoreHistory(GIT_BLAME) } }));
		subs.add(
			app.menus.registerItems([
				{ menu: 'explorer/context', command: 'git.fileHistory', title: 'Git History', group: '4_path', order: 7, when: 'gitRepository && explorerIsFile && !explorerMulti && !explorerInArchive' },
				{ menu: 'editor/tab/context', command: 'git.fileHistory', title: 'Git History', group: '4_path', order: 5, when: 'gitRepository && activeEditorHasPath' },
				{ menu: 'editor/tab/context', command: 'git.blame', title: 'Who Changed Each Line', group: '4_path', order: 6, when: 'isTauri && gitRepository && activeEditorHasPath' }
			])
		);

		const repo = 'gitRepository';
		const commands = [
			{ id: 'git.refresh', title: 'Refresh', enablement: repo },
			{ id: 'git.commit', title: 'Commit', enablement: repo },
			{ id: 'git.commitPush', when: 'isTauri', title: 'Commit & Push', enablement: repo },
			{ id: 'git.selectRepository', title: 'Switch Repository…', enablement: 'gitRepositories' },
			{ id: 'git.commitAmend', title: 'Commit (Amend)', enablement: repo },
			{ id: 'git.stageAll', title: 'Stage All Changes', enablement: repo },
			{ id: 'git.unstageAll', title: 'Unstage All Changes', enablement: repo },
			{ id: 'git.pull', when: 'isTauri', title: 'Pull', enablement: repo },
			{ id: 'git.pullRebase', when: 'isTauri', title: 'Pull (Rebase)', enablement: repo },
			{ id: 'git.push', when: 'isTauri', title: 'Push', enablement: repo },
			{ id: 'git.publishRepository', when: 'isTauri', title: 'Publish to GitHub, GitLab or Another Host…', enablement: repo },
			{ id: 'git.sync', when: 'isTauri', title: 'Sync', enablement: repo },
			{ id: 'git.fetch', when: 'isTauri', title: 'Fetch', enablement: repo },
			{ id: 'git.checkout', title: 'Checkout to…', enablement: repo },
			{ id: 'git.createBranch', title: 'Create Branch…', enablement: repo },
			{ id: 'git.stash', title: 'Stash', enablement: repo },
			{ id: 'git.stashPop', title: 'Pop Latest Stash', enablement: repo },
			{ id: 'git.clone', when: 'isTauri', title: 'Clone Repository…' },
			{ id: 'git.init', title: 'Initialize Repository', enablement: 'projectOpen && !gitFolderRepository' },
			{ id: 'git.openDiff', title: 'Open Changes', hideFromPalette: true },
			{ id: 'git.resolve', title: 'Solve Merge Conflicts in This File', enablement: repo },
			{ id: 'git.fileHistory', title: 'Show History of This File', enablement: repo },
			{ id: 'git.blame', when: 'isTauri', title: 'Show Who Changed Each Line', enablement: repo }
		];
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'Git', owner: id }));

		subs.add(
			app.statusBar.register({
				id: 'git.branch',
				name: 'Git Branch',
				alignment: 'left',
				priority: 90,
				icon: GitBranch,
				when: repo,
				text: () => {
					const m = gitState.model;
					const status = m?.status;
					if (!m?.branch) return '';
					const sync = status?.upstream ? ` ${status.behind}↓ ${status.ahead}↑` : '';
					const name = m.repositories.length > 1 ? `${m.active!.name}: ` : '';
					return `${name}${m.branch}${m.busy ? ' …' : ''}${sync}`;
				},
				tooltip: () => {
					const m = gitState.model;
					if (m?.busy) return `${m.busy}…`;
					return m?.status?.upstream ? `Branch ${m.branch}, tracking ${m.status.upstream}. Click to switch branch.` : 'Click to switch branch';
				},
				command: 'git.checkout'
			})
		);
	},

	async activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		const { GitModel } = await import('./git-model.svelte');
		const m = new GitModel(app);
		gitState.model = m;
		subs.add({
			dispose: () => {
				m.dispose();
				if (gitState.model === m) gitState.model = undefined;
			}
		});
		const set = (command: string, handler: (...args: unknown[]) => unknown) => subs.add(app.commands.setHandler(command, handler));

		set('git.refresh', () => m.reload());
		set('git.commit', () => m.commit());
		set('git.commitPush', () => m.commit({ push: true }));
		set('git.commitAmend', () => m.commit({ amend: true }));
		set('git.stageAll', () => m.stage(m.items.filter((i) => i.group === 'changes').map((i) => i.change.path)));
		set('git.unstageAll', () => m.unstage(m.items.filter((i) => i.group === 'staged')));
		set('git.pull', () => m.remote('pull'));
		set('git.pullRebase', () => m.remote('pullRebase'));
		set('git.push', () => m.push());
		set('git.publishRepository', () => publishRepository(app, m));
		set('git.sync', () => m.sync());
		set('git.fetch', () => m.remote('fetch'));
		set('git.stash', () => m.remote('stash'));
		set('git.stashPop', () => m.remote('stashPop'));
		set('git.init', () => m.init());
		set('git.clone', async () => (await import('./clone')).cloneRepository(app));
		set('git.selectRepository', async () => {
			const picked = await app.quickInput.show({
				placeholder: 'Repository to work in',
				items: m.repositories.map((r) => ({ id: r.root, label: r.name, description: [app.project.relative(r.root), r.branch, r.changed ? t(`${r.changed} changed`) : ''].filter(Boolean).join(', ') }))
			});
			const repo = m.repositories.find((r) => r.root === picked?.id);
			if (repo) m.select(repo);
		});

		const createBranch = async () => {
			const name = await app.dialogs.prompt({
				title: 'Create Branch',
				message: 'The new branch starts at the current commit and is checked out.',
				placeholder: 'Branch name',
				okLabel: 'Create',
				validate: (v) =>
					!v.trim()
						? 'Enter a name'
						: /[\s~^:?*[\\]|\.\.|^[-/]|[/.]$|\.lock$/.test(v.trim())
							? 'This is not a valid branch name'
							: m.branches.some((b) => !b.remote && b.name === v.trim())
								? 'A branch with this name already exists'
								: undefined
			});
			if (name) await m.remote('createBranch', name.trim());
		};
		set('git.createBranch', createBranch);
		set('git.checkout', async () => {
			await m.refresh();
			const current = m.status?.branch;
			const items = [
				{ id: '+new', label: 'Create new branch…', group: 'Actions' },
				...m.branches
					.filter((b) => b.name !== current && !b.name.endsWith('/HEAD'))
					.map((b) => ({
						id: b.name,
						label: b.name,
						description: b.remote ? 'remote branch' : b.upstream ? `tracks ${b.upstream}` : undefined,
						group: b.remote ? 'Remote branches' : 'Branches'
					}))
			];
			const picked = await app.quickInput.show({ placeholder: current ? `Current branch: ${current}. Select a branch to check out` : 'Select a branch', items });
			if (!picked) return;
			if (picked.id === '+new') return createBranch();
			await m.remote('checkout', picked.id);
		});
		/** The file a command is for: a path, the tab of a view, or the active editor. */
		const fileOf = (arg: unknown) => (typeof arg === 'string' ? (app.editorArea.documentOfView(arg)?.resource ?? arg) : app.editorArea.activeDocument?.resource);
		const rootOf = (path: string) => {
			const root = m.repositoryOf(path)?.root;
			if (!root) app.notifications.info('This file is not in a Git repository');
			return root;
		};
		set('git.resolve', async (arg) => {
			const path = fileOf(arg);
			const init = path && (await textDocument(app, path, GIT_MERGE));
			if (init) app.editorArea.open({ ...init, title: `${basename(path)} (Merge)` });
		});
		set('git.fileHistory', (arg, hash) => {
			const path = fileOf(arg);
			const root = path && rootOf(path);
			if (root) app.editorArea.open(historyDocument(GIT_HISTORY, { root, path, hash: typeof hash === 'string' && /^[0-9a-f]{7,}$/.test(hash) ? hash : undefined }));
		});
		set('git.blame', (arg) => {
			const path = fileOf(arg);
			const root = path && rootOf(path);
			if (root) app.editorArea.open(historyDocument(GIT_BLAME, { root, path }));
		});
		set('git.openDiff', (path, staged) => {
			// A change of the chosen repository can itself be a repository (a submodule).
			const root = typeof path === 'string' && (m.items.some((i) => i.change.path === path) ? m.root : rootOf(path));
			if (!root || typeof path !== 'string') return;
			app.editorArea.open(diffDocument({ root, path, staged: staged === true }));
		});
	}
};

function historyDocument(typeId: string, model: FileHistoryModel) {
	return {
		typeId,
		title: `${basename(model.path)} (${typeId === GIT_BLAME ? 'Authors' : 'History'})`,
		resource: model.path,
		singletonKey: `${typeId}:${model.path.toLowerCase()}:${model.hash ?? ''}`,
		model
	};
}

function diffDocument(model: DiffModel) {
	return {
		typeId: GIT_DIFF,
		title: `${basename(model.path)} (${model.staged ? 'Staged' : 'Working Tree'})`,
		resource: model.path,
		singletonKey: `${GIT_DIFF}:${model.staged ? 'index' : 'tree'}:${model.path.toLowerCase()}`,
		model
	};
}
