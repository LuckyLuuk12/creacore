import BookOpen from '@lucide/svelte/icons/book-open';
import Globe from '@lucide/svelte/icons/globe';
import type { ModuleDefinition } from '#lib/app/module.ts';
import FilePen from '@lucide/svelte/icons/file-pen';
import { freePath } from '#lib/app/native-project.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'markdown.defaultView': string;
		'markdown.htmlDefaultView': string;
		'markdown.lineBreaks': boolean;
		'markdown.showProperties': boolean;
		'markdown.saveInputChanges': boolean;
	}
}

export const MARKDOWN_EDITOR = 'markdown.editor';
export const HTML_EDITOR = 'markdown.html';

const VIEW_OPTIONS = [
	{ value: 'preview', label: 'Preview' },
	{ value: 'split', label: 'Source and Preview' },
	{ value: 'source', label: 'Source' }
];

/**
 * Markdown and HTML: notes render the way Obsidian and GitHub show them
 * (callouts, wikilinks, embeds, tasks, math, diagrams, footnotes, front
 * matter) with Meta Bind fields that change the note; HTML pages show in
 * a live preview served from their folder. Both edit in the code editor.
 */
export const markdownModule: ModuleDefinition = {
	id: 'markdown',
	name: 'Markdown and HTML Preview',
	category: 'Editors',
	description: 'Reads and edits notes like Obsidian (callouts, [[links]], embeds, math, Mermaid, Meta Bind inputs) and previews HTML pages as you type.',
	dependencies: ['text-files'],

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		const category = 'Markdown';
		subs.add(app.contents.register('notes', (path) => /\.(md|markdown|mdown|mkd)$/.test(path)));
		subs.add(
			app.settings.register([
				{ key: 'markdown.defaultView', title: 'Notes Open In', description: 'How Markdown files show when opened.', category, type: 'enum', options: VIEW_OPTIONS, default: 'preview' },
				{ key: 'markdown.htmlDefaultView', title: 'HTML Pages Open In', description: 'How HTML files show when opened.', category, type: 'enum', options: VIEW_OPTIONS, default: 'split' },
				{ key: 'markdown.lineBreaks', title: 'Keep Line Breaks', description: 'A single line break in a paragraph shows as a break, as in Obsidian. Off: lines join, as on GitHub.', category, type: 'boolean', default: true },
				{ key: 'markdown.showProperties', title: 'Show Properties', description: 'Show the front matter (properties) of a note above its text.', category, type: 'boolean', default: true },
				{ key: 'markdown.saveInputChanges', title: 'Save Changes From Inputs', description: 'Save the note when a checkbox or Meta Bind input changes it, as Obsidian does.', category, type: 'boolean', default: true }
			])
		);

		const component = () => import('./MarkdownEditor.svelte');
		subs.add(
			app.editors.register({
				typeId: MARKDOWN_EDITOR,
				label: 'Markdown',
				icon: BookOpen,
				owner: ctx.id,
				component,
				files: { extensions: ['md', 'markdown', 'mdown', 'mkd'], priority: 'default', open: (path) => textDocument(app, path, MARKDOWN_EDITOR) },
				session: textSession(app, MARKDOWN_EDITOR)
			})
		);
		subs.add(
			app.editors.register({
				typeId: HTML_EDITOR,
				label: 'HTML Preview',
				icon: Globe,
				owner: ctx.id,
				component,
				files: { extensions: ['html', 'htm', 'xhtml'], priority: 'default', open: (path) => textDocument(app, path, HTML_EDITOR) },
				session: textSession(app, HTML_EDITOR)
			})
		);
		subs.add(
			app.commands.register({
				id: 'markdown.newNote',
				title: 'New Markdown Note',
				category: 'File',
				icon: FilePen,
				owner: ctx.id,
				handler: async () => {
					const root = app.project.root;
					if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(''), 'Untitled.md', false, MARKDOWN_EDITOR));
					const path = await freePath(root, 'Untitled.md');
					await app.files.create(path, false);
					await app.run('file.openPath', path, MARKDOWN_EDITOR);
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'markdown.newNote', title: 'Markdown Note', group: '3_types', order: 1 }]));
	},

	activate(ctx) {
		ctx.log.info('Markdown module activated');
	}
};
