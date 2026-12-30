import { t } from '#lib/i18n/index.ts';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import type { Application } from '#lib/app/application.svelte.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { basename, dirname, getKnownPaths, spawnTerminal, type TerminalProcess } from '#lib/app/native.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'terminal.shell': string;
		'terminal.fontSize': number;
		'terminal.cursorBlink': boolean;
		'terminal.followActiveFile': boolean;
	}
}

let nextId = 0;

/** One shell running in a pseudo terminal, with its xterm view. */
export class TerminalSession {
	readonly id = ++nextId;
	title = $state('Terminal');
	cwd = $state('');
	shell = $state('');
	/** True once the user typed anything. Unused sessions follow the active file's folder. */
	used = $state(false);
	exited = $state(false);
	error = $state<string | undefined>();
	readonly term: Terminal;
	readonly fit = new FitAddon();
	/** Element the xterm renders into. Moved between panel mounts, never recreated. */
	readonly host = document.createElement('div');
	process: TerminalProcess | undefined;
	/** Shows what something in the app writes, instead of a shell. */
	drawn = false;
	/** The script this terminal was opened for. */
	command: string | undefined;
	#opened = false;
	#generation = 0;

	constructor(private readonly service: TerminalService) {
		this.host.className = 'cc-terminal-host';
		this.term = new Terminal({
			allowProposedApi: false,
			cursorBlink: service.app.settings.get('terminal.cursorBlink'),
			fontFamily: cssVar('--cc-font-mono') || 'monospace',
			fontSize: service.app.settings.get('terminal.fontSize'),
			scrollback: 5000,
			theme: themeFromTokens()
		});
		this.term.loadAddon(this.fit);
		this.term.loadAddon(new WebLinksAddon((_event, uri) => void service.openLink(uri)));
		this.term.onData((data) => {
			if (this.exited && this.drawn) {
				void this.service.kill(this);
				return;
			}
			if (this.exited) {
				// After the shell ended, any key starts a new one in the same place.
				void this.start(this.cwd);
				return;
			}
			this.used = true;
			void this.process?.write(data).catch(() => undefined);
		});
		this.term.onResize(({ cols, rows }) => void this.process?.resize(cols, rows).catch(() => undefined));
	}

	/** Attaches the view to a container element (first time: opens xterm). */
	attach(container: HTMLElement): void {
		if (this.host.parentElement !== container) container.appendChild(this.host);
		if (!this.#opened) {
			this.term.open(this.host);
			this.#opened = true;
		}
		this.layout();
	}

	layout(): void {
		if (!this.#opened || !this.host.isConnected || this.host.clientWidth === 0) return;
		try {
			this.fit.fit();
		} catch {
			// Not measurable yet (hidden); the next resize fits again.
		}
	}

	/** Starts (or restarts) the shell in `cwd`. */
	async start(cwd: string | undefined): Promise<void> {
		const generation = ++this.#generation;
		await this.process?.kill().catch(() => undefined);
		this.process = undefined;
		this.exited = false;
		this.used = false;
		this.error = undefined;
		this.term.reset();
		try {
			const process = await spawnTerminal({
				cwd,
				shell: this.service.app.settings.get('terminal.shell'),
				cols: this.term.cols,
				rows: this.term.rows,
				onEvent: (event) => {
					if (generation !== this.#generation) return;
					if (event.type === 'data') this.term.write(event.data);
					else {
						this.exited = true;
						this.process = undefined;
						this.term.write(`\r\n\x1b[2m[${event.code != null ? t(`process exited with code ${event.code}`) : t('process exited')}. ${t('Press any key to start a new shell')}]\x1b[0m\r\n`);
					}
				}
			});
			if (generation !== this.#generation) {
				await process.kill();
				return;
			}
			this.process = process;
			this.cwd = process.cwd;
			this.shell = process.shell;
			this.title = `${basename(process.shell.split(' ')[0] ?? 'shell').replace(/\.exe$/i, '')}: ${basename(process.cwd) || process.cwd}`;
		} catch (error) {
			this.exited = true;
			this.error = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error);
			this.term.write(`\x1b[31m${this.error}\x1b[0m\r\n`);
		}
	}

	/** Connects it to something that is no shell. */
	draw(title: string, process: Omit<TerminalProcess, 'id' | 'shell' | 'cwd'>): void {
		this.drawn = true;
		this.used = true;
		this.title = title;
		this.process = { id: 0, shell: '', cwd: '', ...process };
	}

	/** What drew it is done: any key closes it. */
	end(code?: number): void {
		this.exited = true;
		this.process = undefined;
		this.term.write(`\r\n\x1b[2m[${code === undefined ? t('ended') : t(`ended with code ${code}`)}. ${t('Press any key to close')}]\x1b[0m\r\n`);
	}

	applyOptions(): void {
		const settings = this.service.app.settings;
		this.term.options.fontSize = settings.get('terminal.fontSize');
		this.term.options.cursorBlink = settings.get('terminal.cursorBlink');
		this.term.options.fontFamily = cssVar('--cc-font-mono') || 'monospace';
		this.term.options.theme = themeFromTokens();
		this.layout();
	}

	async dispose(): Promise<void> {
		this.#generation++;
		await this.process?.kill().catch(() => undefined);
		this.process = undefined;
		this.term.dispose();
		this.host.remove();
	}
}

/**
 * Owns all terminal sessions. Sessions survive the panel being moved,
 * collapsed or closed; they end when killed or when the module is disabled.
 */
export class TerminalService implements Disposable {
	sessions = $state<TerminalSession[]>([]);
	activeId = $state<number | undefined>();
	#home: string | undefined;
	#subscriptions: Disposable[] = [];

