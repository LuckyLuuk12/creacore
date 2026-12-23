import ChefHat from '@lucide/svelte/icons/chef-hat';
import Gift from '@lucide/svelte/icons/gift';
import Package from '@lucide/svelte/icons/package';
import ScrollText from '@lucide/svelte/icons/scroll-text';
import ShieldCheck from '@lucide/svelte/icons/shield-check';
import Tags from '@lucide/svelte/icons/tags';
import Trophy from '@lucide/svelte/icons/trophy';
import type { Application } from '#lib/app/application.svelte.ts';
import { openFile } from '#lib/app/editor-resolver.ts';
import type { ModuleParts } from '#lib/app/module.ts';
import { ensureFolder, freePath, listFiles, statPath, writeText } from '#lib/app/native-project.ts';
import { basename, dirname, join, stem } from '#lib/core/paths/paths.ts';
import { registerLanguageFeatures } from '#lib/modules/text-files/code/features.svelte.ts';
import { showAs, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { newAdvancement } from './advancement';
import { checkPack, watchNames } from './checks.svelte';
import { DATA_VERSIONS, folderOf, forget, formatOf, indexOf, locate, packMeta, type Kind } from './pack';
import { commandFeatures } from './provider';

export const RECIPE_EDITOR = 'datapacks.recipe';
export const LOOT_EDITOR = 'datapacks.loot';
export const ADVANCEMENT_EDITOR = 'datapacks.advancement';
export const TAG_EDITOR = 'datapacks.tag';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'datapacks.suggest': boolean;
		'datapacks.visual': boolean;
		'datapacks.check': boolean;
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
	loot_table: () => json({ type: 'minecraft:chest', pools: [{ rolls: 1, entries: [] }] }),
	advancement: (format) => json(newAdvancement(format))
};
const NAMES: Record<string, string> = { function: 'Function', recipe: 'Recipe', loot_table: 'Loot Table', tag: 'Tag', advancement: 'Advancement' };
const TAGS_OF: [folder: string, label: string][] = [
	['item', 'Items'],
	['block', 'Blocks'],
	['entity_type', 'Mobs and other entities'],
	['function', 'Functions'],
	['enchantment', 'Enchantments'],
	['worldgen/biome', 'Biomes'],
	['damage_type', 'Kinds of damage']
];

async function checkAll(app: Application): Promise<void> {
	const root = await currentPack(app);
	if (!root) return void app.notifications.info('No datapack here', 'Open a folder with a datapack first.');
	try {
		const { files, warnings } = await checkPack(root);
		if (!warnings) return void app.notifications.success('No missing names found', `Looked at ${files} files of ${basename(root)}.`);
		await app.commands.execute('editor.showProblems');
	} catch (error) {
		app.reportError(error, 'Could not check the datapack');
	}
}

