import CalendarDays from '@lucide/svelte/icons/calendar-days';
import Link from '@lucide/svelte/icons/link-2';
import Waypoints from '@lucide/svelte/icons/waypoints';
import FileStack from '@lucide/svelte/icons/file-stack';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, listFiles, readText, statPath, writeText } from '#lib/app/native-project.ts';
import { basename, dirname, join } from '#lib/core/paths/paths.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { activeCodeView } from '#lib/modules/text-files/code/views.ts';
import { linksPanel } from './note-index.svelte';
import { fillTemplate, formatDate } from './parse';
import { isMobile } from '#lib/core/platform/platform.ts';

export const LINKS_PANEL = 'notes.links';
export const GRAPH_EDITOR = 'notes.graph';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'notes.dailyFolder': string;
		'notes.dailyFormat': string;
		'notes.dailyTemplate': string;
		'notes.templates': string;
		/** The links panel closes while it has nothing to show. */
		'notes.linksAutoHide': boolean;
	}
}

/** Notes: backlinks, tags, a graph, daily notes and templates, on top of the Markdown editor. */
export const notesModule: ModuleDefinition = {
	id: 'notes',
	name: 'Notes',
	category: 'Tools',
	description: 'Shows which notes link to each other, as a list and as a graph, collects tags, and makes daily notes and notes from templates.',
	dependencies: ['markdown', 'text-files'],

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const category = 'Notes';
		subs.add(
			app.settings.register([
				{ key: 'notes.dailyFolder', title: 'Folder of Daily Notes', description: 'In the open folder. Made when it is not there.', category, type: 'string', default: 'Daily' },
				{ key: 'notes.dailyFormat', title: 'Name of Daily Notes', description: 'YYYY, MM, DD, dddd (weekday), MMMM (month), WW (week). A "/" makes folders.', category, type: 'string', default: 'YYYY-MM-DD' },
				{ key: 'notes.dailyTemplate', title: 'Template of Daily Notes', description: 'Path of a note to start from. Empty: only a heading.', category, type: 'string', default: '' },
				{ key: 'notes.templates', title: 'Folder of Templates', description: 'Notes in it can be used as a start. They may contain {{title}}, {{date}}, {{time}} and {{date:D MMMM YYYY}}.', category, type: 'string', default: 'Templates' },
				{ key: 'notes.linksAutoHide', title: 'Hide Empty Links Panel', description: 'Closes "Links and Tags" when the open file has no links and the folder has no tags. It comes back when there is something to show, unless you closed it.', category, type: 'boolean', default: true }
			])
		);
		subs.add(app.panels.register({ id: LINKS_PANEL, title: 'Links and Tags', icon: Link, defaultLocation: 'right', owner: id, component: () => import('./LinksPanel.svelte') }));
		subs.add(app.events.on('app:ready', () => void (linksPanel.restored = app.workbench.isPanelOpen(LINKS_PANEL))));
		const graph = () => ({ typeId: GRAPH_EDITOR, title: 'Graph of Notes', resource: undefined, singletonKey: GRAPH_EDITOR, model: {} });
		subs.add(app.editors.register({ typeId: GRAPH_EDITOR, label: 'Graph of Notes', icon: Waypoints, owner: id, component: () => import('./GraphEditor.svelte'), session: { save: () => ({}), restore: graph } }));
		subs.add(
			app.toolbar.register({ id: 'notes.links', label: 'Links and Tags', icon: Link, zone: ToolbarZones.start, order: 22, situational: true, hiddenByDefault: isMobile, needs: 'folderHas.notes', needsText: 'no notes in this folder', command: `workbench.panel.${LINKS_PANEL}.toggle`, toggled: `panelShown.${LINKS_PANEL}`, owner: id })
		);

		const root = (): string | undefined => {
			if (!app.project.root) app.notifications.info('Open a folder first', 'Notes are kept in the open folder.');
			return app.project.root;
		};
		const inside = (base: string, path: string) => join(base, ...path.split(/[\\/]/).filter((p) => p && p !== '.' && p !== '..'));

		const daily = async () => {
			const base = root();
			if (!base) return;
			try {
				const now = new Date();
				const format = app.settings.get('notes.dailyFormat') || 'YYYY-MM-DD';
				const path = inside(base, `${app.settings.get('notes.dailyFolder')}/${formatDate(now, format).replace(/[:*?"<>|]/g, '-')}.md`);
				if (!(await statPath(path).catch(() => null))) {
					const template = app.settings.get('notes.dailyTemplate');
					const title = basename(path).slice(0, -3);
					let text = `# ${title}\n\n`;
					if (template) {
						const from = inside(base, /\.\w+$/.test(template) ? template : `${template}.md`);
						text = fillTemplate(await readText(from), title, now);
					}
					await app.files.create(path, false);
					await writeText(path, text);
				}
				await app.run('file.openPath', path);
			} catch (error) {
				app.reportError(error, 'Could not open the daily note');
			}
		};

		/** Lets the person pick a template. */
		const pick = async (): Promise<string | undefined> => {
			const base = root();
			if (!base) return;
			const folder = inside(base, app.settings.get('notes.templates'));
			const { files } = await listFiles(folder).catch(() => ({ files: [] as string[] }));
			const notes = files.filter((f) => /\.(md|markdown)$/i.test(f));
			if (!notes.length) return void app.notifications.info('No templates yet', `Put notes in the folder "${app.settings.get('notes.templates')}" to use them as a start.`);
			const chosen = await app.quickInput.show({ placeholder: 'Template', items: notes.map((f) => ({ id: f, label: f.replace(/\.\w+$/, '') })) });
			return chosen ? join(folder, ...chosen.id.split('/')) : undefined;
		};

		const fromTemplate = async () => {
			try {
				const template = await pick();
				const base = app.project.root;
				if (!template || !base) return;
				const title = (await app.dialogs.prompt({ title: 'New Note From Template', placeholder: 'Name', okLabel: 'Create' }))?.trim().replace(/[\\/:*?"<>|]/g, '-');
				if (!title) return;
				const active = app.editorArea.activeDocument?.resource;
				const near = active && app.project.relative(active) !== active && /\.md$/i.test(active) ? dirname(active) : base;
				const path = await freePath(near, `${title}.md`);
				await app.files.create(path, false);
				await writeText(path, fillTemplate(await readText(template), title, new Date()));
				await app.run('file.openPath', path);
			} catch (error) {
				app.reportError(error, 'Could not make the note');
			}
		};

		const insert = async () => {
			const view = activeCodeView(app);
			const document = app.editorArea.activeDocument;
			if (!view || !document) return void app.notifications.info('No text open', 'Open a note in its source view first.');
			try {
				const template = await pick();
				if (!template) return;
				const text = fillTemplate((await readText(template)).replace(/\r\n/g, '\n'), document.title.replace(/\.\w+$/, ''), new Date());
				view.dispatch(view.state.replaceSelection(text), { userEvent: 'input', scrollIntoView: true });
				view.focus();
			} catch (error) {
				app.reportError(error, 'Could not insert the template');
			}
		};

		for (const c of [
			{ id: 'notes.daily', title: "Open Today's Note", icon: CalendarDays, handler: daily },
			{ id: 'notes.fromTemplate', title: 'New Note From Template', icon: FileStack, handler: fromTemplate },
			{ id: 'notes.insertTemplate', title: 'Insert Template', handler: insert },
			{ id: 'notes.showGraph', title: 'Show Graph of Notes', icon: Waypoints, handler: () => void app.editorArea.open(graph()) },
			{ id: 'notes.showLinks', title: 'Show Links and Tags', icon: Link, handler: () => app.workbench.showPanel(LINKS_PANEL) }
		])
			subs.add(app.commands.register({ ...c, category, owner: id }));
		subs.add(
			app.menus.registerItems([
				{ menu: 'file/new', command: 'notes.daily', title: "Today's Note", group: '3_types', order: 1.2 },
				{ menu: 'file/new', command: 'notes.fromTemplate', title: 'Note From Template', group: '3_types', order: 1.4 }
			])
		);
	}
};