	constructor(readonly app: Application) {
		void getKnownPaths().then((p) => (this.#home = p.home));
		const refresh = () => this.sessions.forEach((s) => s.applyOptions());
		this.#subscriptions.push(
			app.theme.onDidApply(() => queueMicrotask(refresh)),
			app.settings.onDidChange(refresh),
			app.events.on('editor:activeChanged', () => this.followActiveFile())
		);
	}

	get active(): TerminalSession | undefined {
		return this.sessions.find((s) => s.id === this.activeId) ?? this.sessions[0];
	}

	/**
	 * Where a new terminal starts: the folder of the active file, else the
	 * folder of any open file, else the home folder.
	 */
	preferredCwd(): string | undefined {
		// A shell runs on this computer, so it cannot start in a folder of another one.
		const here = (path: string | undefined) => (path && !isRemotePath(path) ? path : undefined);
		const active = here(this.app.editorArea.activeDocument?.resource);
		if (active) return dirname(active);
		if (here(this.app.project.root)) return this.app.project.root;
		const any = this.app.documents.all().find((d) => here(d.resource))?.resource;
		return any ? dirname(any) : this.#home;
	}

	async create(cwd = this.preferredCwd()): Promise<TerminalSession> {
		const session = new TerminalSession(this);
		this.sessions = [...this.sessions, session];
		this.activeId = session.id;
		await session.start(cwd);
		return session;
	}

	/** A terminal without a shell, for output of something in the app. */
	createDrawn(title: string, process: Omit<TerminalProcess, 'id' | 'shell' | 'cwd'>): TerminalSession {
		const session = new TerminalSession(this);
		session.draw(title, process);
		this.sessions = [...this.sessions, session];
		this.activeId = session.id;
		return session;
	}

	/** Returns the active session, creating one if there is none. */
	async ensure(): Promise<TerminalSession> {
		return this.active ?? this.create();
	}

	/**
	 * Opens a terminal in `folder`: an unused session moves there (its
	 * shell restarts), otherwise a new session is created.
	 */
	async openIn(folder: string): Promise<TerminalSession> {
		if (isRemotePath(folder)) return this.create();
		const current = this.active;
		if (current && !current.used && !current.exited) {
			if (!samePath(current.cwd, folder)) await current.start(folder);
			return current;
		}
		return this.create(folder);
	}

	/** Runs a command in `folder`. A terminal that already ran it is asked about: it may still be busy. */
	async run(command: string, folder: string): Promise<void> {
		if (isRemotePath(folder)) return void this.app.notifications.warn('Commands cannot run in a folder of another device', 'Its files are not on this computer.');
		let before = this.sessions.find((s) => !s.drawn && s.command === command && samePath(s.cwd, folder));
		if (before) {
			this.activeId = before.id;
			const answer = before.exited
				? 'again'
				: await this.app.dialogs.confirm({
						title: `Run "${command}" again?`,
						message: 'It has a terminal already. Starting it again there stops what is still running in it.',
						buttons: [
							{ id: 'again', label: 'Stop and Run Again', kind: 'primary' },
							{ id: 'new', label: 'New Terminal' },
							{ id: 'cancel', label: 'Cancel' }
						],
						cancelId: 'cancel'
					});
			if (answer === 'again') await before.start(folder);
			else if (answer === 'new') before = undefined;
			else return;
		}
		const session = before ?? (await this.openIn(folder));
		this.activeId = session.id;
		session.command = command;
		session.used = true;
		session.title = command;
		await session.process?.write(`${command}\r`);
	}

	/** Moves an unused terminal to the folder of the newly active file. */
	followActiveFile(): void {
		if (!this.app.settings.get('terminal.followActiveFile')) return;
		const session = this.active;
		const folder = this.app.editorArea.activeDocument?.resource;
		if (!session || session.used || session.exited || !session.process || !folder) return;
		if (!samePath(session.cwd, dirname(folder))) void session.start(dirname(folder));
	}

	async kill(session: TerminalSession | undefined = this.active): Promise<void> {
		if (!session) return;
		this.sessions = this.sessions.filter((s) => s !== session);
		if (this.activeId === session.id) this.activeId = this.sessions.at(-1)?.id;
		await session.dispose();
	}

	async openLink(uri: string): Promise<void> {
		const { openExternalUrl } = await import('#lib/app/native.ts');
		await openExternalUrl(uri).catch((error) => this.app.reportError(error, 'Could not open the link'));
	}

	dispose(): void {
		this.#subscriptions.forEach((s) => s.dispose());
		for (const session of this.sessions) void session.dispose();
		this.sessions = [];
	}
}

function samePath(a: string, b: string): boolean {
	const norm = (p: string) => p.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
	return norm(a) === norm(b);
}

function cssVar(name: string): string {
	return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Terminal colors follow the design tokens; ANSI colors use readable defaults per scheme. */
function themeFromTokens(): ITheme {
	const dark = document.documentElement.dataset.theme !== 'light';
	return {
		background: cssVar('--cc-bg-panel'),
		foreground: cssVar('--cc-fg'),
		cursor: cssVar('--cc-accent'),
		cursorAccent: cssVar('--cc-bg-panel'),
		selectionBackground: cssVar('--cc-bg-selected'),
		...(dark
			? {}
			: {
					black: '#1f2328',
					white: '#6e7781',
					brightWhite: '#8c959f',
					yellow: '#9a6700',
					brightYellow: '#7d4e00'
				})
	};
}
