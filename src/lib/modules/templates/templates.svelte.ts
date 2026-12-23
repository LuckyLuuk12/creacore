import type { Application } from '#lib/app/application.svelte.ts';
import { getKnownPaths } from '#lib/app/native.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { join, samePath } from '#lib/core/paths/paths.ts';
import { parseRepository } from './repository';
import { builtinTemplates, fetchRepository, folderFiles, folderManifest, ownFolders, type Fetched, type TemplateFiles } from './sources';
import type { Manifest } from './template';

/** A template in the list. What it has inside is read when it is chosen. */
export interface Entry {
	id: string;
	origin: 'builtin' | 'own' | 'repository';
	name: string;
	description: string;
	category: string;
	icon?: string;
	/** For own ones: the folder. */
	folder?: string;
	/** For repositories: as it was typed. */
	address?: string;
	/** Why it cannot be used. */
	error?: string;
	open(): Promise<{ manifest: Manifest; files: TemplateFiles }>;
}

/** Where own templates are: the folder from the settings, else one in Documents. */
export async function ownFolder(app: Application): Promise<string | undefined> {
	const chosen = app.settings.get('templates.folder').trim();
	if (chosen) return chosen;
	const { documents } = await getKnownPaths();
	return documents ? join(documents, 'CreaCore Templates') : undefined;
}

export class Templates {
	list = $state.raw<Entry[]>([]);
	loading = $state(true);
	/** The folder with own templates. */
	folder = $state<string>();
	#fetched = new Map<string, Promise<Fetched>>();
	#run = 0;

	constructor(private readonly app: Application) {
		void this.load();
	}

	async load(): Promise<void> {
		const run = ++this.#run;
		const folder = await ownFolder(this.app).catch(() => undefined);
		const [own, builtin] = await Promise.all([folder ? this.#own(folder) : [], this.app.settings.get('templates.builtin') ? this.#builtin() : []]);
		if (run !== this.#run) return;
		this.folder = folder;
		this.list = [...own, ...this.#repositories(), ...builtin];
		this.loading = false;
	}

	async #builtin(): Promise<Entry[]> {
		const order = ['Minecraft', 'Websites', 'Apps', 'Programs'];
		const names = ['paper', 'fabric', 'neoforge', 'datapack', 'resource-pack', 'sveltekit', 'react', 'website', 'tauri', 'expo', 'typescript', 'python', 'rust', 'creacore-plugin'];
		return (await builtinTemplates())
			.sort((a, b) => order.indexOf(a.manifest.category) - order.indexOf(b.manifest.category) || names.indexOf(a.id) - names.indexOf(b.id))
			.map(({ id, manifest, files }) => ({ id: `builtin:${id}`, origin: 'builtin', name: manifest.name, description: manifest.description, category: manifest.category, icon: manifest.icon, open: async () => ({ manifest, files }) }));
	}

	async #own(folder: string): Promise<Entry[]> {
		const folders = await ownFolders(folder).catch((error) => {
			this.app.reportError(error, 'Your templates could not be listed');
			return [];
		});
		return Promise.all(
			folders.map(async ({ name, path }): Promise<Entry> => {
				const base = { id: `own:${path}`, origin: 'own' as const, folder: path };
				// Read again when it is chosen: it may have been changed since.
				const open = async () => ({ manifest: await folderManifest(path, name, 'My Templates'), files: await folderFiles(path) });
				try {
					const m = await folderManifest(path, name, 'My Templates');
					return { ...base, name: m.name, description: m.description, category: m.category, icon: m.icon, open };
				} catch (error) {
					return { ...base, name, description: '', category: 'My Templates', error: nativeErrorMessage(error), open };
				}
			})
		);
	}

	#repositories(): Entry[] {
		const list: unknown = this.app.settings.get('templates.repositories');
		return (Array.isArray(list) ? list : []).filter((r): r is string => typeof r === 'string').flatMap((address) => {
			const entry = this.repository(address);
			return entry ? [entry] : [];
		});
	}

	repository(address: string): Entry | undefined {
		const at = parseRepository(address);
		if (!at) return undefined;
		return {
			id: `repository:${address}`,
			origin: 'repository',
			address,
			name: at.name,
			description: `${at.url.replace(/^https:\/\//, '')}${at.branch ? `, ${at.branch}` : ''}`,
			category: 'Repositories',
			open: () => {
				let found = this.#fetched.get(address);
				if (!found) {
					found = fetchRepository(at);
					this.#fetched.set(address, found);
					found.catch(() => this.#fetched.delete(address));
				}
				return found;
			}
		};
	}

	/** Gets a repository again the next time it is chosen. */
	forget(address: string): void {
		const found = this.#fetched.get(address);
		this.#fetched.delete(address);
		void found?.then((f) => f.dispose()).catch(() => undefined);
	}

	setRepositories(change: (list: string[]) => string[]): void {
		const list: unknown = this.app.settings.get('templates.repositories');
		this.app.settings.set('templates.repositories', change((Array.isArray(list) ? list : []).filter((r): r is string => typeof r === 'string')));
	}

	/** Whether files changed in the folder with own templates. */
	concerns(folders: readonly string[]): boolean {
		return !!this.folder && folders.some((f) => samePath(f, this.folder!) || f.toLowerCase().startsWith(this.folder!.toLowerCase()));
	}

	dispose(): void {
		this.#run++;
		for (const address of [...this.#fetched.keys()]) this.forget(address);
	}
}

export const templatesState = $state<{ service?: Templates }>({});
