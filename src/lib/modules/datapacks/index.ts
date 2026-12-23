import ChefHat from '@lucide/svelte/icons/chef-hat';
import Gift from '@lucide/svelte/icons/gift';
import Package from '@lucide/svelte/icons/package';
import ScrollText from '@lucide/svelte/icons/scroll-text';
import type { Application } from '#lib/app/application.svelte.ts';
import { openFile } from '#lib/app/editor-resolver.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ensureFolder, freePath, listFiles, statPath, writeText } from '#lib/app/native-project.ts';
import { basename, dirname, join, stem } from '#lib/core/paths/paths.ts';
import { registerLanguageFeatures } from '#lib/modules/text-files/code/intelligence.svelte.ts';
import { showAs, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { DATA_VERSIONS, folderOf, forget, formatOf, indexOf, locate, packMeta, type Kind } from './pack';
import { commandFeatures } from './provider';

export const RECIPE_EDITOR = 'datapacks.recipe';
export const LOOT_EDITOR = 'datapacks.loot';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'datapacks.suggest': boolean;
		'datapacks.visual': boolean;
	}
}

const json = (data: unknown) => `${JSON.stringify(data, null, 2)}\n`;

/** The pack that is worked in: that of the open file, else the only one or a chosen one of the folder. */
async function currentPack(app: Application): Promise<string | undefined> {
	const open = app.editorArea.activeDocument?.resource;
	const here = open && locate(open)?.root;
	if (here) return here;
	const project = app.project.root;
	if (!project) return undefined;
	const { files } = await listFiles(project, { showHidden: false });
	const roots = files.filter((f) => /(^|\/)pack\.mcmeta$/.test(f)).map((f) => f.split('/').slice(0, -1).join('/')).filter((root) => files.some((f) => f.startsWith(root ? `${root}/data/` : 'data/')));
	const path = (root: string) => (root ? join(project, ...root.split('/')) : project);
	if (roots.length < 2) return roots.length ? path(roots[0]!) : undefined;
	const picked = await app.quickInput.show({ placeholder: 'In which datapack?', items: roots.map((r) => ({ id: path(r), label: basename(path(r)), description: r })) });
	return picked?.id;
}

const START: Record<string, (format: number) => string> = {
	function: () => '# Runs when it is called: /function\n',
	recipe: () => '{}\n',
	loot_table: () => json({ type: 'minecraft:chest', pools: [{ rolls: 1, entries: [] }] })
};
const NAMES: Record<string, string> = { function: 'Function', recipe: 'Recipe', loot_table: 'Loot Table' };

async function newResource(app: Application, kind: Exclude<Kind, 'tag'>): Promise<void> {
	const root = await currentPack(app);
	if (!root) return void app.notifications.info('No datapack here', 'Make one with File, New, Datapack.');
	const spaces = [...new Set([...(await indexOf(root)).files.values()].map((r) => r.id.split(':')[0]!))].filter((s) => s !== 'minecraft');
	const typed = (await app.dialogs.prompt({ title: `New ${NAMES[kind]}`, message: 'Small letters, numbers and _ - . only. With / it goes in a folder.', placeholder: spaces[0] ? `Name, such as ${spaces[0]}:my_${kind}` : 'namespace:name', okLabel: 'Create' }))?.trim().toLowerCase().replace(/ /g, '_');
	if (!typed) return;
	const id = typed.includes(':') ? typed : `${spaces[0] ?? 'my_pack'}:${typed}`;
	if (!/^[a-z0-9_.-]+:[a-z0-9_-][a-z0-9_.-]*(\/[a-z0-9_-][a-z0-9_.-]*)*$/.test(id) || /^\.+:/.test(id)) return void app.notifications.warn('The game does not take this name', 'Use small letters, numbers and _ - . only.');
	try {
		const format = await formatOf(root);
		const [space, name] = id.split(':') as [string, string];
		const path = join(root, 'data', space, folderOf(kind, format), ...`${name}.${kind === 'function' ? 'mcfunction' : 'json'}`.split('/'));
		if (!(await statPath(path))) {
			await ensureFolder(dirname(path));
			await writeText(path, START[kind]!(format));
			forget();
			app.project.notifyChanged([dirname(path)]);
		}
		await openFile(app, path);
	} catch (error) {
		app.reportError(error, `Could not make the ${NAMES[kind]!.toLowerCase()}`);
	}
}

