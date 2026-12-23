import BookOpen from '@lucide/svelte/icons/book-open';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';

export const BOOK_READER = 'ebooks.reader';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'ebooks.fontSize': number;
		'ebooks.font': 'book' | 'serif' | 'sans';
		'ebooks.colors': 'app' | 'paper' | 'sepia';
		'ebooks.width': number;
		'ebooks.contents': boolean;
	}
}

const bookDocument = (path: string): DocumentInit => ({ typeId: BOOK_READER, title: basename(path), resource: path, singletonKey: `${BOOK_READER}:${path}` });

/** Reads EPUB books, and remembers where one was. */
export const ebooksModule: ModuleDefinition = {
	id: 'ebooks',
	name: 'E-books',
	category: 'Editors',
	description: 'Reads e-books (.epub): contents, search, letter size and colours to your liking, and it opens where you stopped.',
	enabledByDefault: false,
	suggestFor: { files: ['epub'] },

	register({ app, subscriptions: subs, id }) {
		const category = 'E-books';
		subs.add(
			app.settings.register([
				{ key: 'ebooks.fontSize', type: 'number', default: 18, min: 10, max: 40, title: 'Letter Size', description: 'Size of the text in books, in pixels.', category },
				{
					key: 'ebooks.font',
					type: 'enum',
					default: 'book',
					options: [
						{ value: 'book', label: 'As the book has it' },
						{ value: 'serif', label: 'With serifs' },
						{ value: 'sans', label: 'Without serifs' }
					],
					title: 'Letters',
					description: 'The kind of letters in books.',
					category
				},
				{
					key: 'ebooks.colors',
					type: 'enum',
					default: 'app',
					options: [
						{ value: 'app', label: 'Of the app' },
						{ value: 'paper', label: 'White paper' },
						{ value: 'sepia', label: 'Sepia' }
					],
					title: 'Colours',
					description: 'The colours to read in. On white paper a book keeps its own colours.',
					category
				},
				{ key: 'ebooks.width', type: 'number', default: 700, min: 300, max: 2000, title: 'Widest Line', description: 'Lines of a book get no wider than this, in pixels.', category },
				{ key: 'ebooks.contents', type: 'boolean', default: true, title: 'Show Contents', description: 'Show the list of chapters beside a book.', category }
			])
		);
		subs.add(
			app.editors.register({
				typeId: BOOK_READER,
				label: 'Book',
				icon: BookOpen,
				owner: id,
				component: () => import('./BookReader.svelte'),
				files: { extensions: ['epub'], first: ['epub'], priority: 'default', open: async (path) => bookDocument(path) },
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown } | undefined)?.path;
						return typeof path === 'string' ? bookDocument(path) : undefined;
					}
				}
			})
		);
	}
};
