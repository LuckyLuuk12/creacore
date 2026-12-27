import { closeCompletion, startCompletion } from '@codemirror/autocomplete';
import { blockComment, deleteLine, indentLess, indentMore, lineComment, lineUncomment, moveLineDown, moveLineUp, redo, selectAll, toggleComment, undo } from '@codemirror/commands';
import { foldAll, foldCode, toggleFold, unfoldAll, unfoldCode } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import type { Application } from '#lib/app/application.svelte.ts';
import { openExternalUrl } from '#lib/app/native.ts';
import { EXPLORER_PANEL } from '#lib/modules/explorer/index.ts';
import { explorerState } from '#lib/modules/explorer/state.svelte.ts';
import { TERMINAL_PANEL } from '#lib/modules/terminal/index.ts';
import { codeView } from '#lib/modules/text-files/code/views.ts';
import type { InstalledExtension } from '../registry';
import { VIEW_PANEL, type ExtensionViews } from './views.svelte';

/** VS Code command ids extensions call, as CreaCore commands. */
export const BUILTIN_COMMANDS: Record<string, string> = {
	'workbench.action.quickOpen': 'workbench.quickOpen',
	'workbench.action.showCommands': 'workbench.showCommands',
	'workbench.action.files.save': 'editor.save',
	'workbench.action.files.saveAs': 'file.saveAs',
	'workbench.action.files.openFile': 'file.open',
	'workbench.action.files.openFolder': 'workspace.openFolder',
	'workbench.action.files.openFileFolder': 'workbench.open',
	'workbench.action.files.newUntitledFile': 'file.newTextFile',
	'workbench.action.openRecent': 'workspace.openRecent',
	'workbench.action.closeFolder': 'workspace.closeFolder',
	'workbench.action.newWindow': 'workbench.newWindow',
	'vscode.newWindow': 'workbench.newWindow',
	'workbench.action.openSettings': 'preferences.openSettings',
	'workbench.action.openGlobalKeybindings': 'preferences.openKeybindings',
	'workbench.action.selectTheme': 'preferences.selectTheme',
	'workbench.action.findInFiles': 'search.findInFiles',
	'workbench.action.splitEditor': 'editor.splitRight',
	'workbench.action.splitEditorRight': 'editor.splitRight',
	'workbench.action.splitEditorDown': 'editor.splitDown',
	'workbench.action.nextEditor': 'editor.nextTab',
	'workbench.action.previousEditor': 'editor.previousTab',
	'workbench.action.closeAllEditors': 'editor.closeAll',
	'workbench.action.closeOtherEditors': 'editor.closeOthers',
	'workbench.action.togglePanel': 'workbench.toggleBottomPanel',
	'workbench.action.output.toggleOutput': 'workbench.showOutput',
	'workbench.panel.output.focus': 'workbench.showOutput',
	'workbench.panel.markers.view.focus': 'editor.showProblems',
	'workbench.action.problems.focus': 'editor.showProblems',
	'workbench.actions.view.problems': 'editor.showProblems',
	'workbench.files.action.refreshFilesExplorer': 'explorer.refresh',
	'workbench.files.action.showActiveFileInExplorer': 'explorer.revealActiveFile',
	'workbench.files.action.collapseExplorerFolders': 'explorer.collapseAll',
	'editor.action.goToDeclaration': 'editor.goToDefinition',
	'editor.action.revealDefinition': 'editor.goToDefinition',
	'editor.action.goToImplementation': 'editor.goToImplementation',
	'editor.action.goToReferences': 'editor.findReferences',
	'editor.action.referenceSearch.trigger': 'editor.findReferences',
	'editor.action.rename': 'editor.renameSymbol',
	'editor.action.formatDocument': 'editor.formatDocument',
	'editor.action.quickFix': 'editor.quickFix',
	'editor.action.refactor': 'editor.refactor',
	'editor.action.organizeImports': 'editor.organizeImports',
	'editor.action.clipboardCopyAction': 'editor.copy',
	'editor.action.clipboardCutAction': 'editor.cut',
	'editor.action.clipboardPasteAction': 'editor.paste',
	'editor.action.toggleWordWrap': 'editor.toggleWordWrap',
	'editor.action.smartSelect.expand': 'editor.expandSelection',
	'editor.action.smartSelect.shrink': 'editor.shrinkSelection',
	'workbench.action.closeActiveEditor': 'editor.close',
	'workbench.action.revertAndCloseActiveEditor': 'editor.close',
	'workbench.action.reloadWindow': 'vscode.restartExtensionHost',
	'workbench.action.restartExtensionHost': 'vscode.restartExtensionHost',
	'workbench.view.extensions': 'vscode.showExtensions',
	'workbench.action.terminal.new': 'terminal.new',
	'workbench.action.terminal.clear': 'terminal.clear',
	'workbench.action.terminal.kill': 'terminal.kill',
	'workbench.action.tasks.runTask': 'vscode.runTask',
	'workbench.action.gotoSymbol': 'editor.goToSymbol',
	'workbench.action.showAllSymbols': 'editor.goToWorkspaceSymbol',
	'workbench.action.gotoLine': 'editor.goToLine'
};

