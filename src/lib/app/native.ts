/**
 * Thin wrapper over Tauri APIs used by the application layer. Every function
 * degrades gracefully in a plain browser: the web version
 * (docs/decisions/0044) and `bun run dev`.
 */
import { isMobile, isTauri, os } from '#lib/core/platform/platform.ts';

/** Desktop windows: phones have one window that the system manages, without the window API. */
export const hasWindows = () => isTauri() && !isMobile;
import type { LogEntry, LogService } from '#lib/core/logging/log-service.ts';

export interface AppInfo {
	name: string;
	version: string;
	platform: string;
	arch: string;
	debug: boolean;
	stateDir: string;
}

export async function getAppInfo(): Promise<AppInfo> {
	if (!isTauri()) {
		const version = (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '0.0.0-dev';
		return { name: 'CreaCore', version, platform: 'web', arch: 'unknown', debug: import.meta.env.DEV, stateDir: 'IndexedDB' };
	}
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<AppInfo>('app_info');
}

export async function setWindowTitle(title: string): Promise<void> {
	if (typeof document !== 'undefined') document.title = title;
	if (!hasWindows()) return;
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	await getCurrentWindow().setTitle(title);
}

/** Keeps the native title bar in sync with the application theme. */
export async function setNativeTheme(scheme: 'light' | 'dark'): Promise<void> {
	if (!hasWindows()) return;
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	await getCurrentWindow().setTheme(scheme);
}

export async function toggleFullscreen(): Promise<void> {
	if (!hasWindows()) {
		if (document.fullscreenElement) await document.exitFullscreen();
		else await document.documentElement.requestFullscreen();
		return;
	}
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	const window = getCurrentWindow();
	await window.setFullscreen(!(await window.isFullscreen()));
}

export async function openDevtools(): Promise<void> {
	if (!isTauri()) return;
	const { invoke } = await import('#lib/core/platform/backend.ts');
	await invoke('open_devtools');
}

/**
 * Intercepts window close. `handler` returns true to allow closing. The
 * window is destroyed explicitly afterwards so that async work (flushing
 * state, asking about unsaved changes) can complete first. A browser tab
 * cannot wait: it starts the handler and asks the browser's own question
 * when `hasUnsaved` says changes would be lost.
 */
export async function onCloseRequested(handler: () => Promise<boolean>, hasUnsaved: () => boolean = () => false): Promise<void> {
	if (!hasWindows()) {
		window.addEventListener('beforeunload', (event) => {
			if (hasUnsaved()) event.preventDefault();
			else void handler();
		});
		return;
	}
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	const appWindow = getCurrentWindow();
	await appWindow.onCloseRequested(async (event) => {
		event.preventDefault();
		let allow = true;
		try {
			allow = await handler();
		} catch (error) {
			console.error('Close handler failed', error);
		}
		if (allow) await appWindow.destroy();
	});
}

export async function closeWindow(): Promise<void> {
	if (!hasWindows()) return;
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	await getCurrentWindow().close();
}

const BACKEND = 'backend';

/** Shows what the native side logs in Output too. */
export async function showBackendLog(logs: LogService): Promise<void> {
	if (!isTauri()) return;
	const { attachLogger } = await import('@tauri-apps/plugin-log');
	await attachLogger(({ level, message }) => {
		// "[date][time][target][LEVEL] text"; what this app's page logged comes back as well, with "webview" for target.
		const text = /^\[[^\]]*\]\[[^\]]*\]\[creacore[^\]]*\]\[\w+\] (.*)$/s.exec(message)?.[1];
		if (text) logs.log((['trace', 'debug', 'info', 'warn', 'error'] as const)[level - 1] ?? 'info', BACKEND, text);
	});
}

/** Forwards application log entries to the native log file. */
export async function createNativeLogSink(): Promise<((entry: LogEntry) => void) | undefined> {
	if (!isTauri()) return undefined;
	const log = await import('@tauri-apps/plugin-log');
	return (entry) => {
		// Came from the log file's side.
		if (entry.source === BACKEND) return;
		const message = `[${entry.source}] ${entry.message}`;
		const write =
			entry.level === 'error'
				? log.error
				: entry.level === 'warn'
					? log.warn
					: entry.level === 'info'
						? log.info
						: entry.level === 'debug'
							? log.debug
							: log.trace;
		void write(message).catch(() => undefined);
	};
}

