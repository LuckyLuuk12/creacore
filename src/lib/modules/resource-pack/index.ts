import Languages from '@lucide/svelte/icons/languages';
import PackageOpen from '@lucide/svelte/icons/package-open';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { VERSIONS } from './formats';
import { packState, ResourcePacks } from './pack.svelte';
import { isMobile } from '#lib/core/platform/platform.ts';

export const PACK_PANEL = 'resourcePack.panel';
export const TEXTS_EDITOR = 'resourcePack.texts';

/** Resource Pack: checks and edits Minecraft (Java Edition) resource packs in the open folder. */
export const resourcePackModule: ModuleDefinition = {
	id: 'resource-pack',
	name: 'Resource Pack',
	category: 'Game Development',
	description: 'Checks Minecraft resource packs for missing models, textures and sounds, edits versions, languages and sound events, and exports a zip.',
	enabledByDefault: false,
	suggestFor: { folder: (names) => names.includes('pack.mcmeta') },

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const packs = new ResourcePacks(app);
		packState.packs = packs;
		subs.add({
			dispose: () => {
				packs.dispose();
				packState.packs = undefined;
			}
		});
		// Nothing is read until the panel or the editor was opened once.
		subs.add(app.project.onDidChangeFiles(() => void (packs.looked && packs.changed())));
		subs.add(
			app.project.onDidChange(() => {
				packs.root = packs.report = packs.meta = packs.looked = undefined;
				packs.roots = [];
			})
		);
		subs.add(app.panels.register({ id: PACK_PANEL, title: 'Resource Pack', icon: PackageOpen, defaultLocation: 'left', owner: id, component: () => import('./PackPanel.svelte') }));
		subs.add(
			app.editors.register({
				typeId: TEXTS_EDITOR,
				label: 'Languages and Sounds',
				icon: Languages,
				owner: id,
				component: () => import('./TextsEditor.svelte'),
				session: { save: () => ({}), restore: () => texts() }
			})
		);
		const texts = () => {
			if (packs.looked !== app.project.root) void packs.refresh();
			return { typeId: TEXTS_EDITOR, title: 'Languages and Sounds', resource: undefined, singletonKey: TEXTS_EDITOR, model: {} };
		};
		subs.add(app.contents.register('resourcePack', (path) => /(^|\/)pack\.mcmeta$/.test(path)));
		subs.add(
			app.toolbar.register({
				id: 'resourcePack.toggle',
				label: 'Resource Pack',
				icon: PackageOpen,
				zone: ToolbarZones.start,
				order: 21,
				situational: true, hiddenByDefault: isMobile, needs: 'folderHas.resourcePack', needsText: 'no resource pack in this folder',
				command: `workbench.panel.${PACK_PANEL}.toggle`,
				toggled: `panelShown.${PACK_PANEL}`,
				owner: id
			})
		);
		const category = 'Resource Pack';
		subs.add(
			app.commands.register({
				id: 'resourcePack.show',
				title: 'Check Resource Pack',
				category,
				icon: PackageOpen,
				owner: id,
				handler: () => {
					app.workbench.showPanel(PACK_PANEL);
					void packs.refresh();
				}
			})
		);
		subs.add(app.commands.register({ id: 'resourcePack.texts', title: 'Edit Languages and Sounds', category, icon: Languages, owner: id, handler: () => void app.editorArea.open(texts()) }));
		subs.add(
			app.commands.register({
				id: 'resourcePack.export',
				title: 'Export Resource Pack as Zip',
				category,
				owner: id,
				handler: async () => {
					if (!packs.report) await packs.refresh();
					if (packs.root) await packs.export();
					else app.notifications.info('No resource pack here', 'The open folder has no pack.mcmeta file.');
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'resourcePack.new',
				title: 'New Resource Pack',
				category,
				icon: PackageOpen,
				owner: id,
				handler: async () => {
					if (!app.project.root) return void app.notifications.info('Open a folder first', 'The pack becomes a folder in it.');
					const name = (await app.dialogs.prompt({ title: 'New Resource Pack', placeholder: 'Name', okLabel: 'Create' }))?.trim();
					if (!name) return;
					if (/[\\/:*?"<>|]/.test(name)) return void app.notifications.warn('Not a folder name', 'Leave out \\ / : * ? " < > and |.');
					try {
						await packs.create(name, VERSIONS.at(-1)!.format);
						app.workbench.showPanel(PACK_PANEL);
					} catch (error) {
						app.reportError(error, 'Could not make the pack');
					}
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'resourcePack.new', title: 'Resource Pack', group: '3_types', order: 8 }]));
	}
};
