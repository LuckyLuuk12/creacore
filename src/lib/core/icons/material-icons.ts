import { kindOf, type FileKind } from './kinds.ts';
import manifest from './material-manifest.json';

/**
 * Material file icons (material-icon-theme, MIT). The manifest is generated
 * by scripts/generate-icon-theme.ts; the SVG files are separate assets that
 * the webview loads on first use (never inlined: as data URLs they made
 * the startup script 1.3 MB larger).
 */
const urls = import.meta.glob('/node_modules/material-icon-theme/icons/*.svg', { query: '?url&no-inline', import: 'default', eager: true }) as Record<
	string,
	string
>;

type Table = Record<string, string>;
interface Tables {
	extensions: Table;
	names: Table;
	folders: Table;
	foldersExpanded: Table;
}
const dark = manifest as unknown as Tables & { file: string; folder: string; folderExpanded: string; files: Table; light: Tables };

/** Files that the theme has no icon for, but whose kind it knows. */
const EXTRA: Table = { nbt: 'minecraft', schem: 'minecraft', schematic: 'minecraft', litematic: 'minecraft', mcstructure: 'minecraft' };
const BY_KIND: Partial<Record<FileKind, string>> = { video: 'video', image: 'image', audio: 'audio', archive: 'zip', book: 'epub', model: '3d', database: 'database', table: 'table', font: 'font' };

function urlOf(icon: string): string | undefined {
	const file = dark.files[icon] ?? icon;
	return urls[`/node_modules/material-icon-theme/icons/${file}.svg`];
}

/** Folder names come in variants such as ".github", "_src" or "__tests__". */
function normalizeFolder(name: string): string {
	return name
		.toLowerCase()
		.replace(/^__(.*)__$/, '$1')
		.replace(/^[._-]+/, '');
}

export interface IconQuery {
	name: string;
	folder?: boolean;
	expanded?: boolean;
	light?: boolean;
}

/** Icon id for a file or folder name. */
export function materialIconId({ name, folder, expanded, light }: IconQuery): string {
	const lower = name.toLowerCase();
	const tables: Tables[] = light ? [dark.light, dark] : [dark];
	if (folder) {
		const key = normalizeFolder(name);
		for (const t of tables) {
			const icon = expanded ? t.foldersExpanded[key] : t.folders[key];
			if (icon) return icon;
		}
		return expanded ? dark.folderExpanded : dark.folder;
	}
	for (const t of tables) {
		const byName = t.names[lower];
		if (byName) return byName;
	}
	// Longest compound extension first: "foo.test.ts" tries "test.ts", then "ts".
	const parts = lower.split('.');
	for (let i = 1; i < parts.length; i++) {
		const ext = parts.slice(i).join('.');
		for (const t of tables) {
			const icon = t.extensions[ext];
			if (icon) return icon;
		}
		if (EXTRA[ext]) return EXTRA[ext];
	}
	return BY_KIND[kindOf(lower)] ?? dark.file;
}

/** Every icon for files, by name. */
export const materialFileIcons = () => [...new Set([dark.file, ...Object.values(dark.extensions), ...Object.values(dark.names), ...Object.values(EXTRA)])].filter((id) => urlOf(id)).sort();

/** The SVG of an icon by its id. */
export const materialIconFile = (id: string) => urlOf(id);

export function materialIconUrl(query: IconQuery): string | undefined {
	return urlOf(materialIconId(query));
}
