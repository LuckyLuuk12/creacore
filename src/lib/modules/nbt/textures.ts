import { listDir, readBytes, statPath } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';
import { zipEntries } from '#lib/modules/vscode/unzip.ts';

/**
 * Minecraft's models and pictures, from the game or a resource pack that the
 * user has. None are shipped: they are Mojang's.
 */
export interface Assets {
	read(path: string): Promise<Uint8Array | undefined>;
}

const opened = new Map<string, { stamp: string; assets: Promise<Assets> }>();

/** From a .jar or .zip file, or a folder with `assets` in it. */
export async function openAssets(path: string): Promise<Assets> {
	const entry = await statPath(path);
	if (!entry) throw new Error('The chosen file with textures is not there any more');
	const stamp = `${entry.size} ${entry.modified}`;
	const known = opened.get(path);
	if (known?.stamp === stamp) return known.assets;
	const make = async (): Promise<Assets> => {
		if (entry.isDir) {
			const folders = await listDir(path, { showHidden: false });
			if (!folders.some((f) => f.isDir && f.name === 'assets')) throw new Error('That folder has no "assets" folder in it');
			return { read: async (p) => new Uint8Array(await readBytes(join(path, ...p.split('/')))).slice() };
		}
		const files = zipEntries(new Uint8Array(await readBytes(path)));
		if (![...files.keys()].some((n) => n.startsWith('assets/'))) throw new Error('There are no textures in that file. Choose the .jar of a Minecraft version, or a resource pack.');
		return { read: async (p) => files.get(p)?.() };
	};
	const assets = make();
	opened.clear();
	opened.set(path, { stamp, assets });
	assets.catch(() => opened.delete(path));
	return assets;
}
