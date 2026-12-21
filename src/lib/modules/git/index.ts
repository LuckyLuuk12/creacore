import GitBranch from '@lucide/svelte/icons/git-branch';
import GitCompare from '@lucide/svelte/icons/git-compare';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { gitState, type DiffModel } from './state.svelte';
import { publishRepository } from './publish';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'git.autoFetch': number;
		'git.smartCommit': boolean;
		'git.fadeIgnored': boolean;
	}
}

export const GIT_PANEL = 'git.panel';
export const GIT_DIFF = 'git.diff';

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
				hiddenByDefault: true,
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

		const repo = 'gitRepository';
		const commands = [
			{ id: 'git.refresh', title: 'Refresh', enablement: repo },
			{ id: 'git.commit', title: 'Commit', enablement: repo },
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
			{ id: 'git.init', title: 'Initialize Repository', enablement: 'projectOpen && !gitRepository' },
			{ id: 'git.openDiff', title: 'Open Changes', hideFromPalette: true }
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
					return `${m.branch}${m.busy ? ' …' : ''}${sync}`;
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

		set('git.refresh', () => m.refresh());
		set('git.commit', () => m.commit());
		set('git.commitAmend', () => m.commit({ amend: true }));
		set('git.stageAll', () => m.stage(m.items.filter((i) => i.group === 'changes').map((i) => i.change.path)));
		set('git.unstageAll', () => m.unstage(m.items.filter((i) => i.group === 'staged').map((i) => i.change.path)));
		set('git.pull', () => m.remote('pull'));
		set('git.pullRebase', () => m.remote('pullRebase'));
		set('git.push', () =>
			!m.remotes.length ? publishRepository(app, m) : m.status?.upstream || !m.status?.branch ? m.remote('push') : m.remote('publish', m.status.branch)
		);
		set('git.publishRepository', () => publishRepository(app, m));
		set('git.sync', () => m.sync());
		set('git.fetch', () => m.remote('fetch'));
		set('git.stash', () => m.remote('stash'));
		set('git.stashPop', () => m.remote('stashPop'));
		set('git.init', () => m.remote('init'));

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
		set('git.openDiff', (path, staged) => {
			const root = m.root;
			if (!root || typeof path !== 'string') return;
			app.editorArea.open(diffDocument({ root, path, staged: staged === true }));
		});
	}
};

function diffDocument(model: DiffModel) {
	return {
		typeId: GIT_DIFF,
		title: `${basename(model.path)} (${model.staged ? 'Staged' : 'Working Tree'})`,
		resource: model.path,
		singletonKey: `${GIT_DIFF}:${model.staged ? 'index' : 'tree'}:${model.path.toLowerCase()}`,
		model
	};
}
