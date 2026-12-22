import Box from '@lucide/svelte/icons/box';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';

export const MODEL_VIEWER = 'viewer3d.model';

/** 3D Viewer: looks at models from other programs. Block models have their own editor (Blockbench). */
export const viewer3dModule: ModuleDefinition = {
	id: 'viewer3d',
	name: '3D Viewer',
	category: 'Editors',
	description: 'Shows 3D models (glTF, OBJ, STL, PLY, FBX, 3MF, Collada) with their textures and animations, and saves pictures of them.',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const viewer = (path: string) => ({ typeId: MODEL_VIEWER, title: basename(path), resource: path });
		subs.add(
			app.editors.register({
				typeId: MODEL_VIEWER,
				label: '3D Viewer',
				icon: Box,
				owner: id,
				component: () => import('./ModelViewer.svelte'),
				files: { extensions: ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', '3mf', 'dae'], priority: 'default', simpleMode: 'viewer', open: async (path) => viewer(path) },
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown })?.path;
						return typeof path === 'string' ? viewer(path) : undefined;
					}
				}
			})
		);
	}
};