// ---- updates ----------------------------------------------------------------

export interface AvailableUpdate {
	version: string;
	currentVersion: string;
	notes?: string;
	date?: string;
	/** Downloads the update, reporting progress in 0..1 when known. */
	download(onProgress: (fraction: number | undefined) => void): Promise<void>;
	/**
	 * Installs the downloaded update. On Windows this starts the installer and
	 * ends the app at once (it does not return), so save state before.
	 */
	install(): Promise<void>;
	/**
	 * True when installing hands the update to the system (Android's installer
	 * asks the user and restarts the app itself), so the app does not relaunch.
	 */
	handedOff?: boolean;
}

/** True when this build was configured with an update endpoint and key. */
export async function isUpdaterAvailable(): Promise<boolean> {
	if (!isTauri()) return false;
	const { invoke } = await import('#lib/core/platform/backend.ts');
	if (os === 'android') return invoke<boolean>('mobile_update_available').catch(() => false);
	return invoke<boolean>('updater_available').catch(() => false);
}

/** Checks the update endpoint. Resolves to undefined when up to date. */
export async function checkForUpdate(): Promise<AvailableUpdate | undefined> {
	if (os === 'android') return checkForAndroidUpdate();
	const { check } = await import('@tauri-apps/plugin-updater');
	let update: Awaited<ReturnType<typeof check>>;
	try {
		update = await check();
	} catch (error) {
		// A new release goes out once its Windows build is ready; until the
		// other systems' builds are in, it has none for this one.
		if (/was not found in the response|None of the fallback platforms/i.test(String(error))) return undefined;
		throw error;
	}
	if (!update) return undefined;
	return {
		version: update.version,
		currentVersion: update.currentVersion,
		notes: update.body,
		date: update.date,
		async download(onProgress) {
			let total: number | undefined;
			let received = 0;
			await update.download((event) => {
				if (event.event === 'Started') total = event.data.contentLength;
				else if (event.event === 'Progress') {
					received += event.data.chunkLength;
					onProgress(total ? received / total : undefined);
				} else onProgress(1);
			});
		},
		install: () => update.install()
	};
}

interface AndroidUpdateInfo {
	version: string;
	currentVersion: string;
	notes?: string;
	date?: string;
}

interface AndroidUpdatesBridge {
	install(): string;
	canInstall(): boolean;
}

/** Resolves when the app is in front again (after a system settings page). */
function whenVisibleAgain(): Promise<void> {
	return new Promise((resolve) => {
		const onChange = () => {
			if (document.visibilityState !== 'visible') return;
			document.removeEventListener('visibilitychange', onChange);
			resolve();
		};
		document.addEventListener('visibilitychange', onChange);
	});
}

/**
 * Android (docs/decisions/0042): the native side reads the same latest.json as
 * the desktop updater, downloads only the APK that check found and keeps it
 * only when its signature matches the updater key. MainActivity then checks
 * that the APK is this app, signed like this app and newer, before Android's
 * installer takes over.
 */
async function checkForAndroidUpdate(): Promise<AvailableUpdate | undefined> {
	const { invoke, Channel } = await import('#lib/core/platform/backend.ts');
	const info = await invoke<AndroidUpdateInfo | null>('mobile_update_check');
	if (!info) return undefined;
	const bridge = (globalThis as { CreaCoreUpdates?: AndroidUpdatesBridge }).CreaCoreUpdates;
	return {
		...info,
		handedOff: true,
		async download(onProgress) {
			const channel = new Channel<number>();
			channel.onmessage = (fraction) => onProgress(fraction);
			await invoke('mobile_update_download', { onProgress: channel });
			onProgress(1);
		},
		async install() {
			if (!bridge) throw new Error('This build cannot install updates.');
			let result = bridge.install();
			if (result === 'permission') {
				// Android first asks to allow CreaCore to install apps; carry on once the user is back.
				await whenVisibleAgain();
				if (!bridge.canInstall()) throw new Error('CreaCore needs permission to install apps to update itself. Allow it and choose Update Now again.');
				result = bridge.install();
			}
			if (result !== 'installing') throw new Error(result);
		}
	};
}

