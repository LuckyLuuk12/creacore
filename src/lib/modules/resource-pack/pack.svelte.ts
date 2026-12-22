import type { Application } from '#lib/app/application.svelte.ts';
import { freePath, listFiles, readBytes, readHead, readText, writeBytes, writeText } from '#lib/app/native-project.ts';
import { pickSavePath } from '#lib/app/native.ts';
import { basename, dirname, join } from '#lib/core/paths/paths.ts';
import { checkPack, type Report } from './check';
import { readMeta, writeMeta, type PackMeta } from './formats';
import { zip } from './zip';

/** Not part of a pack, even when they are in its folder. */
const LEAVE_OUT = /(^|\/)(\.|node_modules\/|Thumbs\.db$|desktop\.ini$|__MACOSX\/)|\.(bbmodel|psd|xcf|kra|ase|aseprite|zip|bak)$/i;

/** Reads a JSON object, changes it and writes it with the indentation it had. */
export async function changeJson(app: Application, path: string, change: (data: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
	const text = await readText(path).catch(() => '{}');
	const data = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
	const indent = /^\s*\{\r?\n([ \t]+)"/.exec(text)?.[1] ?? '\t';
	const next = `${JSON.stringify(change(data), null, indent)}${text.endsWith('\n') || text === '{}' ? '\n' : ''}`;
	await app.files.beforeWrite(path, 'save');
	await writeText(path, text.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next);
	app.project.notifyChanged([dirname(path)]);
}

/** The resource packs in the open folder, and the state of the chosen one. */
export class ResourcePacks {
	roots = $state.raw<string[]>([]);
	root = $state<string>();
	files = $state.raw<string[]>([]);
	meta = $state.raw<PackMeta>();
	report = $state.raw<Report>();
	busy = $state(false);
	/** The folder that was looked through; it may hold no pack. */
	looked = $state<string>();
	/** Goes up when files of the pack changed. */
	revision = $state(0);

	#app: Application;
	#run = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(app: Application) {
		this.#app = app;
	}

	path(relative: string): string {
		return join(this.root ?? '', ...relative.split('/'));
	}

	/** Looks for packs in the open folder, then checks the chosen one. */
	async refresh(): Promise<void> {
		const run = ++this.#run;
		const project = this.#app.project.root;
		if (!project) {
			this.roots = [];
			this.root = this.meta = this.report = this.looked = undefined;
			this.busy = false;
			return;
		}
		this.busy = true;
		this.looked = project;
		try {
			const { files } = await listFiles(project, { showHidden: false });
			if (run !== this.#run) return;
			this.roots = files.filter((f) => f === 'pack.mcmeta' || f.endsWith('/pack.mcmeta')).map((f) => (f.includes('/') ? join(project, ...f.split('/').slice(0, -1)) : project));
			if (!this.root || !this.roots.includes(this.root)) this.root = this.roots[0];
			const root = this.root;
			if (!root) {
				this.files = [];
				this.meta = this.report = undefined;
				return;
			}
			const prefix = root === project ? '' : `${this.#app.project.relative(root).replace(/\\/g, '/')}/`;
			const own = files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length)).filter((f) => !LEAVE_OUT.test(f));
			const at = (f: string) => join(root, ...f.split('/'));
			const report = await checkPack({ files: own, text: (f) => readText(at(f)), head: (f, n) => readHead(at(f), n) });
			const meta = await readText(at('pack.mcmeta')).then((t) => readMeta(JSON.parse(t))).catch(() => undefined);
			if (run !== this.#run) return;
			this.files = own;
			this.meta = meta;
			this.report = report;
			this.revision++;
		} catch (error) {
			if (run === this.#run) this.#app.reportError(error, 'Could not check the resource pack');
		} finally {
			if (run === this.#run) this.busy = false;
		}
	}

	/** After a file changed; several changes at once make one check. */
	changed(): void {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.refresh(), 600);
	}

	dispose(): void {
		clearTimeout(this.#timer);
		this.#run++;
	}

	async setMeta(change: Partial<PackMeta>): Promise<void> {
		if (!this.meta) return;
		const meta = { ...this.meta, ...change };
		await changeJson(this.#app, this.path('pack.mcmeta'), (data) => writeMeta(data, meta)).catch((error) => this.#app.reportError(error, 'Could not change pack.mcmeta'));
		this.meta = meta;
	}

	async export(): Promise<void> {
		const root = this.root;
		if (!root) return;
		const name = `${basename(root)}.zip`;
		const target = await pickSavePath({ title: 'Export Resource Pack', defaultPath: join(dirname(root), name), filters: [{ name: 'Resource pack', extensions: ['zip'] }] });
		if (!target) return;
		try {
			const files = this.files.map((f) => ({ name: f, bytes: async () => new Uint8Array(await readBytes(this.path(f))) }));
			const blob = await this.#app.notifications.withProgress({ title: 'Exporting the pack' }, (progress) => zip(files, (done) => progress.report({ fraction: done })));
			await writeBytes(target, new Uint8Array(await blob.arrayBuffer()));
			this.#app.project.notifyChanged([dirname(target)]);
			const errors = this.report?.issues.filter((i) => i.level === 'error').length ?? 0;
			if (errors) this.#app.notifications.warn(`Exported "${basename(target)}"`, `The pack still has ${errors} ${errors === 1 ? 'problem' : 'problems'}.`);
			else this.#app.notifications.success(`Exported "${basename(target)}"`, 'Put it in the resourcepacks folder of the game.');
		} catch (error) {
			this.#app.reportError(error, 'Could not export the pack');
		}
	}

	/** Makes a pack with a namespace of its own in the open folder. */
	async create(name: string, format: number): Promise<void> {
		const project = this.#app.project.root;
		if (!project) return;
		const root = await freePath(project, name);
		const ns = name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || 'pack';
		const json = (data: unknown) => `${JSON.stringify(data, null, '\t')}\n`;
		await this.#app.files.create(root, true);
		for (const folder of [`assets/${ns}/textures/block`, `assets/${ns}/textures/item`, `assets/${ns}/models/block`, `assets/${ns}/models/item`, `assets/${ns}/lang`]) await this.#app.files.create(join(root, ...folder.split('/')), true);
		await writeText(join(root, 'pack.mcmeta'), json(writeMeta({}, { description: name, from: format, to: format })));
		await writeText(join(root, 'assets', ns, 'lang', 'en_us.json'), json({}));
		this.#app.project.notifyChanged([project, root]);
		this.root = root;
		await this.refresh();
	}
}

export const packState = $state<{ packs?: ResourcePacks }>({});
