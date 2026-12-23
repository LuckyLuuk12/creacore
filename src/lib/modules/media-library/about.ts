import type { ModuleDefinition } from '#lib/app/module.ts';

export const mediaLibraryModule: ModuleDefinition = {
	id: 'media-library',
	name: 'Media Library',
	category: 'Tools',
	description: 'See all pictures, videos and sounds of a folder at once, rate and tag them, and find them by colour.',
	enabledByDefault: false,
	suggestFor: { folder: (names) => names.filter((n) => /\.(jpe?g|png|webp|gif|heic|avif|mp4|mov|mkv|webm|mp3|wav|flac|m4a)$/.test(n)).length >= 40 },
	load: async () => (await import('./index')).mediaLibraryParts
};
