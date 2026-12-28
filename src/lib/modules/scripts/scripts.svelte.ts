import type { Application } from '#lib/app/application.svelte.ts';
import { listDir, listFiles, readText } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { Rescan } from '#lib/core/events/rescan.ts';
import { basename, dirname, join } from '#lib/core/paths/paths.ts';
import { TERMINAL_PANEL, terminalService } from '#lib/modules/terminal/index.ts';
import { parseScripts, SCRIPT_FILES, type Script } from './scripts';

export interface ScriptGroup {
	/** The file, relative to the project. */
	file: string;
	folder: string;
	scripts: Script[];
	error?: string;
}

/** The scripts of the open project. */
export class ProjectScripts {
	groups = $state.raw<ScriptGroup[]>([]);
	loading = $state(false);
	#run = 0;
	#scan = new Rescan(() => this.load());
	#subs: { dispose(): void }[];

	constructor(private readonly app: Application) {
		this.#subs = [
			app.project.onDidChange(() => this.#scan.now()),
			app.project.onDidChangeFiles(() => this.#scan.later())
		];
		this.#scan.now();
	}

	async load(): Promise<void> {
		const run = ++this.#run;
		const { root } = this.app.project;
		// Scripts of another device are not run here.
		if (!root || isRemotePath(root)) return void (this.groups = []);
		this.loading = !this.groups.length;
		const { files } = await listFiles(root, { exclude: ['node_modules', 'target', 'dist', 'build', 'vendor', '.git', '.svelte-kit'] }).catch(() => ({ files: [] as string[] }));
		const found = files.filter((f) => SCRIPT_FILES.includes(basename(f))).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
		// One Makefile is enough where the file system does not tell capitals apart.
		const unique = found.filter((f, i) => found.findIndex((g) => g.toLowerCase() === f.toLowerCase()) === i).slice(0, 40);
		const top = (await listDir(root).catch(() => [])).map((e) => e.name);
		const groups = await Promise.all(
			unique.map(async (file): Promise<ScriptGroup> => {
				const path = join(root, file);
				const folder = dirname(path);
				try {
					const near = file.includes('/') ? (await listDir(folder)).map((e) => e.name) : [];
					const main = basename(file) === 'Cargo.toml' && files.includes(`${file.slice(0, -'Cargo.toml'.length)}src/main.rs`) ? ['main.rs'] : [];
					// Packages in a workspace use the lock file at the top.
					return { file, folder, scripts: parseScripts(basename(file), await readText(path), [...near, ...top, ...main]) };
				} catch (error) {
					return { file, folder, scripts: [], error: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error) };
				}
			})
		);
		if (run !== this.#run) return;
		this.groups = groups.filter((g) => g.scripts.length || g.error);
		this.loading = false;
	}

	async start(group: ScriptGroup, script: Script): Promise<void> {
		this.app.workbench.showPanel(TERMINAL_PANEL);
		await this.app.modules.activate('terminal');
		await terminalService()?.run(script.command, group.folder);
	}

	dispose(): void {
		this.#scan.cancel();
		for (const s of this.#subs) s.dispose();
	}
}

export const scriptsState = $state<{ model?: ProjectScripts; open?: () => ProjectScripts }>({});
