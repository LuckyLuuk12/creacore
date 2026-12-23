import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { PersistedDocument } from '../persistence/persisted-document.ts';
import type { StateStorage } from '../persistence/state-storage.ts';

type Pictures = Record<string, string>;
const SIZE = 256;

/** Pictures of the user that serve as file icons: PNGs of 256 pixels, by the start of their hash. */
export class OwnIcons {
	#doc: PersistedDocument<Pictures>;
	#pictures = new SvelteMap<string, string>();
	#loaded: Promise<unknown> | undefined;

	constructor(storage: StateStorage) {
		this.#doc = new PersistedDocument<Pictures>(storage, {
			key: 'file-icons',
			version: 1,
			defaults: () => ({}),
			validate: (data) =>
				Object.fromEntries(Object.entries((data ?? {}) as Pictures).filter(([id, url]) => /^\w+$/.test(id) && typeof url === 'string' && url.startsWith('data:image/png;base64,')))
		});
	}

	load(): Promise<unknown> {
		return (this.#loaded ??= this.#read());
	}

	async #read(): Promise<void> {
		await this.#doc.load();
		for (const [id, url] of Object.entries(this.#doc.value)) this.#pictures.set(id, url);
	}

	/** The picture, or undefined while it loads or when it is not there. */
	url(id: string): string | undefined {
		void this.load();
		return this.#pictures.get(id);
	}

	get all(): [string, string][] {
		return [...this.#pictures];
	}

	async add(png: string): Promise<string> {
		// Another window may have added some.
		await this.#doc.flush();
		await this.#read();
		const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(png)));
		const id = [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
		this.#pictures.set(id, png);
		this.#doc.set(Object.fromEntries(this.#pictures));
		await this.#doc.flush();
		return id;
	}

	async remove(id: string): Promise<void> {
		await this.#doc.flush();
		await this.#read();
		this.#pictures.delete(id);
		this.#doc.set(Object.fromEntries(this.#pictures));
		await this.#doc.flush();
	}
}

const stores = new WeakMap<StateStorage, OwnIcons>();
export function ownIcons(storage: StateStorage): OwnIcons {
	let store = stores.get(storage);
	// Made inside a derived value, that value would never hear of changes in it.
	if (!store) stores.set(storage, (store = untrack(() => new OwnIcons(storage))));
	return store;
}

/** Any picture the webview can show, as a square PNG with the picture whole in its middle. */
export async function squarePng(file: Blob): Promise<string> {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		await image.decode().catch(() => {
			throw new Error('This picture cannot be read');
		});
		// An SVG without a size of its own reports none.
		const [w, h] = [image.naturalWidth || SIZE, image.naturalHeight || SIZE];
		const scale = SIZE / Math.max(w, h);
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = SIZE;
		const context = canvas.getContext('2d')!;
		context.imageSmoothingQuality = 'high';
		// Pixel art stays sharp.
		context.imageSmoothingEnabled = Math.max(w, h) > 64;
		context.drawImage(image, (SIZE - w * scale) / 2, (SIZE - h * scale) / 2, w * scale, h * scale);
		return canvas.toDataURL('image/png');
	} finally {
		URL.revokeObjectURL(url);
	}
}
