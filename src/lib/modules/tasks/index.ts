import ListTodo from '@lucide/svelte/icons/list-todo';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { isMobile } from '#lib/core/platform/platform.ts';
import { defaultColumns, type Column } from './columns';
import { linkTo } from './task-line';

export const TASKS_EDITOR = 'tasks.editor';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'tasks.inbox': string;
		'tasks.columns': Column[];
		'tasks.numbers': boolean;
		'tasks.subtasks': boolean;
		'tasks.cardText': boolean;
		'tasks.doneDate': boolean;
	}
}

/** Tasks: the `- [ ]` lines of all notes as a list or a board. The notes stay the only storage. */
export const tasksModule: ModuleDefinition = {
	id: 'tasks',
	name: 'Tasks',
	category: 'Tools',
	description: 'Collects the tasks (- [ ]) of all your notes in one list or board, with descriptions, links to files, tags and numbers. Whatever you change is written in the note itself.',
	dependencies: ['markdown', 'text-files'],

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const category = 'Tasks';
		subs.add(
			app.settings.register([
				{ key: 'tasks.inbox', title: 'Note for New Tasks', description: 'New tasks are added at the end of this note in the open folder.', category, type: 'string', default: 'Tasks.md' },
				{ key: 'tasks.numbers', title: 'Number Tasks', description: 'New tasks, and tasks you change on the board, get a number such as #12 to refer to them with. It is saved in the note as "🆔 12".', category, type: 'boolean', default: true },
				{ key: 'tasks.subtasks', title: 'Steps as Cards of Their Own', description: 'Tasks under another task also get their own card. Otherwise only those with a date or a number do.', category, type: 'boolean', default: false },
				{ key: 'tasks.cardText', title: 'Descriptions on Cards', description: 'Show the first lines of a description on the board.', category, type: 'boolean', default: true },
				{ key: 'tasks.doneDate', title: 'Write the Day a Task Is Done', description: 'Adds "✅" and the day to a task that is ticked, as the Tasks plugin of Obsidian does.', category, type: 'boolean', default: false },
				{ key: 'tasks.columns', title: 'Columns of the Board', description: 'Easier to change on the board itself. "status" is the character between the brackets of a task.', category, type: 'json', default: defaultColumns() }
			])
		);
		const tasks = () => ({ typeId: TASKS_EDITOR, title: 'Tasks', resource: undefined, singletonKey: TASKS_EDITOR, model: {} });
		const show = async (at: { file: string; line: number }) => {
			const { wanted } = await import('./tasks.svelte.ts');
			wanted.at = at;
			await app.editorArea.open(tasks());
		};
		subs.add(app.editors.register({ typeId: TASKS_EDITOR, label: 'Tasks', icon: ListTodo, owner: id, component: () => import('./TasksEditor.svelte'), session: { save: () => ({}), restore: tasks } }));
		subs.add(app.commands.register({ id: 'tasks.show', title: 'Show Tasks', category: 'Tasks', icon: ListTodo, owner: id, handler: () => void app.editorArea.open(tasks()) }));
		subs.add(
			app.commands.register({
				id: 'tasks.addForFile',
				title: 'New Task About This File…',
				category: 'Tasks',
				icon: ListTodo,
				owner: id,
				enablement: 'projectOpen',
				handler: async () => {
					const path = app.editorArea.activeDocument?.resource;
					const file = path && app.project.relative(path).replace(/\\/g, '/');
					const inside = file && file !== path.replace(/\\/g, '/') ? file : undefined;
					const text = (await app.dialogs.prompt({ title: 'New task', message: inside && `Linked to ${inside}`, placeholder: 'What is there to do?', okLabel: 'Add' }))?.trim();
					if (!text) return;
					const { taskList } = await import('./tasks.svelte.ts');
					const list = taskList(app);
					// Numbers need all notes, also when no board is open.
					const stop = list.index.use();
					try {
						await list.index.update();
						const at = await list.add(inside ? `${text}\n- ${linkTo(inside)}` : text);
						if (at) app.notifications.notify({ severity: 'success', title: 'Task added', message: text, actions: [{ label: 'Show', run: () => void show(at) }] });
					} finally {
						stop();
					}
				}
			})
		);
		subs.add(app.toolbar.register({ id: 'tasks.show', label: 'Tasks', icon: ListTodo, zone: ToolbarZones.start, order: 23, situational: true, hiddenByDefault: isMobile, needs: 'folderHas.notes', needsText: 'no notes in this folder', command: 'tasks.show', owner: id }));
	}
};