export async function relaunch(): Promise<void> {
	if (!isTauri()) {
		location.reload();
		return;
	}
	const { relaunch } = await import('@tauri-apps/plugin-process');
	await relaunch();
}

// ---- files --------------------------------------------------------------------

export interface FileFilter {
	name: string;
	extensions: string[];
}

export interface OpenedTextFile {
	name: string;
	text: string;
}

/**
 * Lets the user pick a text file and returns its contents, or undefined if
 * the dialog was cancelled. Uses a file input in the browser.
 */
export async function openTextFile(options: { title: string; filters: FileFilter[] }): Promise<OpenedTextFile | undefined> {
	if (!isTauri()) {
		return new Promise((resolve) => {
			const input = document.createElement('input');
			input.type = 'file';
			input.accept = options.filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(',');
			input.addEventListener('change', async () => {
				const file = input.files?.[0];
				resolve(file ? { name: file.name, text: await file.text() } : undefined);
			});
			input.addEventListener('cancel', () => resolve(undefined));
			input.click();
		});
	}
	const { open } = await import('@tauri-apps/plugin-dialog');
	const path = await open({ title: options.title, filters: options.filters, multiple: false, directory: false });
	if (typeof path !== 'string') return undefined;
	const { readTextFile } = await import('@tauri-apps/plugin-fs');
	return { name: path.split(/[\\/]/).pop() ?? path, text: await readTextFile(path) };
}

/**
 * Lets the user choose a destination and writes `text` there. Returns the
 * chosen name/path, or undefined if cancelled. Downloads in the browser.
 */
