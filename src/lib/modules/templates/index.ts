import FolderPlus from '@lucide/svelte/icons/folder-plus';
import type { ModuleParts } from '#lib/app/module.ts';
import { ensureFolder } from '#lib/app/native-project.ts';
import { openFolder } from '#lib/app/native.ts';
import { ownFolder, Templates, templatesState } from './templates.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'templates.location': string;
		'templates.open': 'here' | 'window' | 'no';
		'templates.git': boolean;
		'templates.lookup': boolean;
		'templates.author': string;
		'templates.package': string;
		'templates.builtin': boolean;
		'templates.folder': string;
		'templates.repositories': string[];
	}
}

export const NEW_PROJECT = 'templates.newProject';

/** New projects from a form: templates of CreaCore, own folders and repositories. */
export const templatesParts: ModuleParts = {
	register({ app, subscriptions: subs, id }) {
		const category = 'Project Templates';
		subs.add(
			app.settings.register([
				{ key: 'templates.location', type: 'string', default: '', title: 'Folder for New Projects', description: 'Where a new project goes unless you choose another folder. Empty takes the folder that your last project is in.', category, placeholder: 'C:\\Projects' },
				{
					key: 'templates.open',
					type: 'enum',
					default: 'here',
					title: 'Open New Projects',
					description: 'What happens when a project is made.',
					category,
					options: [
						{ value: 'here', label: 'In this window' },
						{ value: 'window', label: 'In a new window' },
						{ value: 'no', label: 'Do not open' }
					]
				},
				{ key: 'templates.git', type: 'boolean', default: true, title: 'Start a Git Repository', description: 'Make new projects a git repository. The form can still turn it off.', category },
				{ key: 'templates.lookup', type: 'boolean', default: true, title: 'Look Up Versions', description: 'Ask Paper, Fabric, NeoForge and Gradle for their newest versions. Without this, the versions that CreaCore knows are used.', category },
				{ key: 'templates.author', type: 'string', default: '', title: 'Author', description: 'Filled in for you in forms that ask for the author.', category },
				{ key: 'templates.package', type: 'string', default: '', title: 'Start of Packages and App Ids', description: 'Used in place of com.example, for instance io.github.yourname.', category, placeholder: 'com.example', keywords: 'group domain identifier' },
				{ key: 'templates.builtin', type: 'boolean', default: true, title: 'Show Templates of CreaCore', description: 'Turn this off to see only your own templates and repositories.', category },
				{ key: 'templates.folder', type: 'string', default: '', title: 'Folder of Your Templates', description: 'Every folder in it is a template. Empty is "CreaCore Templates" in Documents.', category },
				{ key: 'templates.repositories', type: 'json', default: [], title: 'Repositories', description: 'Git repositories to start projects from, such as "owner/name" or "owner/name#branch".', category, edit: { label: 'Add or Remove', command: NEW_PROJECT } }
			])
		);
		const service = () => (templatesState.service ??= new Templates(app));
		subs.add({
			dispose: () => {
				templatesState.service?.dispose();
				templatesState.service = undefined;
			}
		});
		subs.add(
			app.settings.onDidChange((event) => {
				if (event.keys.some((k) => k === 'templates.folder' || k === 'templates.repositories' || k === 'templates.builtin')) void templatesState.service?.load();
			})
		);
		subs.add(app.project.onDidChangeFiles((folders) => void (templatesState.service?.concerns(folders) && templatesState.service.load())));

		const page = () => ({ typeId: NEW_PROJECT, title: 'New Project', singletonKey: NEW_PROJECT, model: {} });
		subs.add(
			app.editors.register({
				typeId: NEW_PROJECT,
				label: 'New Project',
				icon: FolderPlus,
				owner: id,
				component: () => {
					service();
					return import('./NewProject.svelte');
				},
				session: { save: () => ({}), restore: page }
			})
		);
		const add = (command: string, title: string, run: () => unknown, more: { when?: string } = {}) =>
			subs.add(app.commands.register({ id: command, title, category: 'Templates', owner: id, icon: command === NEW_PROJECT ? FolderPlus : undefined, handler: run, ...more }));
		add(NEW_PROJECT, 'New Project…', () => {
			void service().load();
			app.editorArea.open(page());
		});
		add('templates.saveFolder', 'Save Folder as Template…', async () => {
			service();
			await (await import('./save')).saveAsTemplate(app, app.project.root);
		});
		add('templates.new', 'New Template…', async () => {
			service();
			await (await import('./save')).newTemplate(app);
		});
		add(
			'templates.openFolder',
			'Show Folder of My Templates',
			async () => {
				const folder = await ownFolder(app);
				if (!folder) return;
				await ensureFolder(folder);
				await openFolder(folder);
			},
			{ when: 'isTauri' }
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: NEW_PROJECT, title: 'Project…', group: '1_window', order: 0 }]));
	}
};
