import SquareTerminal from '@lucide/svelte/icons/square-terminal';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { dirname } from '#lib/app/native.ts';
import { ContextKeys } from '#lib/core/context/context-key-service.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import type { TerminalService } from './terminal-service.svelte';
import { terminalState } from './state.svelte';

export const TERMINAL_PANEL = 'terminal.panel';

/** The running terminal service, while the module is active (reactive). */
export function terminalService(): TerminalService | undefined {
	return terminalState.service;
}

/**
 * Integrated terminal. Shells run in real pseudo terminals in the Rust
 * backend. A terminal that has not been typed into follows the folder of
 * the active file, so opening the panel usually lands where you work.
 */
export const terminalModule: ModuleDefinition = {
	id: 'terminal',
	name: 'Terminal',
	desktopOnly: true,
	category: 'Tools',
	description: 'Integrated terminal that opens in the folder of the active file.',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.settings.register([
				{
					key: 'terminal.shell',
					title: 'Shell',
					description: 'Program (with arguments) started in new terminals. Empty uses PowerShell on Windows and $SHELL elsewhere.',
					category: 'Terminal',
					type: 'string',
					default: '',
					placeholder: 'automatic'
				},
				{ key: 'terminal.fontSize', title: 'Font Size', category: 'Terminal', type: 'number', default: 13, min: 8, max: 32, step: 1 },
				{ key: 'terminal.cursorBlink', title: 'Blinking Cursor', category: 'Terminal', type: 'boolean', default: true },
				{
					key: 'terminal.followActiveFile',
					title: 'Follow Active File',
					description: 'A terminal you have not typed in yet moves to the folder of the file you switch to.',
					category: 'Terminal',
					type: 'boolean',
					default: true
				}
			])
		);
		subs.add(
			app.panels.register({
				id: TERMINAL_PANEL,
				title: 'Terminal',
				icon: SquareTerminal,
				defaultLocation: 'bottom',
				toggleKeybinding: 'Ctrl+`',
				owner: id,
				component: () => import('./TerminalPanel.svelte')
			})
		);
		const commands = [
			{ id: 'terminal.new', title: 'New Terminal', icon: SquareTerminal, keybinding: 'Ctrl+Shift+`' },
			{
				id: 'terminal.openActiveFileFolder',
				title: 'Open Folder of Active File in Terminal',
				enablement: ContextKeys.activeEditorHasPath
			},
			{ id: 'terminal.kill', title: 'Kill Active Terminal' },
			{ id: 'terminal.clear', title: 'Clear Terminal' }
		];
		// Declared here, handled in activate(): running one starts the module.
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'Terminal', when: ContextKeys.isTauri, owner: id }));
		subs.add(
			app.menus.registerItems([
				{ menu: 'view', command: 'terminal.new', group: '3_views' },
				{ menu: 'editor/tab/context', command: 'terminal.openActiveFileFolder', title: 'Open in Terminal', group: '4_path', order: 3 }
			])
		);
		subs.add(
			app.toolbar.register({
				id: 'terminal.toggle',
				hiddenByDefault: true,
				label: 'Terminal',
				zone: ToolbarZones.start,
				order: 40,
				command: `workbench.panel.${TERMINAL_PANEL}.toggle`,
				toggled: `panelShown.${TERMINAL_PANEL}`,
				icon: SquareTerminal,
				owner: id
			})
		);
	},

	async activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		const { TerminalService } = await import('./terminal-service.svelte');
		const s = new TerminalService(app);
		terminalState.service = s;
		subs.add({
			dispose: () => {
				s.dispose();
				if (terminalState.service === s) terminalState.service = undefined;
			}
		});
		subs.add(
			app.commands.setHandler('terminal.new', async () => {
				showTerminal(app);
				await s.create();
			})
		);
		subs.add(
			app.commands.setHandler('terminal.openActiveFileFolder', async (viewId?: unknown) => {
				const document = typeof viewId === 'string' ? app.editorArea.documentOfView(viewId) : app.editorArea.activeDocument;
				if (!document?.resource) return;
				showTerminal(app);
				await s.openIn(dirname(document.resource));
			})
		);
		subs.add(app.commands.setHandler('terminal.kill', () => s.kill()));
		subs.add(app.commands.setHandler('terminal.clear', () => s.active?.term.clear()));
	}
};

function showTerminal(app: Application): void {
	app.workbench.showPanel(TERMINAL_PANEL);
}
