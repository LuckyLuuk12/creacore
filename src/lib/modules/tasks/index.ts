import ListTodo from '@lucide/svelte/icons/list-todo';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';

export const TASKS_EDITOR = 'tasks.editor';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'tasks.inbox': string;
	}
}

/** Tasks: the `- [ ]` lines of all notes as a list or a board. The notes stay the only storage. */
export const tasksModule: ModuleDefinition = {
	id: 'tasks',
	name: 'Tasks',
	category: 'Tools',
	description: 'Collects the tasks (- [ ]) of all your notes in one list or board. Ticking, moving and dating a task changes the line in its note.',
	dependencies: ['markdown', 'text-files'],

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(app.settings.register([{ key: 'tasks.inbox', title: 'Note for New Tasks', description: 'New tasks are added at the end of this note in the open folder.', category: 'Tasks', type: 'string', default: 'Tasks.md' }]));
		const tasks = () => ({ typeId: TASKS_EDITOR, title: 'Tasks', resource: undefined, singletonKey: TASKS_EDITOR, model: {} });
		subs.add(app.editors.register({ typeId: TASKS_EDITOR, label: 'Tasks', icon: ListTodo, owner: id, component: () => import('./TasksEditor.svelte'), session: { save: () => ({}), restore: tasks } }));
		subs.add(app.commands.register({ id: 'tasks.show', title: 'Show Tasks', category: 'Tasks', icon: ListTodo, owner: id, handler: () => void app.editorArea.open(tasks()) }));
		subs.add(app.toolbar.register({ id: 'tasks.show', label: 'Tasks', icon: ListTodo, zone: ToolbarZones.start, order: 23, hiddenByDefault: true, command: 'tasks.show', owner: id }));
	}
};