export async function saveTextFile(options: {
	title: string;
	defaultName: string;
	filters: FileFilter[];
	text: string;
}): Promise<string | undefined> {
	if (!isTauri()) {
		const url = URL.createObjectURL(new Blob([options.text], { type: 'text/plain' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = options.defaultName;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		return options.defaultName;
	}
	const { save } = await import('@tauri-apps/plugin-dialog');
	const path = await save({ title: options.title, defaultPath: options.defaultName, filters: options.filters });
	if (!path) return undefined;
	const { writeTextFile } = await import('@tauri-apps/plugin-fs');
	await writeTextFile(path, options.text);
	return path;
}

/** Opens a folder in the system file manager (no-op in the browser). */
export async function openFolder(path: string): Promise<void> {
	if (!isTauri()) return;
	const { openPath } = await import('@tauri-apps/plugin-opener');
	await openPath(path);
}

/**
 * Picks a file, or on Windows also a folder (the Open dialog gets an "Open
 * Folder" button, `open_dialog.rs`). Desktop only.
 */
export async function pickFileOrFolder(title: string): Promise<{ path: string; folder: boolean } | undefined> {
	if (!isTauri()) return undefined;
	if (os === 'windows') {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		return (await invoke<{ path: string; folder: boolean } | null>('pick_file_or_folder', { title })) ?? undefined;
	}
	const path = await pickOpenPath({ title });
	return path ? { path, folder: false } : undefined;
}

/**
 * Picks a file to open; returns its path. The web version copies the chosen
 * file into browser storage (Uploads) and returns that copy.
 */
export async function pickOpenPath(options: { title: string; filters?: FileFilter[] }): Promise<string | undefined> {
	if (!isTauri()) {
		const { chooseFiles } = await import('./web-transfer');
		const accept = options.filters?.flatMap((f) => f.extensions.map((e) => (e === '*' ? '' : `.${e}`))).filter(Boolean).join(',');
		const [file] = await chooseFiles(false, accept || undefined, false);
		if (!file) return undefined;
		const { importBytes } = await import('./native-project');
		return importBytes(new Uint8Array(await file.arrayBuffer()), file.name);
	}
	const { open } = await import('@tauri-apps/plugin-dialog');
	const path = await open({ title: options.title, filters: options.filters, multiple: false, directory: false });
	return typeof path === 'string' ? path : undefined;
}

export type SaveDialog = (options: { title: string; defaultPath?: string; filters?: FileFilter[] }) => Promise<string | undefined>;
let webSaveDialog: SaveDialog | undefined;

/** The web version's Save As, an in-app dialog (set by the application). */
export function setWebSaveDialog(dialog: SaveDialog): void {
	webSaveDialog = dialog;
}

/** Picks a save destination; returns its path. */
export async function pickSavePath(options: { title: string; defaultPath?: string; filters?: FileFilter[] }): Promise<string | undefined> {
	if (!isTauri()) return webSaveDialog?.(options);
	const { save } = await import('@tauri-apps/plugin-dialog');
	return (await save({ title: options.title, defaultPath: options.defaultPath, filters: options.filters })) ?? undefined;
}

export async function readTextFileAt(path: string): Promise<string> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<string>('file_read_text', { path });
}

export async function writeTextFileAt(path: string, contents: string): Promise<void> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	await invoke('file_write_text', { path, contents });
}

export interface KnownPaths {
	home?: string;
	documents?: string;
}

export async function getKnownPaths(): Promise<KnownPaths> {
	if (!isTauri()) return {};
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<KnownPaths>('known_paths');
}

/** Shows a file selected in the system file manager. */
export async function revealInFileManager(path: string): Promise<void> {
	if (!isTauri()) return;
	const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
	await revealItemInDir(path);
}

/** The folder containing `path` (handles both separators). */
export function dirname(path: string): string {
	const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
	if (index <= 0) return path;
	// Keep the root of drive paths ("C:\").
	return /^[a-zA-Z]:$/.test(path.slice(0, index)) ? path.slice(0, index + 1) : path.slice(0, index);
}

export function basename(path: string): string {
	return path.split(/[\\/]/).pop() ?? path;
}

// ---- window chrome ------------------------------------------------------------

export interface WindowControls {
	minimize(): Promise<void>;
	toggleMaximize(): Promise<void>;
	close(): Promise<void>;
	isMaximized(): Promise<boolean>;
	/** Calls `listener` whenever the window is resized (maximize state may change). */
	onResized(listener: () => void): Promise<() => void>;
}

export async function getWindowControls(): Promise<WindowControls | undefined> {
	if (!hasWindows()) return undefined;
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	const w = getCurrentWindow();
	return {
		minimize: () => w.minimize(),
		toggleMaximize: () => w.toggleMaximize(),
		close: () => w.close(),
		isMaximized: () => w.isMaximized(),
		onResized: (listener) => w.onResized(listener)
	};
}

/**
 * Switches between the custom title bar (menu bar merged into the window
 * frame) and the native one. On macOS the traffic lights stay and the
 * content extends under an overlay title bar.
 */
export async function setCustomTitleBar(custom: boolean): Promise<void> {
	if (!hasWindows()) return;
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	const w = getCurrentWindow();
	if (isMacPlatform()) {
		// The window starts undecorated (tauri.conf.json); macOS keeps its traffic lights.
		await w.setDecorations(true);
		await w.setTitleBarStyle(custom ? 'overlay' : 'visible');
		return;
	}
	await w.setDecorations(!custom);
	if (custom) await w.setShadow(true).catch(() => undefined);
}

export function isMacPlatform(): boolean {
	return typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent);
}

// ---- terminal -------------------------------------------------------------------

export type TerminalEvent = { type: 'data'; data: string } | { type: 'exit'; code?: number | null };

export interface TerminalProcess {
	id: number;
	shell: string;
	cwd: string;
	write(data: string): Promise<void>;
	resize(cols: number, rows: number): Promise<void>;
	kill(): Promise<void>;
}

export async function spawnTerminal(options: {
	cwd?: string;
	shell?: string;
	cols: number;
	rows: number;
	onEvent: (event: TerminalEvent) => void;
}): Promise<TerminalProcess> {
	if (!isTauri()) throw new Error('The terminal needs the desktop app.');
	const { invoke, Channel } = await import('#lib/core/platform/backend.ts');
	const channel = new Channel<TerminalEvent>();
	channel.onmessage = options.onEvent;
	const info = await invoke<{ id: number; shell: string; cwd: string }>('terminal_spawn', {
		shell: options.shell || null,
		cwd: options.cwd || null,
		cols: options.cols,
		rows: options.rows,
		onEvent: channel
	});
	return {
		...info,
		write: (data) => invoke('terminal_write', { id: info.id, data }),
		resize: (cols, rows) => invoke('terminal_resize', { id: info.id, cols, rows }),
		kill: () => invoke('terminal_kill', { id: info.id })
	};
}

