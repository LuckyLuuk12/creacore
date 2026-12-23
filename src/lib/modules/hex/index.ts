import Binary from '@lucide/svelte/icons/binary';
import type { Application } from '#lib/app/application.svelte.ts';
import { isLockedInArchive } from '#lib/app/archives.ts';
import { openFile } from '#lib/app/editor-resolver.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { nativeErrorMessage, statPath } from '#lib/app/native-project.ts';
import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { HexModel } from './hex-model.svelte';

export const HEX_EDITOR = 'hex.editor';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'hex.columns': string;
		'hex.byteOrder': 'little' | 'big';
		'hex.inspector': boolean;
	}
}

function hexDocument(app: Application, path: string, size: number, edits?: [number, number][]): DocumentInit {
	const model = new HexModel(path, size, edits);
	model.readOnly = isLockedInArchive(app, path);
	return {
		typeId: HEX_EDITOR,
		title: basename(path),
		resource: path,
		singletonKey: `${HEX_EDITOR}:${path}`,
		model,
		dirty: model.dirty,
		save: async (document) => {
			model.path = document.resource ?? path;
			await model.save();
		}
	};
}

/** The bytes of any file. Also what files open in that nothing else can show. */
export const hexModule: ModuleDefinition = {
	id: 'hex',
	name: 'Hex Editor',
	category: 'Editors',
	description: 'Shows and changes the bytes of any file, also very large ones: search for text or bytes, and read the values at the cursor. Files that no other editor knows open in it.',

	register({ app, subscriptions: subs, id }) {
		const category = 'Hex Editor';
		subs.add(
			app.settings.register([
				{ key: 'hex.columns', type: 'enum', default: 'auto', title: 'Bytes on a Row', description: 'As many as fit, or always the same number.', category, options: [{ value: 'auto', label: 'As Many as Fit' }, ...['8', '16', '24', '32'].map((n) => ({ value: n, label: n }))] },
				{ key: 'hex.byteOrder', type: 'enum', default: 'little', title: 'Byte Order', description: 'How the values at the cursor are read from several bytes.', category, options: [{ value: 'little', label: 'Little Endian' }, { value: 'big', label: 'Big Endian' }] },
				{ key: 'hex.inspector', type: 'boolean', default: true, title: 'Show Values at the Cursor', description: 'Numbers, dates and characters made of the selected bytes, beside them.', category }
			])
		);
		subs.add(
			app.editors.register({
				typeId: HEX_EDITOR,
				label: 'Hex',
				icon: Binary,
				owner: id,
				component: () => import('./HexEditor.svelte'),
				files: {
					extensions: ['*'],
					priority: 'option',
					open: async (path) => {
						try {
							const entry = await statPath(path);
							if (entry && !entry.isDir) return hexDocument(app, path, entry.size);
							app.notifications.warn(`"${basename(path)}" is not there any more`);
						} catch (error) {
							app.notifications.warn(`Cannot open "${basename(path)}"`, nativeErrorMessage(error));
						}
						return undefined;
					}
				},
				session: {
					save: (document) => {
						const model = document.model as HexModel;
						return { path: document.resource, size: model.size, edits: model.edits.size <= 50_000 ? [...model.edits] : [], stamp: document.stamp };
					},
					losesChanges: (document) => (document.model as HexModel).edits.size > 50_000,
					restore: (state) => {
						const s = state as { path?: string; size?: number; edits?: [number, number][]; stamp?: string } | undefined;
						if (typeof s?.path !== 'string') return undefined;
						const init = hexDocument(app, s.path, Number(s.size) || 0, Array.isArray(s.edits) ? s.edits : undefined);
						void (init.model as HexModel).refresh();
						return { ...init, stamp: init.dirty ? s.stamp : undefined };
					}
				}
			})
		);
		subs.add(
			app.project.onDidChangeFiles((folders) => {
				for (const document of app.documents.all()) if (document.typeId === HEX_EDITOR && !document.dirty && document.resource && folders.some((f) => samePath(f, dirname(document.resource!)))) void (document.model as HexModel).refresh();
			})
		);
		subs.add(
			app.commands.register({
				id: 'hex.open',
				title: 'Open as Hex',
				category: 'File',
				icon: Binary,
				owner: id,
				handler: async (path?: unknown) => {
					const target = typeof path === 'string' ? path : app.editorArea.activeDocument?.resource;
					if (target) await openFile(app, target, HEX_EDITOR);
				}
			})
		);
	}
};
