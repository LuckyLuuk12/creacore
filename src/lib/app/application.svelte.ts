import { t } from '#lib/i18n/index.ts';
import { CommandRegistry } from '#lib/core/commands/command-registry.ts';
import { ContextKeys, ContextKeyService } from '#lib/core/context/context-key-service.ts';
import { DialogService } from '#lib/core/dialogs/dialog-service.ts';
import { FileDecorationRegistry } from '#lib/core/decorations/file-decorations.ts';
import { EventBus } from '#lib/core/events/event-bus.ts';
import { KeybindingService } from '#lib/core/keybindings/keybinding-service.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import { describeError, LogService } from '#lib/core/logging/log-service.ts';
import { CustomizationService } from '#lib/core/customization/customization-service.ts';
import { MenuRegistry } from '#lib/core/menus/menu-registry.ts';
import { NotificationService, OperationCancelledError } from '#lib/core/notifications/notification-service.ts';
import { IndexedDbStateStorage, TauriStateStorage, WindowScopedStorage, type StateStorage } from '#lib/core/persistence/state-storage.ts';
import { isMac, isMobile, isTauri, os } from '#lib/core/platform/platform.ts';
import { QuickInputService } from '#lib/core/quickinput/quick-input-service.ts';
import { ServiceRegistry } from '#lib/core/services/service-registry.ts';
import { SettingsService } from '#lib/core/settings/settings-service.ts';
import { StatusBarRegistry } from '#lib/core/statusbar/status-bar-registry.ts';
import { ToolbarRegistry, ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { createDomThemeEnvironment, ThemeService } from '#lib/core/theme/theme-service.ts';
import { DocumentService } from '#lib/workspace/documents/document-service.svelte.ts';
import { EditorAreaService } from '#lib/workspace/editor-area.svelte.ts';
import { EditorRegistry } from '#lib/workspace/registry/editor-registry.ts';
import { PanelRegistry } from '#lib/workspace/registry/panel-registry.ts';
import { WorkspaceRegistry } from '#lib/workspace/registry/workspace-registry.ts';
import { DEFAULT_WORKSPACE_ID, WorkbenchService } from '#lib/workspace/workbench.svelte.ts';
import { appContextMap } from './app-context';
import { backendLog } from '#lib/core/platform/backend-log.ts';
import type { ModuleDefinition } from './module';
import { ModuleHost } from './module-host';
import { UndoHistoryStore } from './undo-history';
import { createNativeLogSink, showBackendLog, getAppInfo, onCloseRequested, openNewWindow, setWebSaveDialog, type AppInfo, type HandedDocument, type WindowInfo } from './native';
import { answerRestartQuestions, lossesInOtherWindows } from './window-restart';
import { Services } from './services';
import { FolderContents } from './folder-contents';
import { ProjectService } from './project.svelte';
import { FileOperationService } from './file-operations';
import { SessionService } from './session-service';
import { BROWSER_ROOT, isWebPath, onAccessNeeded, requestAccess } from './web-fs';
import { statPath } from './native-project';
import { basename, dirname, join } from '#lib/core/paths/paths.ts';
import { registerWebUpdates } from './web-updates';
import './events';

export interface ApplicationOptions {
	modules: ModuleDefinition[];
	/** Modules known only at startup: installed plugins. */
	installed?: (storage: StateStorage) => Promise<ModuleDefinition[]>;
	/** Overrides where state is stored (tests, browser dev mode). */
	storage?: StateStorage;
	/** What this window was opened for (defaults to the main window). */
	window?: WindowInfo;
}

/** State that belongs to one window; secondary windows keep it to themselves. */
const WINDOW_SCOPED_KEYS = new Set(['workspaces', 'project', 'explorer']);
const WINDOW_FRESH_KEYS = new Set(['session']);

/**
 * Composition root. Creates the shared services, wires them together and
 * drives startup and shutdown. Contains no feature logic: features live in
 * modules (src/lib/modules), which receive this object through their
 * ModuleContext.
 */
export class Application {
	readonly storage: StateStorage;
	readonly services = new ServiceRegistry();
	readonly events = new EventBus();
	readonly context = new ContextKeyService();
	readonly logs = new LogService();
	readonly log = this.logs.scoped('app');
	readonly commands: CommandRegistry;
	readonly keybindings: KeybindingService;
	readonly settings: SettingsService;
	readonly notifications = new NotificationService();
	readonly dialogs = new DialogService();
	readonly quickInput = new QuickInputService();
	readonly theme: ThemeService;
	readonly menus = new MenuRegistry();
	readonly statusBar = new StatusBarRegistry();
	readonly toolbar = new ToolbarRegistry();
	readonly customization: CustomizationService;
	readonly panels = new PanelRegistry();
	readonly editors = new EditorRegistry();
	readonly workspaces = new WorkspaceRegistry();
	readonly documents: DocumentService;
	readonly editorArea: EditorAreaService;
	readonly workbench: WorkbenchService;
	readonly session: SessionService;
	/** The folder opened as the workspace. */
	readonly project: ProjectService;
	/** What kinds of files the open folder has. */
	readonly contents: FolderContents;
	readonly files: FileOperationService;
	readonly fileDecorations = new FileDecorationRegistry();
	/** Undo histories by file, kept across closed tabs and restarts. */
	readonly histories: UndoHistoryStore;
	readonly modules: ModuleHost;
	/** Context for Svelte components mounted outside the root tree. */
	readonly svelteContext: Map<unknown, unknown>;

	/** True in windows opened next to the main one (see `openNewWindow`). */
	readonly secondary: boolean;

	info = $state<AppInfo | undefined>(undefined);
	ready = $state(false);
	startupError = $state<string | undefined>(undefined);

	#disposables = new DisposableStore();
	#shuttingDown = false;

	constructor(private readonly options: ApplicationOptions) {
		const storage = options.storage ?? (isTauri() ? new TauriStateStorage() : new IndexedDbStateStorage());
		this.secondary = !!options.window?.secondary;
		this.storage = this.secondary ? new WindowScopedStorage(storage, WINDOW_SCOPED_KEYS, WINDOW_FRESH_KEYS) : storage;
		this.svelteContext = appContextMap(this);

		this.commands = new CommandRegistry(this.context);
		this.keybindings = new KeybindingService(this.commands, this.context, isMac, (error, id) =>
			this.reportError(error, `Command “${this.commands.get(id)?.title ?? id}” failed`)
		);
		this.settings = new SettingsService(this.storage, (error, phase) =>
			this.logs.scoped('settings').error(`Settings ${phase} failed`, error)
		);
		this.theme = new ThemeService(createDomThemeEnvironment(), this.storage, (error, phase) =>
			this.logs.scoped('theme').error(`Theme library ${phase} failed`, error)
		);
		this.customization = new CustomizationService(this.storage, (error, phase) =>
			this.logs.scoped('customization').error(`Customization ${phase} failed`, error)
		);
		this.#registerShellZones();
		this.documents = new DocumentService(this.events);
		this.project = new ProjectService(this.storage, this.logs.scoped('project'));
		this.contents = new FolderContents(this.project, this.context, this.logs.scoped('project'));
		this.files = new FileOperationService(this.documents, this.project);
		this.documents.beforeSave = (path) => this.files.beforeWrite(path, 'save');
		this.documents.stampOf = async (path) => {
			const file = await statPath(path);
			return file ? `${file.size}:${file.modified ?? ''}` : undefined;
		};
		this.documents.confirmOverwrite = async (document) =>
			(await this.dialogs.confirm({
				title: `"${document.title}" was changed by something else`,
				message: 'The file is not the one you opened any more. Saving replaces what was changed there.',
				buttons: [
					{ id: 'save', label: 'Replace It', kind: 'danger' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			})) === 'save';
		this.histories = new UndoHistoryStore(this.logs.scoped('history'));
		this.modules = new ModuleHost(this, this.logs, this.storage);

		this.editorArea = new EditorAreaService({
			documents: this.documents,
			editors: this.editors,
			dialogs: this.dialogs,
			events: this.events,
			context: this.context,
			commands: this.commands,
			menus: this.menus,
			log: this.logs.scoped('editors'),
			svelteContext: this.svelteContext,
			onDidChangeLayout: () => this.session.scheduleSave(),
			// The new window's corner goes a little up and left of the drop point, under the pointer.
			onTabDroppedOutside: (viewId, screen) => void this.moveViewToNewWindow(viewId, { x: Math.max(0, screen.x - 120), y: Math.max(0, screen.y - 16) })
		});
		this.workbench = new WorkbenchService({
			panels: this.panels,
			workspaces: this.workspaces,
			editorArea: this.editorArea,
			settings: this.settings,
			events: this.events,
			context: this.context,
			dialogs: this.dialogs,
			storage: this.storage,
			log: this.logs.scoped('workbench'),
			svelteContext: this.svelteContext,
			ensureOwnerActive: (owner) => this.modules.ensureActive(owner)
		});
		this.session = new SessionService(this.storage, this.editorArea, this.logs.scoped('session'));

		// Commands declared by inactive modules activate their owner on first use.
		this.commands.setActivator((command) => this.modules.ensureActive(command.owner));
		this.#registerServices();
	}

	/**
	 * Web version: after a reload the browser wants a click before CreaCore
	 * may use a picked folder again. One notification per folder offers it.
	 */
	#askForFolderAccess(): void {
		const asking = new Set<string>();
		this.#disposables.add({
			dispose: onAccessNeeded((folder, path) => {
				if (asking.has(folder)) return;
				asking.add(folder);
				const handle = this.notifications.notify({
					severity: 'info',
					title: `Allow access to "${folder}"`,
					message: 'The browser asks again after a reload before CreaCore may open this folder.',
					timeout: 0,
					actions: [
						{
							label: 'Allow',
							primary: true,
							run: async () => {
								if (!(await requestAccess(path))) return;
								asking.delete(folder);
								handle.close();
								this.project.notifyChanged([path]);
								if (this.project.root && this.project.contains(path)) this.project.notifyChanged([this.project.root]);
							}
						}
					]
				});
			})
		});
	}

	/**
	 * Web version: Save As asks for a name in the app. The file goes into the
	 * folder of `defaultPath` when that is one of the browser's places, else
	 * into the open folder or browser storage.
	 */
	async #webSaveDialog(options: { title: string; defaultPath?: string }): Promise<string | undefined> {
		const given = options.defaultPath ? dirname(options.defaultPath) : undefined;
		const folder = given && isWebPath(given) ? given : (this.project.root ?? BROWSER_ROOT);
		const value = await this.dialogs.prompt({
			title: options.title,
			message: `Saves in "${basename(folder)}". Type a name, or a path such as "notes/today.md".`,
			value: basename(options.defaultPath ?? 'Untitled'),
			okLabel: 'Save',
			validate: (v) => (!v.trim() ? 'Enter a file name' : v.split(/[\\/]/).some((p) => p === '..') ? 'Use a name inside this folder' : undefined)
		});
		if (!value) return undefined;
		const path = isWebPath(value.trim()) ? value.trim() : join(folder, value.trim());
		if (await statPath(path).catch(() => null)) {
			const choice = await this.dialogs.confirm({
				title: `Replace "${basename(path)}"?`,
				message: 'A file with this name already exists here.',
				buttons: [
					{ id: 'replace', label: 'Replace', kind: 'danger' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice !== 'replace') return undefined;
		}
		return path;
	}

	/** Startup sequence. UI mounting waits for `ready`. */
	async start(): Promise<void> {
		const started = performance.now();
		try {
			this.#installErrorHandlers();
			const sink = await createNativeLogSink().catch(() => undefined);
			if (sink) this.logs.addSink(sink);
			void showBackendLog(this.logs).catch((error) => this.log.warn(`What the native side logs does not show here: ${String(error)}`));
			this.info = await getAppInfo().catch(() => undefined);
			this.log.info(`Starting ${this.info?.name ?? 'CreaCore'} ${this.info?.version ?? ''} (${this.info?.platform ?? 'unknown'})`);

			this.context.set(ContextKeys.isMac, isMac);
			this.context.set(ContextKeys.isWindows, os === 'windows');
			this.context.set(ContextKeys.isTauri, isTauri());
			this.context.set(ContextKeys.isMobile, isMobile);
			// Touch sizes on phones, whatever pointer the webview reports (tokens.css).
			if (typeof document !== 'undefined') document.documentElement.classList.toggle('cc-touch', isMobile);
			this.#trackInputFocus();
			if (!isTauri()) {
				this.#askForFolderAccess();
				setWebSaveDialog((options) => this.#webSaveDialog(options));
			}

			performance.mark('cc:logs');
			await Promise.all([this.settings.load(), this.customization.load(), this.theme.load(), this.modules.load(), this.project.load()]);
			performance.mark('cc:state');
			for (const module of this.options.modules) this.modules.add(module);
			const installed = await this.options.installed?.(this.storage).catch((error: unknown) => void this.log.error('Installed plugins could not be read', error));
			for (const module of installed ?? []) this.modules.add(module);
			await this.modules.initializeAll();
			performance.mark('cc:modules');
			await Promise.all([this.workbench.load(), this.session.load()]);

			this.#disposables.add(this.theme.onDidChange((change) => this.events.emit('theme:changed', change)));
			this.#disposables.add(this.documents.onDidChangeContent(() => this.session.scheduleSave()));
			this.#disposables.add(this.events.on('document:closed', () => this.session.scheduleSave()));
			this.#disposables.add(this.files.onDidRename(() => this.session.scheduleSave()));
			this.#disposables.add(
				this.events.on('workspace:changed', ({ workspaceId }) => {
					void this.modules.fireActivationEvent(`onWorkspace:${workspaceId}`);
				})
			);
			this.#wireModuleLifecycle();
			this.#disposables.add(
				this.project.onDidChange((root) => {
					this.context.set('projectOpen', !!root);
					this.histories.clearMemory();
					this.events.emit('project:changed', { root });
				})
			);
			void this.histories.start();
			const folder = this.options.window?.folder;
			if (folder) await this.project.open(folder);
			else if (!this.secondary) await this.project.restore();
			performance.mark('cc:project');
			this.#disposables.add(this.keybindings.attach(window));
			await this.modules.activateStartupModules();
			performance.mark('cc:activated');
			await onCloseRequested(
				() => this.#confirmShutdown(),
				() => this.#unsafeDocuments().length > 0 || this.#runningWork().length > 0
			);
			this.#disposables.add({ dispose: await answerRestartQuestions(() => this.#saveAndNameLosses()) });
			void registerWebUpdates(this).catch((error) => this.log.warn(`Offline support unavailable: ${String(error)}`));

			this.ready = true;
			this.log.info(`Startup completed in ${Math.round(performance.now() - started)} ms`);
		} catch (error) {
			this.startupError = describeError(error);
			this.log.error('Startup failed', error);
			throw error;
		}
	}

	/** Called by the Workbench component once its container exists. */
	attachWorkbench(element: HTMLElement, initialWorkspace?: string): void {
		this.workbench.attach(element, initialWorkspace);
		this.session.restoreEditors();
		this.#openHandedDocuments(this.options.window?.documents ?? []);
		this.events.emit('app:ready', {});
		performance.mark('cc:workbench');
	}

	#moving = new Set<string>();

	/** True while a document closes because it moves to another window (its edits must stay). */
	isMoving(documentId: string): boolean {
		return this.#moving.has(documentId);
	}

	/** Opens documents another window moved here (a tab dragged out of it). */
	#openHandedDocuments(documents: HandedDocument[]): void {
		for (const entry of documents) {
			try {
				const init = this.editors.get(entry.typeId)?.session?.restore(entry.state);
				if (init) this.editorArea.open(init);
				else this.log.warn(`Could not open "${entry.title}" from another window`);
			} catch (error) {
				this.log.warn(`Could not open "${entry.title}" from another window: ${String(error)}`);
			}
		}
	}

	/**
	 * Moves an editor to a new window on the same folder, optionally at a
	 * screen position. The document travels as session state, so unsaved
	 * text comes along; undo histories are written first so the new window
	 * can read them.
	 */
	async moveViewToNewWindow(viewId: string, position?: { x: number; y: number }): Promise<boolean> {
		const document = this.editorArea.documentOfView(viewId);
		const session = document && this.editors.get(document.typeId)?.session;
		if (!document || !session) {
			this.notifications.warn('Cannot move this editor', 'Only editors that can be restored can move to another window.');
			return false;
		}
		if (document.dirty && session.losesChanges?.(document)) {
			this.notifications.warn(`Save "${document.title}" first`, 'Its unsaved changes cannot move to another window.');
			return false;
		}
		let state: unknown;
		try {
			state = session.save(document);
		} catch (error) {
			this.log.warn(`Could not move "${document.title}": ${String(error)}`);
			return false;
		}
		// Unsaved images keep their edits in the undo history; the last view closing here keeps it for the other window.
		const last = this.documents.viewCount(document.id) <= 1;
		this.#moving.add(document.id);
		try {
			await this.editorArea.closeView(viewId, { force: true });
		} finally {
			this.#moving.delete(document.id);
		}
		await this.histories.flush();
		try {
			await openNewWindow(this.project.root, { documents: [{ typeId: document.typeId, title: document.title, state }], position });
		} catch (error) {
			this.reportError(error, `Opening a new window for "${document.title}" failed`);
			// Put it back so nothing is lost.
			const init = session.restore(state);
			if (init && last) this.editorArea.open(init);
			return false;
		}
		return true;
	}

	/** Executes a command and reports failures to the user. */
	async run(commandId: string, ...args: unknown[]): Promise<void> {
		try {
			await this.commands.execute(commandId, ...args);
		} catch (error) {
			this.reportError(error, `Command “${this.commands.get(commandId)?.title ?? commandId}” failed`);
		}
	}

	/** Logs an error and shows it to the user. Cancellation is not an error. */
	reportError(error: unknown, title = 'An unexpected error occurred'): void {
		if (error instanceof OperationCancelledError) return;
		this.log.error(title, error);
		this.notifications.notify({ severity: 'error', title, message: describeError(error), logged: true });
	}

	/** Persists all state. Safe to call repeatedly. */
	async flush(): Promise<void> {
		await Promise.allSettled([
			this.settings.flush(),
			this.histories.flush(),
			this.workbench.flush(),
			this.session.flush(),
			this.modules.flush(),
			this.project.flush(),
			this.customization.flush(),
			this.theme.flush()
		]);
	}

	/**
	 * Releases global listeners and services. Called when the root component
	 * unmounts (including hot-module reloads during development).
	 */
	dispose(): void {
		this.#disposables.dispose();
		this.workbench.dispose();
		this.editorArea.dispose();
		this.session.dispose();
		this.contents.dispose();
		this.project.dispose();
		this.files.dispose();
		this.keybindings.dispose();
		this.theme.dispose();
		this.customization.dispose();
		void this.modules.disposeAll();
	}

	/** Unsaved documents the session would not restore: closing loses them. */
	#unsafeDocuments() {
		return this.documents
			.dirtyDocuments()
			.filter((d) => this.secondary || !this.editors.get(d.typeId)?.session || this.editors.get(d.typeId)?.session?.losesChanges?.(d) || !this.settings.get('workbench.restoreEditors'));
	}

	/** Work that closing the app would break off (a recording): each says what would be lost, if anything. */
	readonly closeGuards = new Set<() => string | undefined>();

	#runningWork(): string[] {
		return [...this.closeGuards].flatMap((guard) => guard() ?? []);
	}

	/** For another window that is about to restart the app: saves state here and names what would be lost. */
	async #saveAndNameLosses(): Promise<string[]> {
		await this.flush();
		return [...this.#runningWork(), ...this.#unsafeDocuments().map((d) => t(`“${d.title}” has unsaved changes.`))];
	}

	/** Saves the state of every window before the app restarts for an update or another language. False when the user keeps working. */
	async prepareRestart(): Promise<boolean> {
		if (!(await this.#confirmLosses())) return false;
		const others = await lossesInOtherWindows();
		if (others.length) {
			const choice = await this.dialogs.confirm({
				title: 'Restart all windows?',
				message: `This restarts every CreaCore window. In other windows: ${others.join(' ')}`,
				buttons: [
					{ id: 'restart', label: 'Restart Anyway', kind: 'danger' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice !== 'restart') return false;
		}
		await this.flush();
		return true;
	}

	async #confirmShutdown(): Promise<boolean> {
		if (this.#shuttingDown) return true;
		if (!(await this.#confirmLosses())) return false;
		this.#shuttingDown = true;
		this.events.emit('app:willShutdown', {});
		await this.flush();
		return true;
	}

	/** Asks about work and changes in this window that quitting would lose. */
	async #confirmLosses(): Promise<boolean> {
		const running = this.#runningWork();
		if (running.length) {
			const choice = await this.dialogs.confirm({
				title: 'Quit now?',
				message: running.join(' '),
				buttons: [
					{ id: 'quit', label: 'Quit Anyway', kind: 'danger' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice !== 'quit') return false;
		}
		const unsafe = this.#unsafeDocuments();
		if (unsafe.length) {
			const names = unsafe.map((d) => `“${d.title}”`).join(', ');
			const choice = await this.dialogs.confirm({
				title: 'Quit with unsaved changes?',
				message: `${names} ${unsafe.length === 1 ? 'has' : 'have'} unsaved changes that will be lost.`,
				buttons: [
					...(unsafe.every((d) => d.canSave) ? [{ id: 'save', label: 'Save and Quit', kind: 'primary' } as const] : []),
					{ id: 'quit', label: 'Quit Anyway', kind: 'danger' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice === 'save') {
				try {
					for (const document of unsafe) await this.documents.save(document.id);
				} catch (error) {
					this.reportError(error, 'Not everything could be saved');
					return false;
				}
			} else if (choice !== 'quit') return false;
		}
		return true;
	}

	#registerServices(): void {
		const s = this.services;
		s.registerInstance(Services.events, this.events);
		s.registerInstance(Services.context, this.context);
		s.registerInstance(Services.log, this.logs);
		s.registerInstance(Services.commands, this.commands);
		s.registerInstance(Services.keybindings, this.keybindings);
		s.registerInstance(Services.settings, this.settings);
		s.registerInstance(Services.notifications, this.notifications);
		s.registerInstance(Services.dialogs, this.dialogs);
		s.registerInstance(Services.quickInput, this.quickInput);
		s.registerInstance(Services.theme, this.theme);
		s.registerInstance(Services.menus, this.menus);
		s.registerInstance(Services.statusBar, this.statusBar);
		s.registerInstance(Services.toolbar, this.toolbar);
		s.registerInstance(Services.customization, this.customization);
		s.registerInstance(Services.panels, this.panels);
		s.registerInstance(Services.editors, this.editors);
		s.registerInstance(Services.workspaces, this.workspaces);
		s.registerInstance(Services.documents, this.documents);
		s.registerInstance(Services.editorArea, this.editorArea);
		s.registerInstance(Services.workbench, this.workbench);
	}

	/**
	 * Keeps the UI consistent when modules are disabled or enabled live:
	 * their panels, editors and workspaces disappear immediately.
	 */
	#wireModuleLifecycle(): void {
		this.#disposables.add(
			this.panels.onDidUnregister((panel) => {
				if (this.workbench.isAttached) this.workbench.hidePanel(panel.id);
			})
		);
		this.#disposables.add(
			this.editors.onDidUnregister((type) => {
				const views = this.editorArea.viewIds.filter((id) => this.editorArea.documentOfView(id)?.typeId === type.typeId);
				for (const view of views) void this.editorArea.closeView(view, { force: true });
			})
		);
		this.#disposables.add(
			this.workspaces.onDidChange(() => {
				if (this.workbench.isAttached && !this.workspaces.get(this.workbench.activeWorkspaceId)) {
					this.workbench.switchWorkspace(DEFAULT_WORKSPACE_ID);
				}
			})
		);
		this.modules.onDidEnable = () => {
			if (this.workbench.isAttached) void this.modules.fireActivationEvent(`onWorkspace:${this.workbench.activeWorkspaceId}`);
		};
	}

	/** Containers of the shell whose items the user can rearrange. */
	#registerShellZones(): void {
		const zones = [
			{ id: 'menubar', label: 'Menu Bar', group: 'menubar' },
			{ id: ToolbarZones.start, label: 'Toolbar (start)', group: 'toolbar' },
			{ id: ToolbarZones.center, label: 'Toolbar (center)', group: 'toolbar' },
			{ id: ToolbarZones.end, label: 'Toolbar (end)', group: 'toolbar' },
			{ id: 'statusbar.left', label: 'Status Bar (left)', group: 'statusbar' },
			{ id: 'statusbar.right', label: 'Status Bar (right)', group: 'statusbar' }
		];
		for (const zone of zones) this.#disposables.add(this.customization.registerZone(zone));
	}

	#installErrorHandlers(): void {
		backendLog.logger = this.logs.scoped('native');
		this.notifications.log = (severity, text) => this.logs.log(severity === 'error' ? 'error' : 'warn', 'notification', text);
		// Libraries and isolated listeners tell their problems to the console only.
		const { error, warn } = console;
		const text = (args: unknown[]) => args.map((a) => (typeof a === 'string' ? a : describeError(a))).join(' ').slice(0, 2000);
		let logging = false;
		const log = (level: 'error' | 'warn', args: unknown[]) => {
			// Something that fails because of a log entry must not make another one.
			if (logging) return;
			logging = true;
			try {
				this.logs.log(level, 'console', text(args));
			} finally {
				logging = false;
			}
		};
		console.error = (...args: unknown[]) => (error.apply(console, args), log('error', args));
		console.warn = (...args: unknown[]) => (warn.apply(console, args), log('warn', args));
		const onError = (event: ErrorEvent) => {
			// Browsers say this when a size changes again while they are telling about sizes: they go on with it the next frame.
			if (!event.error && event.message?.startsWith('ResizeObserver loop')) return;
			this.reportError(event.error ?? event.message);
		};
		const onRejection = (event: PromiseRejectionEvent) => this.reportError(event.reason);
		window.addEventListener('error', onError);
		window.addEventListener('unhandledrejection', onRejection);
		this.#disposables.add({
			dispose: () => {
				Object.assign(console, { error, warn });
				backendLog.logger = undefined;
				window.removeEventListener('error', onError);
				window.removeEventListener('unhandledrejection', onRejection);
			}
		});
	}

	/** Maintains the `inputFocus` context key used to suppress typing shortcuts. */
	#trackInputFocus(): void {
		const update = () => {
			const el = document.activeElement as HTMLElement | null;
			const typing =
				!!el &&
				(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.classList.contains('cc-select') || el.isContentEditable);
			this.context.set(ContextKeys.inputFocus, typing);
		};
		const deferred = () => queueMicrotask(update);
		document.addEventListener('focusin', update);
		document.addEventListener('focusout', deferred);
		this.#disposables.add({
			dispose: () => {
				document.removeEventListener('focusin', update);
				document.removeEventListener('focusout', deferred);
			}
		});
	}
}