export interface BuiltinContext {
	app: Application;
	views: ExtensionViews;
	installed(): InstalledExtension[];
	install(namespace: string, name: string): Promise<unknown>;
	openDetails(namespace: string, name: string): void;
}

/** The path of what an extension passes for a file: text, or a Uri as plain data. */
export function filePath(value: unknown): string | undefined {
	if (typeof value === 'string') return value || undefined;
	const uri = value as { $uri?: string; fsPath?: string; scheme?: string } | null | undefined;
	if (uri?.$uri) return uri.$uri;
	return uri?.fsPath && (!uri.scheme || uri.scheme === 'file') ? uri.fsPath : undefined;
}

const inEditor =
	(command: (view: EditorView) => boolean) =>
	({ app }: BuiltinContext) => {
		const view = codeView(app.editorArea.activeViewId);
		if (view) command(view);
	};

const settings = ({ app }: BuiltinContext) => app.run('preferences.openSettings');
const showExtension = ({ openDetails }: BuiltinContext, id: unknown) => {
	const [namespace, ...name] = String(id ?? '').split('.');
	if (namespace && name.length) openDetails(namespace, name.join('.'));
};

async function reportIssue({ app, installed }: BuiltinContext, about: unknown): Promise<void> {
	const id = typeof about === 'string' ? about : (about as { extensionId?: string } | undefined)?.extensionId;
	const manifest = installed().find((e) => e.id === id?.toLowerCase())?.manifest as { bugs?: string | { url?: string } } | undefined;
	const url = typeof manifest?.bugs === 'string' ? manifest.bugs : manifest?.bugs?.url;
	if (url && /^https?:/i.test(url)) await openExternalUrl(url);
	else app.notifications.info('This extension names no place to report problems');
}

