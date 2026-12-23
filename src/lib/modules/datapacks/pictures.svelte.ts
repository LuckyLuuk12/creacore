import type { Application } from '#lib/app/application.svelte.ts';
import { ModelReader } from '#lib/modules/nbt/models.ts';
import { openAssets, type Assets } from '#lib/modules/nbt/textures.ts';

/** Pictures of items, out of the Minecraft files that the user chose for structures. */
class Pictures {
	#source = '';
	#reader: Promise<{ assets: Assets; reader: ModelReader } | undefined> = Promise.resolve(undefined);
	#urls = new Map<string, Promise<string | undefined>>();

	get(app: Application, id: string): Promise<string | undefined> {
		const source = String(app.settings.get('nbt.textures') ?? '');
		if (source !== this.#source) {
			this.#source = source;
			for (const url of this.#urls.values()) void url.then((u) => u && URL.revokeObjectURL(u));
			this.#urls.clear();
			this.#reader = source ? openAssets(source).then((assets) => ({ assets, reader: new ModelReader(assets) })).catch(() => undefined) : Promise.resolve(undefined);
		}
		let url = this.#urls.get(id);
		if (!url) {
			const reader = this.#reader;
			url = reader
				.then(async (r) => {
					const texture = await r?.reader.itemTexture(id);
					const [space, path] = texture?.split(':') ?? [];
					const bytes = texture && (await r!.assets.read(`assets/${space}/textures/${path}.png`));
					return bytes ? URL.createObjectURL(new Blob([bytes.slice()], { type: 'image/png' })) : undefined;
				})
				.catch(() => undefined);
			this.#urls.set(id, url);
		}
		return url;
	}
}
export const pictures = new Pictures();
