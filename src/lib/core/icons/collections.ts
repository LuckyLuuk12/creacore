import { basename } from '#lib/core/paths/paths.ts';

/** A collection of file icons that comes with CreaCore. */
export type IconCollection = 'material' | 'material-gray' | 'pages' | 'tiles' | 'outlines' | 'minimal';

export const ICON_COLLECTIONS: { value: IconCollection; label: string; description: string }[] = [
	{ value: 'material', label: 'Material', description: 'A separate icon for each file type and many folders' },
	{ value: 'material-gray', label: 'Material, Gray', description: 'The same icons without color' },
	{ value: 'pages', label: 'Pages', description: 'Sheets of paper with the file type on them' },
	{ value: 'tiles', label: 'Tiles', description: 'Colored squares with a sign or letters' },
	{ value: 'outlines', label: 'Outlines', description: 'Thin signs, colored by kind' },
	{ value: 'minimal', label: 'Minimal', description: 'Plain outlines in the color of the text' }
];

/** One icon as text: "material:react", "tiles:video-MP4" or, for a picture of the user, "own:3f2a...". */
export type IconRef = string;
/** Icons that were set by hand: by extension ("mp4", "test.ts") or whole file name ("dockerfile"). */
export type ChosenIcons = Record<string, IconRef>;

export function parseIconRef(ref: IconRef): { from: IconCollection | 'own'; id: string } | undefined {
	const [, from, id] = /^([a-z-]+):([\w.+-]{1,80})$/.exec(ref) ?? [];
	if (!from || !id) return undefined;
	return from === 'own' || ICON_COLLECTIONS.some((c) => c.value === from) ? { from: from as IconCollection | 'own', id } : undefined;
}

/** "*.MP4", ".mp4" and "mp4" are the same type. */
export const typeKey = (text: string) => text.trim().toLowerCase().replace(/^\*?\./, '');
export const isTypeKey = (key: string) => key.length <= 64 && /^[^\s\\/:*?"<>|]+$/.test(key);

/** The type of a file that has an icon set by hand: the whole name first, then the longest extension. */
export function chosenType(name: string, chosen: ChosenIcons): string | undefined {
	// The setting is JSON that can also come from elsewhere.
	if (!chosen || typeof chosen !== 'object') return undefined;
	const parts = basename(name).toLowerCase().split('.');
	for (let i = 0; i < parts.length; i++) {
		const key = parts.slice(i).join('.');
		if (key && Object.hasOwn(chosen, key)) return key;
	}
	return undefined;
}
