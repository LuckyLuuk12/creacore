import { t } from '#lib/i18n/index.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { ICON_COLLECTIONS, type IconCollection } from '#lib/core/icons/collections.ts';
import { codeExtensions } from '#lib/modules/text-files/code/languages.ts';

export type ExplorerIcons = 'same' | IconCollection;
export const EXPLORER_ICONS = [{ value: 'same', label: 'Same as in CreaCore' }, ...ICON_COLLECTIONS.map(({ value, label }) => ({ value, label }))];

const PLAIN_TEXT = ['txt', 'log', 'ini', 'cfg', 'conf', 'env', 'csv', 'tsv'];

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args);
}

/** Every extension an editor opens, plus the languages of the code editor. */
export function supportedExtensions(app: Application): string[] {
	const exts = new Set<string>();
	for (const editor of app.editors.all()) {
		for (const ext of editor.files?.extensions ?? []) if (ext !== '*') exts.add(ext.toLowerCase());
	}
	for (const ext of [...codeExtensions(), ...PLAIN_TEXT]) exts.add(ext.toLowerCase());
	return [...exts].sort();
}

/** What opens a type in Windows. */
export interface Opener {
	ext: string;
	app?: string;
	/** CreaCore opens it. */
	ours: boolean;
	/** Programs and shortcuts, whose icons are never changed. */
	fixed: boolean;
}
/** Extensions only: compound ones and file names are not types to Windows. */
const windowsTypes = (types: string[]) => types.filter((t) => /^[a-z0-9_-]{1,16}$/.test(t));

export const explorerOpeners = (types: string[]) => invoke<Opener[]>('file_icons_openers', { exts: windowsTypes(types) });

interface NativeType {
	ext: string;
	description: string;
	icon: string;
}

/** The types with the names of their icons, and what draws each of these. */
async function iconsFor(app: Application, exts: string[]) {
	const [{ collectionIcon, iconFileName, iconSvg }, { chosenType, parseIconRef }, { ownIcons }] = await Promise.all([
		import('#lib/core/icons/icon-svg.ts'),
		import('#lib/core/icons/collections.ts'),
		import('#lib/core/icons/own-icons.svelte.ts')
	]);
	const setting = app.settings.get('system.explorerIcons');
	const theme = app.settings.get('workbench.iconTheme');
	const collection: IconCollection = setting !== 'same' ? setting : theme === 'none' ? 'material' : theme;
	const chosen = app.settings.get('workbench.fileIcons');
	const refs = new Map<string, string>();
	const types: NativeType[] = exts.map((ext) => {
		const type = chosenType(`file.${ext}`, chosen);
		const own = type && parseIconRef(chosen[type]!) ? chosen[type]! : undefined;
		const ref = own ?? collectionIcon(collection, `file.${ext}`);
		const icon = iconFileName(ref);
		refs.set(icon, ref);
		return { ext, description: t(`${ext.toUpperCase()} File`), icon };
	});
	const svgs = async () => {
		const icons: Record<string, string> = {};
		const own = ownIcons(app.storage);
		await Promise.all(
			[...refs].map(async ([name, ref]) => {
				const svg = await iconSvg(ref, own);
				if (svg) icons[name] = svg;
			})
		);
		return icons;
	};
	return { types, svgs };
}

/** Registers CreaCore for its file types, with their icons. Returns whether anything changed. */
export async function register(app: Application, force: boolean): Promise<boolean> {
	const { types, svgs } = await iconsFor(app, supportedExtensions(app));
	if (await invoke<boolean>('file_types_current', { types, force })) return false;
	return invoke<boolean>('file_types_register', { types, icons: await svgs(), force });
}

/**
 * Gives the types with an icon set by hand that icon in Explorer, also when
 * another app opens them. Without the setting, or without such types, the
 * icons of those apps come back.
 */
export async function applyToOthers(app: Application, force = false): Promise<boolean> {
	const chosen = app.settings.get('system.explorerIconsForOthers') ? windowsTypes(Object.keys(app.settings.get('workbench.fileIcons') ?? {})) : [];
	const { types, svgs } = await iconsFor(app, chosen);
	return invoke<boolean>('file_icons_apply', { types, icons: await svgs(), force });
}