/** VS Code commands that need more than another name. */
const HANDLERS: Record<string, (context: BuiltinContext, ...args: unknown[]) => unknown> = {
	'vscode.openFolder': ({ app }, folder, options) => {
		const path = filePath(folder);
		const fresh = options === true || !!(options as { forceNewWindow?: boolean } | undefined)?.forceNewWindow;
		return app.run(fresh ? 'workspace.openFolderInNewWindow' : 'workspace.openFolder', ...(path ? [path] : []));
	},
	revealInExplorer: async ({ app }, file) => {
		const path = filePath(file);
		app.workbench.showPanel(EXPLORER_PANEL);
		if (path && app.project.contains(path)) await explorerState.model?.reveal(path);
	},
	revealFileInOS: ({ app }, file) => (filePath(file) ? app.run('explorer.reveal', filePath(file)) : app.run('file.revealInFileManager')),
	copyFilePath: async ({ app }, file) => {
		const path = filePath(file) ?? app.editorArea.activeDocument?.resource;
		if (path) await navigator.clipboard.writeText(path);
	},
	'workbench.view.explorer': ({ app }) => app.workbench.showPanel(EXPLORER_PANEL),
	'workbench.files.action.focusFilesExplorer': ({ app }) => app.workbench.showPanel(EXPLORER_PANEL),
	'workbench.action.terminal.focus': ({ app }) => app.workbench.showPanel(TERMINAL_PANEL),
	'workbench.action.terminal.toggleTerminal': ({ app }) => app.run(`workbench.panel.${TERMINAL_PANEL}.toggle`),
	'workbench.action.focusActiveEditorGroup': ({ app }) => codeView(app.editorArea.activeViewId)?.focus(),
	'workbench.action.files.saveAll': async ({ app }) => {
		for (const d of app.documents.all()) if (d.dirty && d.resource) await app.documents.save(d.id);
	},
	'workbench.action.openSettingsJson': settings,
	'workbench.action.openWorkspaceSettings': settings,
	'workbench.action.openWorkspaceSettingsFile': settings,
	'workbench.action.openGlobalSettings': settings,
	'workbench.trust.manage': ({ app }) => app.run('preferences.openSettings', 'Trusted Folders'),
	'workbench.action.openIssueReporter': reportIssue,
	'vscode.openIssueReporter': reportIssue,
	'extension.open': showExtension,
	'workbench.extensions.search': ({ app }) => app.run('vscode.showExtensions'),
	'workbench.extensions.action.showExtensionsWithIds': (context, ids) => (Array.isArray(ids) && ids.length === 1 ? showExtension(context, ids[0]) : context.app.run('vscode.showExtensions')),
	'workbench.extensions.installExtension': async ({ app, installed, install }, wanted) => {
		const id = typeof wanted === 'string' ? wanted : '';
		const [namespace, ...name] = id.split('.');
		if (!namespace || !name.length) throw new Error('Only extensions of Open VSX can be installed this way');
		if (installed().some((e) => e.id === id.toLowerCase())) return;
		// An extension brings code along: the user decides, not the extension that asks.
		const answer = await app.dialogs.confirm({
			title: `Install "${id}"?`,
			message: 'Another extension asks for it. It comes from Open VSX and can run code on this computer.',
			buttons: [
				{ id: 'install', label: 'Install', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (answer !== 'install') throw new Error('Cancelled');
		await install(namespace, name.join('.'));
	},
	undo: inEditor(undo),
	redo: inEditor(redo),
	'editor.action.selectAll': inEditor(selectAll),
	'editor.action.triggerSuggest': inEditor(startCompletion),
	hideSuggestWidget: inEditor(closeCompletion),
	'editor.action.commentLine': inEditor(toggleComment),
	'editor.action.addCommentLine': inEditor(lineComment),
	'editor.action.removeCommentLine': inEditor(lineUncomment),
	'editor.action.blockComment': inEditor(blockComment),
	'editor.action.indentLines': inEditor(indentMore),
	'editor.action.outdentLines': inEditor(indentLess),
	'editor.action.deleteLines': inEditor(deleteLine),
	'editor.action.moveLinesUpAction': inEditor(moveLineUp),
	'editor.action.moveLinesDownAction': inEditor(moveLineDown),
	'editor.fold': inEditor(foldCode),
	'editor.unfold': inEditor(unfoldCode),
	'editor.toggleFold': inEditor(toggleFold),
	'editor.foldAll': inEditor(foldAll),
	'editor.unfoldAll': inEditor(unfoldAll),
	type: ({ app }, what) => {
		const view = codeView(app.editorArea.activeViewId);
		const text = (what as { text?: unknown } | undefined)?.text;
		if (view && !view.state.readOnly && typeof text === 'string') view.dispatch(view.state.replaceSelection(text));
	}
};

/** What runs a command of VS Code itself here, if CreaCore has something for it. */
export function builtinCommand(context: BuiltinContext, command: string): ((args: unknown[]) => unknown) | undefined {
	const handler = HANDLERS[command];
	if (handler) return (args) => handler(context, ...args);
	const mapped = BUILTIN_COMMANDS[command];
	if (mapped && context.app.commands.get(mapped)) return (args) => context.app.run(mapped, ...args);
	// Every view and group of views has commands that show it.
	const view = /^(.+)\.(?:focus|open)$/.exec(command)?.[1];
	if (view && context.views.view(view)) return () => context.app.workbench.showPanel(`${VIEW_PANEL}${view}`);
	const container = /^workbench\.view\.extension\.(.+)$/.exec(command)?.[1];
	const first = container && context.views.firstOf(container);
	if (first) return () => context.app.workbench.showPanel(`${VIEW_PANEL}${first}`);
	return undefined;
}

export const builtinCommandIds = (): string[] => [...Object.keys(BUILTIN_COMMANDS), ...Object.keys(HANDLERS)];