export async function defaultShell(): Promise<string> {
	if (!isTauri()) return '';
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<string>('terminal_default_shell');
}

/** Opens a web address in the default browser, or a mail address in the mail program. */
export async function openExternalUrl(url: string): Promise<void> {
	if (!/^(https?:\/\/|mailto:)/i.test(url)) throw new Error(`Not a web address: ${url}`);
	if (!isTauri()) {
		window.open(url, '_blank', 'noopener');
		return;
	}
	const { openUrl } = await import('@tauri-apps/plugin-opener');
	// The capability compares the start in lower case (`src-tauri/capabilities/default.json`).
	await openUrl(url.replace(/^\w+:/, (scheme) => scheme.toLowerCase()));
}

/** A document moved from another window, in the shape the session stores. */
export interface HandedDocument {
	typeId: string;
	title: string;
	state: unknown;
}

/** How this window was opened: the main window, or another one on a folder. */
export interface WindowInfo {
	secondary: boolean;
	folder?: string;
	/** Documents dragged out of another window, opened once the workbench exists. */
	documents?: HandedDocument[];
}

const HANDOFF_PREFIX = 'creacore:handoff:';

/**
 * Reads what the window was opened for. Desktop windows get it from an
 * initialization script (see `window_open`); in the browser a `?window`
 * query opens a secondary window too (documents come through a one-off
 * localStorage entry), which keeps development testable.
 */
export function windowInfo(): WindowInfo {
	if (typeof window === 'undefined') return { secondary: false };
	const injected = (window as { __CREACORE_WINDOW__?: { secondary?: boolean; folder?: string | null; documents?: HandedDocument[] | null } })
		.__CREACORE_WINDOW__;
	if (injected) return { secondary: !!injected.secondary, folder: injected.folder ?? undefined, documents: injected.documents ?? undefined };
	const params = new URLSearchParams(window.location.search);
	if (!params.has('window')) return { secondary: false };
	let documents: HandedDocument[] | undefined;
	const handoff = params.get('handoff');
	if (handoff) {
		try {
			documents = JSON.parse(localStorage.getItem(HANDOFF_PREFIX + handoff) ?? 'null') ?? undefined;
		} catch {
			documents = undefined;
		}
		localStorage.removeItem(HANDOFF_PREFIX + handoff);
	}
	return { secondary: true, folder: params.get('folder') ?? undefined, documents };
}

export interface NewWindowOptions {
	documents?: HandedDocument[];
	/** Top-left corner on the screen, in logical pixels. */
	position?: { x: number; y: number };
}

/** Opens a new application window, optionally on a folder and with documents. */
export async function openNewWindow(folder?: string, options: NewWindowOptions = {}): Promise<void> {
	if (!isTauri()) {
		const params = new URLSearchParams({ window: '1' });
		if (folder) params.set('folder', folder);
		if (options.documents?.length) {
			const id = Math.random().toString(36).slice(2);
			localStorage.setItem(HANDOFF_PREFIX + id, JSON.stringify(options.documents));
			params.set('handoff', id);
		}
		const features = options.position ? `left=${Math.round(options.position.x)},top=${Math.round(options.position.y)},width=1100,height=760` : undefined;
		window.open(`${window.location.pathname}?${params}`, '_blank', features);
		return;
	}
	const { invoke } = await import('#lib/core/platform/backend.ts');
	await invoke('window_open', {
		folder: folder ?? null,
		documents: options.documents ?? null,
		x: options.position?.x ?? null,
		y: options.position?.y ?? null
	});
}

/**
 * Shows this window (it starts hidden, see lib.rs) once the page has drawn
 * a frame, so it appears at its restored place with the workbench already
 * there. Safe to call more than once.
 */
let shown = false;
export function showWindow(): void {
	if (shown || !hasWindows()) return;
	shown = true;
	// Two frames: the first lays out, the second is on screen.
	requestAnimationFrame(() =>
		requestAnimationFrame(async () => {
			try {
				const { getCurrentWindow } = await import('@tauri-apps/api/window');
				const current = getCurrentWindow();
				await current.show();
				await current.setFocus();
			} catch {
				// Not a Tauri window: nothing to show.
			}
		})
	);
}