async function newResource(app: Application, kind: Kind): Promise<void> {
	const root = await currentPack(app);
	if (!root) return void app.notifications.info('No datapack here', 'Make one with File, New, Datapack.');
	const of = kind === 'tag' ? (await app.quickInput.show({ placeholder: 'A tag of what?', keepOrder: true, items: TAGS_OF.map(([id, label]) => ({ id, label })) }))?.id : undefined;
	if (kind === 'tag' && !of) return;
	const spaces = [...new Set([...(await indexOf(root)).files.values()].map((r) => r.id.split(':')[0]!))].filter((s) => s !== 'minecraft');
	const typed = (await app.dialogs.prompt({ title: `New ${NAMES[kind]}`, message: 'Small letters, numbers and _ - . only. With / it goes in a folder.', placeholder: spaces[0] ? `Name, such as ${spaces[0]}:my_${kind}` : 'namespace:name', okLabel: 'Create' }))?.trim().toLowerCase().replace(/ /g, '_');
	if (!typed) return;
	const id = typed.includes(':') ? typed : `${spaces[0] ?? 'my_pack'}:${typed}`;
	if (!/^[a-z0-9_.-]+:[a-z0-9_-][a-z0-9_.-]*(\/[a-z0-9_-][a-z0-9_.-]*)*$/.test(id) || /^\.+:/.test(id)) return void app.notifications.warn('The game does not take this name', 'Use small letters, numbers and _ - . only.');
	try {
		const format = await formatOf(root);
		const [space, name] = id.split(':') as [string, string];
		const folder = of ? ['tags', ...(format >= 45 || of.includes('/') || of === 'damage_type' ? of : `${of}s`).split('/')] : [folderOf(kind as Exclude<Kind, 'tag'>, format)];
		const path = join(root, 'data', space, ...folder, ...`${name}.${kind === 'function' ? 'mcfunction' : 'json'}`.split('/'));
		if (!(await statPath(path))) {
			await ensureFolder(dirname(path));
			await writeText(path, kind === 'tag' ? json({ values: [] }) : START[kind]!(format));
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

/** Minecraft datapacks: functions with suggestions, recipes, loot tables, advancements and tags to click together, and warnings for names that do not exist. */
export const datapacksParts: ModuleParts = {
	register({ app, subscriptions: subs, id }) {
		const category = 'Datapacks';
		subs.add(
			app.settings.register([
				{ key: 'datapacks.suggest', type: 'boolean', default: true, title: 'Suggest Commands', description: 'Suggests commands, items, selectors and names from the pack while typing in functions.', category },
				{ key: 'datapacks.visual', type: 'boolean', default: true, title: 'Open Recipes and Other Files as a Picture', description: 'Show recipes, loot tables, advancements and tags as they are in the game instead of as text. Either way the other is one click away. Items get their own pictures when "Textures" of Minecraft Data is set.', category },
				{ key: 'datapacks.check', type: 'boolean', default: true, title: 'Warn About Missing Names', description: 'Underlines items, blocks, functions, objectives and other names in open files of datapacks that do not exist in the game or the pack. Names of mods and other packs are left alone.', category }
			])
		);
		subs.add(app.contents.register('datapack', (path) => /(^|\/)data\/[^/]+\/((function|recipe|loot_table|advancement|predicate|item_modifier|structure)s?|tags|worldgen)\//.test(path)));
		subs.add(registerLanguageFeatures(commandFeatures(app)));
		subs.add(app.project.onDidChangeFiles(forget));
		subs.add(watchNames(app));
		subs.add({ dispose: forget });
		const look = () => {
			const path = app.editorArea.activeDocument?.resource;
			app.context.set('datapackKind', path ? locate(path)?.resource.kind : undefined);
		};
		subs.add(app.events.on('editor:activeChanged', look));
		look();

		for (const [typeId, kind, label, icon, component] of [
			[RECIPE_EDITOR, 'recipe', 'Recipe', ChefHat, () => import('./RecipeEditor.svelte')],
			[LOOT_EDITOR, 'loot_table', 'Loot Table', Gift, () => import('./LootEditor.svelte')],
			[ADVANCEMENT_EDITOR, 'advancement', 'Advancement', Trophy, () => import('./AdvancementEditor.svelte')],
			[TAG_EDITOR, 'tag', 'Tag', Tags, () => import('./TagEditor.svelte')]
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
			['datapacks.newLootTable', 'New Loot Table', Gift, 'loot_table', 'Loot Table (Datapack)', 8.4],
			['datapacks.newAdvancement', 'New Advancement', Trophy, 'advancement', 'Advancement (Datapack)', 8.5],
			['datapacks.newTag', 'New Tag', Tags, 'tag', 'Tag (Datapack)', 8.6]
		] as const;
		subs.add(app.commands.register({ id: 'datapacks.new', title: 'New Datapack', category, icon: Package, owner: id, handler: () => newPack(app) }));
		subs.add(app.commands.register({ id: 'datapacks.check', title: 'Find Missing Names in the Datapack', category, icon: ShieldCheck, owner: id, handler: () => checkAll(app) }));
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'datapacks.new', title: 'Datapack', group: '3_types', order: 8.1 }]));
		for (const [command, title, icon, kind, menuTitle, order] of commands) {
			subs.add(app.commands.register({ id: command, title, category, icon, owner: id, handler: () => newResource(app, kind) }));
			subs.add(app.menus.registerItems([{ menu: 'file/new', command, title: menuTitle, group: '3_types', order, when: 'folderHas.datapack' }]));
		}
	}
};
