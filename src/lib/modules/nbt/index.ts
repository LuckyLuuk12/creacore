import Blocks from '@lucide/svelte/icons/blocks';
import type { Application } from '#lib/app/application.svelte.ts';
import { isLockedInArchive } from '#lib/app/archives.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { readPart } from '#lib/app/native-project.ts';
import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { looksLikeNbt } from './nbt';
import { NbtModel } from './nbt-model.svelte';

export const NBT_EDITOR = 'nbt.editor';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'nbt.view': 'preview' | 'tree';
		'nbt.textures': string;
		'nbt.blockList': boolean;
	}
}

function nbtDocument(app: Application, path: string): DocumentInit {
	const model = new NbtModel(path);
	model.readOnly = isLockedInArchive(app, path);
	return {
		typeId: NBT_EDITOR,
		title: basename(path),
		resource: path,
		singletonKey: `${NBT_EDITOR}:${path}`,
		model,
		save: async (document) => {
			model.path = document.resource ?? path;
			await model.save();
		}
	};
}

/** Minecraft's data files as a tree, and saved buildings in 3D. */
export const nbtModule: ModuleDefinition = {
	id: 'nbt',
	name: 'Minecraft Data (NBT)',
	category: 'Game Development',
	description: 'Opens the data files of Minecraft Java and Bedrock (.nbt, .dat, .schem, .litematic, .mcstructure and more) as a tree whose values can be changed, and shows saved structures in 3D.',
	enabledByDefault: false,
	suggestFor: { files: ['nbt', 'schem', 'schematic', 'litematic', 'mcstructure'], folder: (names) => names.includes('level.dat') },

	register({ app, subscriptions: subs, id }) {
		const category = 'Minecraft Data';
		subs.add(
			app.settings.register([
				{ key: 'nbt.view', type: 'enum', default: 'preview', title: 'Open Structures In', description: 'What a saved building shows first.', category, options: [{ value: 'preview', label: '3D' }, { value: 'tree', label: 'Tree' }] },
				{ key: 'nbt.textures', type: 'string', default: '', title: 'Textures', description: 'Path of a Minecraft version (.jar), a resource pack (.zip) or a folder with "assets" in it. Structures show with its blocks. Empty: plain colours.', category },
				{ key: 'nbt.blockList', type: 'boolean', default: true, title: 'Show List of Blocks', description: 'Show beside a structure how many of each block it needs.', category }
			])
		);
		subs.add(
			app.editors.register({
				typeId: NBT_EDITOR,
				label: 'Minecraft Data',
				icon: Blocks,
				owner: id,
				component: () => import('./NbtEditor.svelte'),
				files: {
					extensions: ['nbt', 'schem', 'schematic', 'litematic', 'mcstructure'],
					first: ['nbt', 'schem', 'schematic', 'litematic', 'mcstructure'],
					// Any program may call its files .dat; Minecraft also keeps the version before as .dat_old.
					shared: { extensions: ['dat', 'dat_old'], matches: async (path) => looksLikeNbt(await readPart(path, 0, 16)) },
					open: async (path) => nbtDocument(app, path)
				},
				session: {
					save: (document) => ({ path: document.resource }),
					losesChanges: (document) => document.dirty,
					restore: (state) => {
						const path = (state as { path?: unknown } | undefined)?.path;
						return typeof path === 'string' ? nbtDocument(app, path) : undefined;
					}
				}
			})
		);
		subs.add(
			app.project.onDidChangeFiles((folders) => {
				for (const document of app.documents.all()) if (document.typeId === NBT_EDITOR && !document.dirty && document.resource && folders.some((f) => samePath(f, dirname(document.resource!)))) void (document.model as NbtModel).refresh();
			})
		);
	}
};