async function newPack(app: Application): Promise<void> {
	const project = app.project.root;
	if (!project) return void app.notifications.info('Open a folder first', 'The datapack becomes a folder in it.');
	const name = (await app.dialogs.prompt({ title: 'New Datapack', placeholder: 'Name', okLabel: 'Next' }))?.trim();
	if (!name) return;
	if (/[\\/:*?"<>|]/.test(name) || /^\.+$/.test(name)) return void app.notifications.warn('Not a folder name', 'Leave out \\ / : * ? " < > and |.');
	const version = await app.quickInput.show({ placeholder: 'For which version of Minecraft?', items: [...DATA_VERSIONS].reverse().map((v) => ({ id: String(v.format), label: v.label, description: `format ${v.format}` })) });
	if (!version) return;
	const format = Number(version.id);
	try {
		const root = await freePath(project, name);
		const space = name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').replace(/^[_.]+|_+$/g, '') || 'my_pack';
		const functions = folderOf('function', format);
		const files: [string, string][] = [
			['pack.mcmeta', json(packMeta(stem(name), format))],
			[`data/${space}/${functions}/load.mcfunction`, `# Runs once when the pack is loaded, and after /reload\ntellraw @a "${name.replace(/["\\]/g, '')} is loaded"\n`],
			[`data/${space}/${functions}/tick.mcfunction`, '# Runs 20 times a second\n'],
			[`data/minecraft/tags/${functions}/load.json`, json({ values: [`${space}:load`] })],
			[`data/minecraft/tags/${functions}/tick.json`, json({ values: [`${space}:tick`] })]
		];
		for (const [file, text] of files) {
			const path = join(root, ...file.split('/'));
			await ensureFolder(dirname(path));
			await writeText(path, text);
		}
		forget();
		app.project.notifyChanged([project, root]);
		await openFile(app, join(root, 'data', space, functions, 'load.mcfunction'));
	} catch (error) {
		app.reportError(error, 'Could not make the datapack');
	}
}

/** Minecraft datapacks: functions with suggestions, and recipes and loot tables to click together. */
export const datapacksModule: ModuleDefinition = {
	id: 'datapacks',
	name: 'Datapacks',
	category: 'Game Development',
	description: 'For Minecraft Java Edition datapacks: suggestions while typing commands in functions, recipes as they look in the game, loot tables with chances, and new packs for any version.',
	enabledByDefault: false,
	suggestFor: { files: ['mcfunction'], folder: (names) => names.includes('pack.mcmeta') && names.includes('data') },
	// Pictures of items come from the files that structures use.
	dependencies: ['text-files', 'nbt'],

	register({ app, subscriptions: subs, id }) {
		const category = 'Datapacks';
		subs.add(
			app.settings.register([
				{ key: 'datapacks.suggest', type: 'boolean', default: true, title: 'Suggest Commands', description: 'Suggests commands, items, selectors and names from the pack while typing in functions.', category },
				{ key: 'datapacks.visual', type: 'boolean', default: true, title: 'Open Recipes and Loot Tables as a Picture', description: 'Show recipes and loot tables as they are in the game instead of as text. Either way the other is one click away. Items get their own pictures when "Textures" of Minecraft Data is set.', category }
			])
		);
		subs.add(app.contents.register('datapack', (path) => /(^|\/)data\/[^/]+\/((function|recipe|loot_table|advancement|predicate|item_modifier|structure)s?|tags|worldgen)\//.test(path)));
		subs.add(registerLanguageFeatures(commandFeatures(app)));
		subs.add(app.project.onDidChangeFiles(forget));
		subs.add({ dispose: forget });
		const look = () => {
			const path = app.editorArea.activeDocument?.resource;
			app.context.set('datapackKind', path ? locate(path)?.resource.kind : undefined);
		};
		subs.add(app.events.on('editor:activeChanged', look));
		look();

		for (const [typeId, kind, label, icon, component] of [
			[RECIPE_EDITOR, 'recipe', 'Recipe', ChefHat, () => import('./RecipeEditor.svelte')],
			[LOOT_EDITOR, 'loot_table', 'Loot Table', Gift, () => import('./LootEditor.svelte')]
		] as const) {
			subs.add(
				app.editors.register({
					typeId,
					label,
					icon,
					owner: id,
					component,
					files: {
						extensions: [],
						shared: { extensions: ['json'], matches: async (path) => app.settings.get('datapacks.visual') && locate(path)?.resource.kind === kind },
						open: (path) => textDocument(app, path, typeId)
					},
					session: textSession(app, typeId)
				})
			);
			const show = `datapacks.show.${kind}`;
			subs.add(app.commands.register({ id: show, title: `Show as ${label}`, category, icon, owner: id, handler: () => showAs(app, typeId) }));
			subs.add(app.menus.registerItems([{ menu: 'editor/title', command: show, group: 'navigation', order: 0, when: `activeEditorExt == json && activeEditorType != ${typeId} && datapackKind == ${kind}` }]));
		}

		const commands = [
			['datapacks.newFunction', 'New Function', ScrollText, 'function', 'Function (Datapack)', 8.2],
			['datapacks.newRecipe', 'New Recipe', ChefHat, 'recipe', 'Recipe (Datapack)', 8.3],
			['datapacks.newLootTable', 'New Loot Table', Gift, 'loot_table', 'Loot Table (Datapack)', 8.4]
		] as const;
		subs.add(app.commands.register({ id: 'datapacks.new', title: 'New Datapack', category, icon: Package, owner: id, handler: () => newPack(app) }));
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'datapacks.new', title: 'Datapack', group: '3_types', order: 8.1 }]));
		for (const [command, title, icon, kind, menuTitle, order] of commands) {
			subs.add(app.commands.register({ id: command, title, category, icon, owner: id, handler: () => newResource(app, kind) }));
			subs.add(app.menus.registerItems([{ menu: 'file/new', command, title: menuTitle, group: '3_types', order, when: 'folderHas.datapack' }]));
		}
	}
};
